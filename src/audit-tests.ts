import { prepareAudit, type Target } from "./audit.ts";
import { isThenable, settled } from "./flow.ts";
import type { Fn } from "./inspect.ts";
import { callerOf, DisproveError, type Evidence, publish } from "./report.ts";
import { examine } from "./search.ts";

export interface AuditOptions {
  /** The functions and classes your tests are supposed to be testing. */
  targets: Target[];
  /** Share of injected bugs the tests must catch, from 0 to 1. Default 0.8. */
  minScore?: number;
  /** Milliseconds one run of the tests may take. Default 1000. */
  timeout?: number;
  /** Milliseconds to spend injecting bugs. Default 2000. */
  budget?: number;
}

/**
 * Audits ordinary tests: runs `tests` against broken versions of `targets` and reports the ones it did not notice.
 * `tests` fails by throwing, as any assertion library does.
 */
export async function audit(tests: () => unknown, options: AuditOptions): Promise<Evidence> {
  const { targets, minScore = 0.8, timeout = 1000, budget = 2000 } = options;
  const caller = callerOf(audit);
  const auditor = prepareAudit(targets, [tests as Fn]);
  const started = performance.now();
  const evidence: Evidence = {
    subject: targets.map((t) => t.name || "anonymous").join(", "),
    runs: 1, discarded: 0, seed: 0, laws: ["the tests"], ms: 0,
  };
  const execute = async (): Promise<void> => {
    await settled(Promise.resolve(tests()), timeout);
  };
  // Straight from the caller, so that a failing test reads like a failing test.
  await execute();
  let failure: unknown;
  await examine(
    auditor,
    targets,
    {
      laws: evidence.laws,
      inputs: 1,
      budget,
      timeout,
      *replay(_index, limit, [run]) {
        try {
          const result = run!();
          if (isThenable(result)) yield settled(result, limit);
          return [];
        } catch (error) {
          failure = error;
          return evidence.laws;
        }
      },
    },
    evidence,
    minScore,
    (verdict, message, extra) => {
      evidence.ms = performance.now() - started;
      throw new DisproveError(verdict, message, { ...extra, evidence, caller });
    },
    () => `The tests passed, then failed when run again: ${String(failure)}\n\nThey depend on state that the first run left behind.`,
  );
  evidence.ms = performance.now() - started;
  publish(evidence);
  return evidence;
}
