import { expect, test } from "vitest";
import { prepareAudit } from "../src/audit.ts";
import type { Fn } from "../src/inspect.ts";
import * as syntax from "./fixtures/syntax.ts";

const ints = [-1, 0, 1, 2, 3, 4, 5];
const NOT_CALLABLE = ["Counter", "Loud", "curried", "numbers", "generic"];
const functions = Object.entries(syntax).filter(([name]) => !NOT_CALLABLE.includes(name)) as [string, Fn][];

/** Audits a function against its own behavior, so that any difference between twin and original shows. */
function auditAgainstItself(fn: Fn, inputs: unknown[][]) {
  const snapshot = (f: Fn, args: unknown[]) => JSON.stringify(f(...structuredClone(args))) ?? "undefined";
  const expected = inputs.map((args) => snapshot(fn, args));
  return prepareAudit([fn], [fn])({
    laws: ["same as before"], inputs: inputs.length, budget: 2000, timeout: 1000,
    *replay(i, _timeout, [twin]) {
      try {
        return snapshot(twin!, inputs[i]!) === expected[i] ? [] : ["same as before"];
      } catch {
        return ["same as before"];
      }
    },
  });
}

test.each(functions)("the twin of %s behaves the same until a mutant is switched on", async (_name, fn) => {
  const outcome = await auditAgainstItself(fn, ints.map((n) => [n]));
  // "done" implies that the unmutated twin reproduced every result.
  expect(outcome).toMatchObject({ status: "done" });
  if (outcome.status === "done") expect(outcome.audit.caught).toBeGreaterThan(0);
});
