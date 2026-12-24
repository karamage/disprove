import * as fc from "fast-check";
import { audit, disprove, type DisproveOptions } from "disprove";
import { expect, test } from "vitest";
import { allocateDiscount, allocateDiscountFixed } from "./discount.ts";

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

const price = fc.oneof(fc.constant(0), fc.nat(100_000));

const spec: DisproveOptions<typeof allocateDiscount> = {
  given: [fc.array(price), fc.nat(100_000)],
  holds: {
    "the total drops by exactly the discount": (after, prices, discount) =>
      sum(after) === Math.max(0, sum(prices) - discount),
    "no price goes up or below zero": (after, prices) =>
      after.length === prices.length && after.every((p, i) => p >= 0 && p <= prices[i]!),
  },
};

test("two tidy unit tests are green on the buggy version", () => {
  expect(allocateDiscount([1000, 1000], 200)).toEqual([900, 900]);
  expect(allocateDiscount([1000, 3000], 400)).toEqual([900, 2700]);
});

test("auditing them points at the very line that is wrong", async () => {
  const unitTests = () => {
    expect(allocateDiscount([1000, 1000], 200)).toEqual([900, 900]);
    expect(allocateDiscount([1000, 3000], 400)).toEqual([900, 2700]);
  };
  await expect(audit(unitTests, { targets: [allocateDiscount], minScore: 0.9 })).rejects.toThrow(
    /discount\.ts:5 +Math\.floor\(price \* discount \/ total\) {2}→ {2}Math\.ceil/,
  );
});

test("two laws find the bug", async () => {
  await expect(disprove(allocateDiscount, spec)).rejects.toMatchObject({
    verdict: "disproved",
    counterexample: { law: "the total drops by exactly the discount" },
  });
});

test("the audit notices that no cart was ever full of free samples", async () => {
  const withoutFreeItems = { ...spec, given: [fc.array(fc.nat(100_000)), fc.nat(100_000)] as typeof spec.given, minScore: 0.95 };
  await expect(disprove(allocateDiscountFixed, withoutFreeItems)).rejects.toThrow(/total === 0 {2}→ {2}false/);
});

test("and hold for the fixed version, having caught almost every injected bug", async () => {
  const evidence = await disprove(allocateDiscountFixed, spec);
  expect(evidence.audit!.score).toBeGreaterThan(0.9);
});
