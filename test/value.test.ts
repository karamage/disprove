import { isDeepStrictEqual } from "node:util";
import * as fc from "fast-check";
import { expect, test } from "vitest";
import { disprove } from "../src/index.ts";
import { similarity } from "../src/copy.ts";
import { clone, equal, show } from "../src/value.ts";

// disprove, applied to itself.

const data = fc.anything({ withDate: false, withMap: true, withSet: true, withTypedArray: true, withSparseArray: true, withNullPrototype: true, withBigInt: true });

test("clone is equal to its input and shares nothing with it", async () => {
  const mutable = (v: unknown): v is object => typeof v === "object" && v !== null;
  const objectsIn = (v: unknown, found = new Set<unknown>()): Set<unknown> => {
    if (!mutable(v) || found.has(v)) return found;
    found.add(v);
    const inner = v instanceof Map ? [...v].flat() : v instanceof Set ? [...v] : ArrayBuffer.isView(v) ? [] : Object.values(v);
    for (const x of inner) objectsIn(x, found);
    return found;
  };
  await disprove((value: unknown) => clone(value), {
    given: [data],
    targets: [clone],
    holds: {
      "same value": (copy, value) => isDeepStrictEqual(copy, value),
      "no shared objects": (copy, value) => ![...objectsIn(copy)].some((x) => objectsIn(value).has(x)),
    },
    minScore: 0.7,
  });
});

test("equal agrees with Node, except that 0 equals -0", async () => {
  const unsigned = (v: unknown): unknown => (Object.is(v, -0) ? 0 : v);
  const leaf = fc.oneof(fc.constantFrom(null, undefined, Number.NaN, 0, 1, "a", "b", true, 1n), fc.integer(), fc.string()).map(unsigned);
  const { tree } = fc.letrec((tie) => ({
    tree: fc.oneof(
      { depthSize: "small" },
      leaf,
      fc.array(tie("tree"), { maxLength: 3 }),
      fc.dictionary(fc.constantFrom("a", "b", "c"), tie("tree")),
      fc.array(tie("tree"), { maxLength: 3 }).map((xs) => new Set(xs)),
      fc.array(fc.tuple(leaf, tie("tree")), { maxLength: 3 }).map((xs) => new Map(xs)),
      fc.date({ noInvalidDate: true }),
      fc.constantFrom(/a/, /a/g, new Error("a"), new Error("b"), new TypeError("a")),
      fc.uint8Array({ maxLength: 3 }),
    ),
  }));
  // Independent trees are almost never equal, so half of the pairs are a value and its copy.
  const pair = fc.oneof(fc.tuple(tree, tree), tree.map((t): [unknown, unknown] => [t, clone(t)]));
  await disprove((a: unknown, b: unknown) => equal(a, b), {
    given: pair,
    targets: [equal],
    matches: function nodeDoes(a, b) { return isDeepStrictEqual(a, b); },
    minScore: 0.6, // several of its checks only save time
  });
  expect(equal([0], [-0])).toBe(true);
  expect(equal(new Set([{ a: 1 }, { a: 2 }]), new Set([{ a: 2 }, { a: 1 }]))).toBe(true);
  expect(equal(new Set([{ a: 1 }, { a: 1 }]), new Set([{ a: 1 }, { a: 2 }]))).toBe(false);
});

test("dates, even invalid ones", () => {
  const invalid = new Date(Number.NaN);
  expect(clone(invalid)).not.toBe(invalid);
  expect(equal(clone(invalid), invalid)).toBe(true);
  expect(equal(new Date(1), new Date(2))).toBe(false);
});

test("cycles", () => {
  const a: any = { n: 1 };
  a.self = a;
  const b = clone(a);
  expect(b).not.toBe(a);
  expect(b.self).toBe(b);
  expect(equal(a, b)).toBe(true);
});

test("long values are cut", () => {
  expect(show("x".repeat(1000))).toMatch(/^"x+… \(1002 chars\)$/);
});

test("similarity ignores names, not structure", () => {
  const a = (xs: number[]) => { let t = 0; for (const x of xs) if (x > 0) t += x * 2; return t; };
  const b = (list: number[]) => { let sum = 0; for (const item of list) if (item > 0) sum += item * 2; return sum; };
  const c = (xs: number[]) => xs.filter((x) => x > 0).map((x) => x * 2).reduce((p, q) => p + q, 0);
  expect(similarity(a, b)).toBe(1);
  expect(similarity(a, c)).toBeLessThan(0.3);
});
