import * as fc from "fast-check";
import { type Auditor, type Plan, prepareAudit, type Target } from "./audit.ts";
import { drive, guarded, Hang, scope } from "./flow.ts";
import type { Fn } from "./inspect.ts";
import { type Caller, count, type Counterexample, describeAudit, DisproveError, type Evidence, percent, publish, table, type Verdict } from "./report.ts";

export interface Options<Input> {
  /** Inputs to try. Default 1000. */
  runs?: number;
  /** Known inputs to always try first: past counterexamples, rows from production logs. */
  cases?: Input[];
  /** By default derived from the source under test: the same code always gets the same verdict. */
  seed?: number;
  /** Milliseconds one call may take before it counts as hanging. Default 1000. */
  timeout?: number;
  /** Milliseconds to spend searching, and again auditing. Default 2000. */
  budget?: number;
  /** Set to false to skip injecting bugs. */
  audit?: boolean;
  /** Share of injected bugs the laws must catch, from 0 to 1. Default 0.8. */
  minScore?: number;
  /** Where to inject bugs, when the function being called is only a wrapper around the interesting code. */
  targets?: Target[];
}

export interface Violation {
  law: string;
  returned?: unknown;
  expected?: unknown;
  error?: unknown;
}

export const SKIP = Symbol("skip");

export interface Check<Input> {
  subject: string;
  arbitrary: fc.Arbitrary<Input>;
  laws: string[];
  targets: Target[];
  /** Functions through which `attempt` reaches the targets. The audit swaps them for copies that carry bugs. */
  entries: Fn[];
  defaultSeed: number;
  /** One complete, repeatable check of one input. Never throws because of the code under test. */
  attempt(input: Input, timeout: number, entries: Fn[]): Generator<unknown, Violation[] | typeof SKIP, any>;
  explain(input: Input, violation: Violation): [string, string][];
  /** The input as an element of `cases`. */
  literal(input: Input): string;
  /** Told apart from laws in reports, because the name is ours rather than the user's. */
  builtin: ReadonlySet<string>;
}

export const TERMINATES = "returns in time";
const MAX_HANGS_WHILE_SHRINKING = 5;

export async function search<Input>(check: Check<Input>, options: Options<Input>, caller: Caller): Promise<Evidence> {
  const { runs = 1000, timeout = 1000, budget = 2000, minScore = 0.8 } = options;
  const envSeed = process.env.DISPROVE_SEED;
  const seed = options.seed ?? (envSeed === "random" ? (Math.random() * 2 ** 32) | 0 : envSeed ? Number(envSeed) | 0 : check.defaultSeed);
  const targets = options.targets ?? check.targets;
  const auditor = options.audit === false ? undefined : prepareAudit(targets, check.entries);
  const started = performance.now();
  const passed: Input[] = [];
  let discarded = 0;
  let hangs = 0;
  let shrinkUntil = Infinity;
  let first: string | undefined;
  let last: { input: Input; violation: Violation } | undefined;

  const run = async (input: Input): Promise<Violation[] | typeof SKIP> => {
    try {
      return await guarded(() => drive(check.attempt(input, timeout, check.entries)), timeout);
    } catch (error) {
      if (!(error instanceof Hang)) throw error;
      const culprit = scope.on ? TERMINATES : "the laws themselves return in time";
      return [{ law: culprit, error }];
    } finally {
      scope.on = false;
    }
  };

  let details!: fc.RunDetails<[Input]>;
  await fc.assert(
    fc.asyncProperty(check.arbitrary, async (input: Input) => {
      const now = performance.now();
      // Out of time: let the remaining runs, or shrink candidates, pass unexecuted.
      if (first === undefined ? now - started > budget : now > shrinkUntil || hangs > MAX_HANGS_WHILE_SHRINKING) return;
      const violations = await run(input);
      if (violations === SKIP) {
        discarded++;
        throw new fc.PreconditionFailure();
      }
      // Shrinking must stay on the bug it started with, not wander off to a different one.
      const violation = first === undefined ? violations[0] : violations.find((v) => v.law === first);
      if (!violation) {
        if (first === undefined) passed.push(input);
        return;
      }
      if (first === undefined) shrinkUntil = now + budget;
      if (violation.error instanceof Hang) hangs++;
      first = violation.law;
      last = { input, violation };
      throw new Error(violation.law);
    }),
    {
      numRuns: runs + (options.cases?.length ?? 0),
      seed,
      ...(options.cases && { examples: options.cases.map((c): [Input] => [c]) }),
      endOnFailure: false,
      // Collect the outcome instead of throwing fast-check's own report.
      noDefaultPlugins: true,
      noGlobalPlugins: true,
      plugins: [() => ({ onAllRunsComplete: (d) => void (details = d as typeof details) })],
    },
  );

  const evidence: Evidence = {
    subject: check.subject, runs: passed.length, discarded, seed: details.seed, laws: check.laws, ms: 0,
  };
  const fail: Fail = (verdict, message, extra = {}) => {
    evidence.ms = performance.now() - started;
    throw new DisproveError(verdict, message, { ...extra, evidence, caller });
  };

  if (last) {
    const { input, violation } = last;
    const again = await run(input);
    if (again === SKIP || !again.some((v) => v.law === violation.law)) {
      fail("flaky", flakyMessage(check, input, violation.law));
    }
    const headline = check.builtin.has(violation.law)
      ? `${check.subject} ${violation.law === TERMINATES ? "did not return" : `failed: ${violation.law}`}`
      : `${check.subject} broke a law: ${violation.law}`;
    const steps = details.numShrinks > 0 ? `, simplified in ${count(details.numShrinks, "step")}` : "";
    fail(
      "disproved",
      `${headline}\n\n${table(check.explain(input, violation))}\n\n` +
        `Found after ${count(passed.length, "passing input")}${steps}. Unless the law itself is wrong, fix the code. Then keep the input:\n` +
        table([["cases", `[${check.literal(input)}]`], ["seed", String(details.seed)]]),
      { counterexample: { ...violation, input, seed: details.seed }, cause: violation.error },
    );
  }
  if (details.failed && details.errorInstance) throw details.errorInstance;
  if (passed.length === 0 || details.failed) {
    fail(
      "starved",
      `${check.subject} was barely tested: ${discarded} of ${discarded + passed.length} generated inputs were discarded.\n\n` +
        "Generate valid inputs directly instead of filtering with `when` or `fc.pre`: derive one value from another\n" +
        "with .map() or .chain(), for example a range as [start, start + length].",
    );
  }

  if (auditor) {
    await examine(
      auditor,
      targets,
      {
        laws: check.laws,
        inputs: passed.length,
        *replay(index, limit, entries) {
          const violations: Violation[] | typeof SKIP = yield* check.attempt(passed[index]!, limit, entries);
          return violations === SKIP ? [] : violations.map((v) => v.law);
        },
        budget,
        timeout,
      },
      evidence,
      minScore,
      fail,
      (index, laws) => flakyMessage(check, passed[index]!, laws[0]!),
    );
  }
  evidence.ms = performance.now() - started;
  publish(evidence);
  return evidence;
}

type Fail = (verdict: Verdict, message: string, extra?: { counterexample?: Counterexample; cause?: unknown }) => never;

/** Audits the laws, records the result as evidence, and fails if they are not worth much. */
export async function examine(
  auditor: Auditor,
  targets: Target[],
  plan: Plan,
  evidence: Evidence,
  minScore: number,
  fail: Fail,
  flaky: (input: number, laws: string[]) => string,
): Promise<void> {
  const { subject, runs } = evidence;
  const outcome = await auditor(plan);
  if (outcome.status === "unsupported") {
    evidence.auditSkipped = outcome.reason;
    return;
  }
  if (outcome.status === "flaky") return fail("flaky", flaky(outcome.input, outcome.laws));
  if (outcome.status === "not-called") {
    const names = targets.map((t) => t.name || "anonymous").join(", ");
    return fail(
      "untestable",
      `${subject} passed without ever calling ${names} in a way that could be followed.\n\n` +
        "`targets` must be called by the function under test itself. If there are functions in between, list them too:\n" +
        "  targets: [inner, functionThatCallsInner]",
    );
  }
  if (outcome.status === "nothing-to-mutate") {
    return fail(
      "untestable",
      `${subject} has no logic of its own to inject bugs into, so passing says nothing about the checks.\n\n` +
        "If it wraps the code you care about, name that code:  targets: [thatFunction, ThatClass]\n" +
        "If there really is nothing to audit:                  audit: false",
    );
  }
  const { audit } = outcome;
  evidence.audit = audit;
  const blind = minScore > 0 && audit.survivors.some((s) => s.essential && s.reached);
  if (audit.score >= minScore && !blind) return;
  const requirement = audit.score < minScore ? `need ${percent(minScore)}` : "but even returning undefined goes unnoticed";
  const inputs = runs === 1 ? "" : ` ${count(runs, "input")}`;
  fail(
    "weak",
    `${subject} passed${inputs}, but so did broken versions of it: ` +
      `${audit.caught} of ${audit.injected} injected bugs were caught (${percent(audit.score)}, ${requirement}).\n\n` +
      `${describeAudit(audit)}\n\n` +
      "Tighten the checks so that these would fail, or widen the inputs to reach the code.",
  );
}

function flakyMessage<Input>(check: Check<Input>, input: Input, law: string): string {
  return (
    `${check.subject} gave different results for the same input, so no verdict can be trusted.\n\n` +
    `${table([["input", check.literal(input)], ["law", `${law} (held once, broke once)`]])}\n\n` +
    "Something hidden decides the result: a clock, Math.random(), a module-level variable, a shared connection.\n" +
    "Pass it in as an argument and generate it."
  );
}
