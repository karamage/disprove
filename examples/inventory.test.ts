import * as fc from "fast-check";
import { disproveModel } from "disprove";
import { expect, test } from "vitest";
import { Inventory, InventoryFixed } from "./inventory.ts";

const order = fc.constantFrom("a", "b", "c");
const quantity = fc.integer({ min: 1, max: 10 });

const compareWithModel = (create: () => Inventory | InventoryFixed) =>
  disproveModel({
    real: create,
    model: () => ({ stock: 0, reserved: new Map<string, number>() }),
    actions: {
      restock: {
        given: [quantity],
        real: (inventory, n) => inventory.restock(n),
        model: (m, n) => void (m.stock += n),
      },
      reserve: {
        given: [order, quantity],
        real: (inventory, id, n) => inventory.reserve(id, n),
        model: (m, id, n) => {
          if (m.reserved.has(id) || n > m.stock) return false;
          m.stock -= n;
          m.reserved.set(id, n);
          return true;
        },
      },
      cancel: {
        given: [order],
        real: (inventory, id) => inventory.cancel(id),
        model: (m, id) => {
          m.stock += m.reserved.get(id) ?? 0;
          return m.reserved.delete(id);
        },
      },
    },
    holds: { "stock agrees": (inventory, m) => inventory.stock === m.stock },
  });

test("cancelling twice gives the stock back twice", async () => {
  const failure = await compareWithModel(() => new Inventory()).catch((e: unknown) => e);
  expect(failure).toMatchObject({ verdict: "disproved" });
});

test("the fixed version follows the model", async () => {
  const evidence = await compareWithModel(() => new InventoryFixed());
  expect(evidence.audit!.score).toBeGreaterThan(0.9);
});
