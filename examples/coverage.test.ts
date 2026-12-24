import * as fc from "fast-check";
import { disprove } from "disprove";
import { expect, test } from "vitest";
import { totalCovered, totalCoveredFixed } from "./coverage.ts";

const interval = fc.tuple(fc.nat(100), fc.nat(50)).map(([start, length]): [number, number] => [start, start + length]);

/** The spec: useless in production, impossible to get wrong. */
function countEveryUnit(intervals: [number, number][]): number {
  const covered = new Set<number>();
  for (const [start, end] of intervals) for (let t = start; t < end; t++) covered.add(t);
  return covered.size;
}

test("the fast version disagrees with the obvious one", async () => {
  await expect(disprove(totalCovered, { given: [fc.array(interval)], matches: countEveryUnit })).rejects.toThrow(
    /matches countEveryUnit/,
  );
});

test("the fixed version agrees", async () => {
  await disprove(totalCoveredFixed, { given: [fc.array(interval)], matches: countEveryUnit });
});
