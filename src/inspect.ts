import { Session } from "node:inspector";
import { mainGlobal } from "./flow.ts";

export type Fn = (...args: any[]) => unknown;

export interface Located {
  scriptId: string;
  url: string;
  /** Offset of the function in `source`. */
  offset: number;
  /** The whole script the function is part of, as V8 runs it. */
  source: string;
}

/** Thrown when this runtime does not let us look inside functions (Bun, a hardened Node). */
export class Unsupported extends Error {
  override name = "Unsupported";
}

const SLOT = "__disprove_slot__";

/** Read-only access to what V8 knows about a function: its script, and the variables it closes over. */
export class Inspector {
  readonly #session = new Session();
  readonly #urls = new Map<string, string>();
  readonly #sources = new Map<string, string>();

  constructor() {
    try {
      this.#session.connect();
      this.#session.on("Debugger.scriptParsed" as any, ({ params }: any) => this.#urls.set(params.scriptId, params.url));
      this.#post("Debugger.enable");
    } catch (error) {
      throw new Unsupported("this runtime has no V8 inspector", { cause: error });
    }
  }

  #post(method: string, params: object = {}): any {
    let error: any;
    let result: any;
    // In-process sessions answer before `post` returns.
    this.#session.post(method as any, params as any, (e: any, r: any) => {
      error = e;
      result = r;
    });
    if (error) throw new Unsupported(`${method}: ${error.message}`);
    if (result === undefined) throw new Unsupported(`no answer to ${method}`);
    return result;
  }

  #internals(value: unknown): Map<string, any> {
    mainGlobal[SLOT] = value;
    try {
      const { result } = this.#post("Runtime.evaluate", { expression: `globalThis.${SLOT}`, objectGroup: "disprove" });
      const { internalProperties = [] } = this.#post("Runtime.getProperties", {
        objectId: result.objectId,
        ownProperties: true,
      });
      return new Map(internalProperties.map((p: any) => [p.name, p.value]));
    } finally {
      delete mainGlobal[SLOT];
    }
  }

  /** Undefined for functions without source of their own: built-ins, bound functions, proxies. */
  locate(fn: Fn): Located | undefined {
    const location = this.#internals(fn).get("[[FunctionLocation]]")?.value;
    if (!location) return undefined;
    const { scriptId, lineNumber, columnNumber } = location;
    let source = this.#sources.get(scriptId);
    if (source === undefined) {
      source = this.#post("Debugger.getScriptSource", { scriptId }).scriptSource as string;
      this.#sources.set(scriptId, source);
    }
    let offset = 0;
    for (let line = 0; line < lineNumber; line++) offset = source.indexOf("\n", offset) + 1;
    return { scriptId, url: this.#urls.get(scriptId) ?? "", offset: offset + columnNumber, source };
  }

  /** The scopes a function closes over, innermost first, without the global one. */
  scopes(fn: Fn): Record<string, unknown>[] {
    const list = this.#internals(fn).get("[[Scopes]]");
    if (!list) return [];
    const { result } = this.#post("Runtime.getProperties", { objectId: list.objectId, ownProperties: true });
    const scopes: Record<string, unknown>[] = [];
    for (const { name, value } of result) {
      if (!/^\d+$/.test(name) || /^Global\b/.test(value.description)) continue;
      this.#post("Runtime.callFunctionOn", {
        objectId: value.objectId,
        functionDeclaration: `function () { globalThis.${SLOT} = this.object; }`,
      });
      scopes.push(mainGlobal[SLOT] as Record<string, unknown>);
      delete mainGlobal[SLOT];
    }
    return scopes;
  }

  close(): void {
    this.#session.disconnect();
  }
}

/** `Function` from the realm a function was created in, which inside Jest is not the one Node started with. */
export function compilerOf(fn: Fn): FunctionConstructor {
  let proto = Object.getPrototypeOf(fn);
  while (Object.getPrototypeOf(Object.getPrototypeOf(proto)) !== null) proto = Object.getPrototypeOf(proto);
  return proto.constructor;
}
