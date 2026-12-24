import { readFileSync } from "node:fs";
import * as fc from "fast-check";
import { audit, disprove, disproveModel } from "disprove";
import { expect, test } from "vitest";
import { allocateDiscount } from "../examples/discount.ts";
import { Inventory } from "../examples/inventory.ts";
import { median } from "../examples/median.ts";

// Every output quoted in the documentation is what the library really prints.

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const quoted = (file: string) =>
  [...readFileSync(new URL(`../${file}`, import.meta.url), "utf8").matchAll(/```text\n(DisproveError: [\s\S]*?)\n```/g)].map((m) => m[1]!);

test("quoted output is real", async () => {
  const real: string[] = [];
  const record = (run: Promise<unknown>) => run.then(() => expect.unreachable(), (e: Error) => void real.push(`${e.name}: ${e.message}`));
  await record(
    disprove(allocateDiscount, {
      given: [fc.array(fc.nat(100_000)), fc.nat(100_000)],
      holds: {
        "the total drops by exactly the discount": (after, prices, discount) =>
          sum(after) === Math.max(0, sum(prices) - discount),
      },
    }),
  );
  await record(
    disprove(median, {
      given: [fc.array(fc.integer(), { minLength: 1 })],
      holds: {
        "splits the list in half": (m, xs) =>
          xs.filter((x) => x < m).length <= xs.length / 2 && xs.filter((x) => x > m).length <= xs.length / 2,
      },
    }),
  );
  await record(
    disproveModel({
      real: () => new Inventory(),
      model: () => ({ stock: 0, reserved: new Map<string, number>() }),
      actions: {
        restock: { given: [fc.nat(9)], real: (r, n) => r.restock(n), model: (m, n) => void (m.stock += n) },
        reserve: {
          given: [fc.constantFrom("a", "b"), fc.nat(9)],
          real: (r, id, n) => r.reserve(id, n),
          model: (m, id, n) => {
            if (m.reserved.has(id) || n > m.stock) return false;
            m.stock -= n;
            m.reserved.set(id, n);
            return true;
          },
        },
        cancel: {
          given: [fc.constantFrom("a", "b")],
          real: (r, id) => r.cancel(id),
          model: (m, id) => {
            m.stock += m.reserved.get(id) ?? 0;
            return m.reserved.delete(id);
          },
        },
      },
      holds: { "stock agrees": (r, m) => r.stock === m.stock },
    }),
  );
  await record(
    audit(
      () => {
        expect(allocateDiscount([1000, 1000], 200)).toEqual([900, 900]);
        expect(allocateDiscount([1000, 3000], 400)).toEqual([900, 2700]);
      },
      { targets: [allocateDiscount], minScore: 0.9 },
    ),
  );
  // The seed depends on how the test file was transpiled, and the path to the first failure on the seed.
  const stable = (s: string) => s.replace(/simplified in \d+ steps?/, "simplified").replace(/after \d+ passing inputs?/, "after").replace(/seed +-?\d+/, "seed");
  for (const file of ["README.md", "README.ja.md"]) {
    const blocks = quoted(file);
    expect(blocks.length, file).toBeGreaterThan(1);
    for (const block of blocks) expect(real.map(stable).some((r) => r.startsWith(stable(block))), `${file}: ${block}`).toBe(true);
  }
});
