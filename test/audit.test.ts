import { expect, test } from "vitest";
import { audit } from "../src/index.ts";
import { InventoryFixed } from "../examples/inventory.ts";
import * as s from "./fixtures/subjects.ts";

test("passes tests that pin the behavior down", async () => {
  const evidence = await audit(() => {
    expect(s.sumTo(0)).toBe(0);
    expect(s.sumTo(1)).toBe(1);
    expect(s.sumTo(4)).toBe(10);
  }, { targets: [s.sumTo] });
  expect(evidence.audit!.score).toBe(1);
});

test("rejects tests that do not", async () => {
  await expect(audit(() => expect(s.sumTo(4)).toBeTypeOf("number"), { targets: [s.sumTo] })).rejects.toMatchObject({
    verdict: "weak",
  });
});

test("follows helpers of the test, async code and classes", async () => {
  const fresh = () => new InventoryFixed();
  const evidence = await audit(async () => {
    const inventory = fresh();
    inventory.restock(5);
    await null;
    expect(inventory.reserve("a", 6)).toBe(false);
    expect(inventory.reserve("a", 5)).toBe(true);
    expect(inventory.reserve("a", 0)).toBe(false);
    expect(inventory.stock).toBe(0);
    expect(inventory.cancel("b")).toBe(false);
    expect(inventory.cancel("a")).toBe(true);
    expect(inventory.cancel("a")).toBe(false);
    expect(inventory.stock).toBe(5);
  }, { targets: [InventoryFixed] });
  expect(evidence.audit!.score).toBe(1);
});

test("a failing test is reported as itself", async () => {
  await expect(audit(() => expect(1).toBe(2), { targets: [s.sumTo] })).rejects.toThrow("expected 1 to be 2");
});
