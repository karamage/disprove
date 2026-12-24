import * as fc from "fast-check";
import { expect, test } from "vitest";
import { disproveModel } from "../src/index.ts";

class Stack {
  #items: number[] = [];
  readonly #limit: number;
  constructor(limit = Infinity) {
    this.#limit = limit;
  }
  push(n: number): void {
    if (this.#items.length < this.#limit) this.#items.push(n);
  }
  pop(): number | undefined {
    if (this.#items.length === 0) throw new Error("empty");
    return this.#items.pop();
  }
  async size(): Promise<number> {
    return this.#items.length;
  }
}

const actions = {
  push: { given: [fc.nat(9)] as [fc.Arbitrary<number>], real: (s: Stack, n: number) => s.push(n), model: (m: number[], n: number) => void m.push(n) },
  size: { real: (s: Stack) => s.size(), model: (m: number[]) => m.length },
  pop: { when: (m: number[]) => m.length > 0, real: (s: Stack) => s.pop(), model: (m: number[]) => m.pop() },
};

test("finds the shortest sequence that tells them apart", async () => {
  const run = disproveModel({ real: () => new Stack(2), model: (): number[] => [], actions });
  await expect(run).rejects.toMatchObject({ verdict: "disproved" });
  const error: Error = await run.catch((e) => e);
  expect(error.message).toMatch(/1\. push\(0\)\n +2\. push\(0\)\n +3\. push\(0\)\n +4\. size\(\)/);
  expect(error.message).toContain("size returns what the model says");
});

test("skips steps whose precondition does not hold, and injects bugs into the class by default", async () => {
  const evidence = await disproveModel({ real: () => new Stack(), model: (): number[] => [], actions, minScore: 0.7 });
  expect(evidence).toMatchObject({ subject: "Stack", runs: 1000 });
  expect(evidence.audit!.injected).toBeGreaterThan(3);
});

test("a crash ends the sequence", async () => {
  const run = disproveModel({
    real: () => new Stack(),
    model: (): number[] => [],
    actions: { ...actions, pop: { ...actions.pop, when: () => true } },
  });
  await expect(run).rejects.toThrow(/Stack failed: does not throw[\s\S]*1\. pop\(\)[\s\S]*Error: empty/);
});
