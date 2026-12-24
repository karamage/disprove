import * as fc from "fast-check";
import { disprove } from "disprove";
import { expect, test } from "vitest";
import { median } from "./median.ts";

const given: [fc.Arbitrary<number[]>] = [fc.array(fc.integer(), { minLength: 1 })];

const splitsTheListInHalf = (m: number, xs: number[]) =>
  xs.filter((x) => x < m).length <= xs.length / 2 && xs.filter((x) => x > m).length <= xs.length / 2;

test("the textbook definition of a median is satisfied by undefined", async () => {
  await expect(disprove(median, { given, holds: { "splits the list in half": splitsTheListInHalf } })).rejects.toThrow(
    "even returning undefined goes unnoticed",
  );
});

test("a reference leaves no such gap", async () => {
  await disprove(median, {
    given,
    // Drop the smallest and the largest until one or two are left.
    matches: function peel(xs): number {
      if (xs.length <= 2) return xs.reduce((a, b) => a + b, 0) / xs.length;
      const rest = [...xs];
      rest.splice(rest.indexOf(Math.min(...rest)), 1);
      rest.splice(rest.indexOf(Math.max(...rest)), 1);
      return peel(rest);
    },
    minScore: 0.95,
  });
});
