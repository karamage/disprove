import * as fc from "fast-check";

const isPlain = (v: object): boolean => {
  const proto = Object.getPrototypeOf(v);
  // A null grand-prototype means "some realm's Object.prototype", so this also holds inside Jest's VM contexts.
  return proto === null || Object.getPrototypeOf(proto) === null;
};

/** What `import * as x` gives, or a module runner's or transpiler's version of it. */
export const isNamespace = (v: any): boolean => v[Symbol.toStringTag] === "Module" || v.__esModule === true;

const tag = (v: unknown): string => Object.prototype.toString.call(v).slice(8, -1);

/** Copies plain data. Class instances and functions have no safe generic copy, so they are shared. */
export function clone<T>(value: T, seen = new Map<unknown, unknown>()): T {
  if (typeof value !== "object" || value === null) return value;
  if (seen.has(value)) return seen.get(value) as T;
  const keep = <C>(copy: C): C => (seen.set(value, copy), copy);
  if (Array.isArray(value)) {
    const copy = keep(new Array(value.length));
    // Object.keys rather than map(), so that holes stay holes.
    for (const k of Object.keys(value)) copy[k as unknown as number] = clone((value as any)[k], seen);
    return copy as T;
  }
  if (ArrayBuffer.isView(value)) return keep(structuredClone(value)) as T;
  switch (tag(value)) {
    case "Date":
      return keep(new Date((value as unknown as Date).getTime())) as T;
    case "Map": {
      const copy = keep(new Map());
      for (const [k, v] of value as unknown as Map<unknown, unknown>) copy.set(clone(k, seen), clone(v, seen));
      return copy as T;
    }
    case "Set": {
      const copy = keep(new Set());
      for (const v of value as unknown as Set<unknown>) copy.add(clone(v, seen));
      return copy as T;
    }
  }
  if (!isPlain(value) || isNamespace(value) || fc.hasCloneMethod(value)) return value;
  const copy = keep(Object.create(Object.getPrototypeOf(value)));
  for (const k of Reflect.ownKeys(value)) {
    const d = Object.getOwnPropertyDescriptor(value, k)!;
    if ("value" in d) d.value = clone(d.value, seen);
    Object.defineProperty(copy, k, d);
  }
  return copy;
}

/** Structural equality. NaN equals NaN, and 0 equals -0: the sign of zero is almost never part of a spec. */
export function equal(a: any, b: any, seen = new Map<unknown, unknown>()): boolean {
  if (a === b || (a !== a && b !== b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (seen.get(a) === b) return true;
  seen.set(a, b);
  if (tag(a) !== tag(b) || Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  if (a instanceof Error) return a.name === b.name && a.message === b.message;
  switch (tag(a)) {
    case "Date":
      return equal(a.getTime(), b.getTime());
    case "RegExp":
      return String(a) === String(b);
    case "Map":
      return a.size === b.size && subset([...a], [...b], seen);
    case "Set":
      return a.size === b.size && subset([...a], [...b], seen);
    case "Promise":
    case "WeakMap":
    case "WeakSet":
      return false;
  }
  if (a instanceof ArrayBuffer) return equal(new Uint8Array(a), new Uint8Array(b as ArrayBuffer), seen);
  if (Array.isArray(a) && a.length !== b.length) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && equal(a[k], b[k], seen));
}

function subset(as: unknown[], bs: unknown[], seen: Map<unknown, unknown>): boolean {
  const rest = [...bs];
  return as.every((x, i) => {
    // Same position first: equal collections usually agree on order, which keeps this linear in practice.
    const at = equal(x, rest[i], new Map(seen)) ? i : rest.findIndex((y) => y !== TAKEN && equal(x, y, new Map(seen)));
    if (at < 0) return false;
    rest[at] = TAKEN;
    return true;
  });
}
const TAKEN = Symbol("taken");

export function show(value: unknown, max = 400): string {
  let text: string;
  try {
    text = value instanceof Error ? `${value.name}: ${value.message}` : fc.stringify(value);
  } catch {
    text = String(value);
  }
  return text.length > max ? `${text.slice(0, max)}… (${text.length} chars)` : text;
}

export const showArgs = (args: readonly unknown[], max?: number): string => args.map((a) => show(a, max)).join(", ");

export function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h | 0;
}
