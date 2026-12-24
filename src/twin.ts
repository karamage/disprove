import { compilerOf, type Fn, Inspector, type Located } from "./inspect.ts";
import { instrument, type Mutant, namesIn, type Node, parseScript, RUNTIME, sourceAt } from "./mutate.ts";
import { clone, isNamespace } from "./value.ts";

/** What instrumented code calls to find out which mutant is on. */
export interface Runtime {
  (id: number): boolean;
  loop(): true;
}

export interface TwinMutant extends Mutant {
  located: Located;
}

interface Unit {
  original: Fn;
  located: Located;
  code: string;
  /** The variables it closes over, by name, as they were when we looked. */
  names: Map<string, unknown>;
  strict: boolean;
  twin?: Fn;
}

/** Functions of one script that share their variables, so that what one twin assigns, the others see. */
interface Environment {
  units: Unit[];
  names: Map<string, unknown>;
  assign: (name: string, value: unknown) => void;
}

/**
 * Builds twins: copies of functions that close over the same variables, but carry switchable bugs. The originals are
 * never modified, so there is nothing to undo and nothing else in the process can tell.
 *
 * V8 can list the variables a function closes over. That is enough to evaluate its source a second time in an
 * equivalent environment, without re-running the module it came from or knowing how it was loaded.
 */
export class Twins {
  readonly mutants: TwinMutant[] = [];
  readonly #inspector = new Inspector();
  readonly #runtime: Runtime;
  readonly #roots = new Map<string, Node>();
  /** In the order they have to be created: a class after the class it extends. */
  readonly #units = new Map<Fn, Unit>();
  readonly #visited = new Set<Fn>();
  #environments: Environment[] = [];
  #nextId = 0;

  /**
   * `targets` get mutants, as do the functions of the same script that they call. `entries` are merely copied, so that
   * they call twins where the originals call targets.
   */
  constructor(runtime: Runtime, targets: Fn[], entries: Fn[]) {
    this.#runtime = runtime;
    try {
      for (const fn of targets) this.#discover(fn, "target");
      for (const fn of entries) this.#discover(fn, "entry");
    } finally {
      this.#inspector.close();
    }
    this.#create();
  }

  of(fn: Fn): Fn {
    return this.#units.get(fn)?.twin ?? fn;
  }

  /**
   * Gives the twins a fresh copy of the data they close over, as it was at the start. A mutant that fills a module-level
   * cache with nonsense must not affect the next one, let alone the real module.
   */
  reset(): void {
    const seen = new Map<unknown, unknown>();
    for (const { names, assign } of this.#environments) {
      for (const [name, value] of names) {
        if (typeof value !== "function") assign(name, this.#substitute(Object.isFrozen(value) ? value : clone(value, seen)));
      }
    }
  }

  #discover(fn: Fn, role: "target" | "callee" | "entry"): void {
    if (this.#visited.has(fn)) return;
    this.#visited.add(fn);
    const located = this.#inspector.locate(fn);
    if (!located) return;
    let root = this.#roots.get(located.scriptId);
    if (!root) this.#roots.set(located.scriptId, (root = parseScript(located.source)));
    const found = sourceAt(root, located.offset, /^class\b/.test(Function.prototype.toString.call(fn)));
    if (!found) return;
    const { node, wrap } = found;

    const names = new Map<string, unknown>();
    const wanted = new Set(namesIn(node));
    for (const scope of this.#inspector.scopes(fn)) {
      for (const name of Object.keys(scope)) if (wanted.has(name) && !names.has(name)) names.set(name, scope[name]);
    }
    for (const value of names.values()) {
      if (typeof value !== "function" || this.#inspector.locate(value as Fn)?.scriptId !== located.scriptId) continue;
      this.#discover(value as Fn, role === "target" ? "callee" : role);
    }

    let code = located.source.slice(node.start, node.end);
    if (role !== "entry") {
      const instrumented = instrument(located.source, node, this.#nextId, role === "target");
      this.#nextId = instrumented.nextId;
      this.mutants.push(...instrumented.mutants.map((m) => ({ ...m, located })));
      code = instrumented.code;
    }
    this.#units.set(fn, { original: fn, located, code: wrap(code), names, strict: isStrict(root) });
  }

  #create(): void {
    for (const unit of this.#units.values()) {
      const compatible = (e: Environment): boolean =>
        e.units[0]!.located.scriptId === unit.located.scriptId &&
        [...unit.names].every(([name, value]) => !e.names.has(name) || Object.is(e.names.get(name), value));
      let home = this.#environments.find(compatible);
      if (!home) this.#environments.push((home = { units: [], names: new Map(), assign: () => {} }));
      home.units.push(unit);
      for (const [name, value] of unit.names) home.names.set(name, value);
    }
    const makers = new Map<Unit, () => Fn>();
    for (const environment of this.#environments) {
      const { units, names } = environment;
      const cases = [...names.keys()].map((n) => `case ${JSON.stringify(n)}: ${n} = __value; break;`).join("");
      const body =
        `${units[0]!.strict ? '"use strict";' : ""}return [(__name, __value) => { switch (__name) { ${cases} } }, ` +
        `${units.map((u) => `() => ${u.code}`).join(",\n")}];`;
      const build = new (compilerOf(units[0]!.original))(RUNTIME, ...names.keys(), body);
      const [assign, ...make] = build(this.#runtime, ...names.values());
      environment.assign = assign;
      units.forEach((unit, i) => makers.set(unit, make[i]));
    }
    const seen = new Map<unknown, unknown>();
    for (const { names } of this.#environments) {
      for (const [name, value] of names) names.set(name, Object.isFrozen(value) ? value : clone(value, seen));
    }
    this.reset();
    for (const unit of this.#units.values()) {
      const twin = makers.get(unit)!();
      const { name } = unit.original;
      if (twin.name !== name) Object.defineProperty(twin, "name", { value: name, configurable: true });
      unit.twin = twin;
      for (const { names, assign } of this.#environments) {
        for (const [key, value] of names) if (value === unit.original) assign(key, twin);
      }
    }
    // Once more, now that namespaces have twins to expose.
    this.reset();
  }

  /** For the namespace of an imported module, a view of it that exposes twins instead of originals. */
  #substitute(value: unknown): unknown {
    if (typeof value !== "object" || value === null || !isNamespace(value)) return value;
    const keys = Object.keys(value);
    if (!keys.some((k) => this.#units.has((value as any)[k]))) return value;
    const view = {};
    for (const key of keys) {
      const get = (): unknown => {
        const member = (value as any)[key];
        return typeof member === "function" ? this.of(member) : member;
      };
      Object.defineProperty(view, key, { enumerable: true, get });
    }
    return view;
  }
}

function isStrict(root: Node): boolean {
  // `import` and `export` only exist in modules; module runners that compile them away add the directive instead.
  return root.sourceType === "module" || root.body.some((s: Node) => s.directive === "use strict");
}
