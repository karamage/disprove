import type { Audit, Survivor } from "./audit.ts";

export interface Evidence {
  subject: string;
  /** Inputs that were executed and satisfied every law. */
  runs: number;
  /** Generated inputs thrown away by `when` or `fc.pre`. */
  discarded: number;
  seed: number;
  laws: string[];
  /** Absent when disabled, or when the runtime cannot do it. */
  audit?: Audit;
  /** Why there is no audit, if one was wanted. */
  auditSkipped?: string;
  ms: number;
}

export interface Counterexample {
  law: string;
  /** Arguments of the smallest failing call. For `disproveModel`, the steps. */
  input: unknown;
  returned?: unknown;
  expected?: unknown;
  error?: unknown;
  seed: number;
}

export type Verdict =
  /** The code broke a law. */
  | "disproved"
  /** The code passed, but would have passed with bugs in it too. */
  | "weak"
  /** The same input gave different results. */
  | "flaky"
  /** Nearly every generated input was rejected. */
  | "starved"
  /** `matches` is the implementation all over again. */
  | "copied"
  /** Nothing in the targets can be mutated, so passing means nothing. */
  | "untestable";

export class DisproveError extends Error {
  override name = "DisproveError";
  readonly verdict: Verdict;
  readonly counterexample: Counterexample | undefined;
  readonly evidence: Partial<Evidence>;

  constructor(
    verdict: Verdict,
    message: string,
    details: { counterexample?: Counterexample; evidence?: Partial<Evidence>; cause?: unknown; caller?: Caller } = {},
  ) {
    super(message, details.cause === undefined ? undefined : { cause: details.cause });
    this.verdict = verdict;
    this.counterexample = details.counterexample;
    this.evidence = details.evidence ?? {};
    // Point at the user's call rather than at our internals.
    if (details.caller) this.stack = `${this.name}: ${message}\n${details.caller.frames}`;
  }
}

export interface Caller {
  frames: string;
}

export function callerOf(entry: (...args: any[]) => unknown): Caller {
  const holder: { stack?: string } = {};
  Error.captureStackTrace(holder, entry);
  return { frames: (holder.stack ?? "").split("\n").slice(1).join("\n") };
}

export const percent = (score: number): string => `${Math.floor(score * 100)}%`;

export function table(rows: [string, string][]): string {
  const width = Math.max(...rows.map(([k]) => k.length));
  return rows.map(([k, v]) => `  ${k.padEnd(width)}  ${v.replaceAll("\n", `\n${" ".repeat(width + 4)}`)}`).join("\n");
}

const MAX_SURVIVORS = 10;

function listSurvivors(survivors: Survivor[]): string {
  const rows = survivors.slice(0, MAX_SURVIVORS).map((s): [string, string] => {
    const where = s.file ? `${s.file}:${s.line}` : "?";
    return [where, `${s.before}  →  ${s.after}`];
  });
  const more = survivors.length - rows.length;
  return table(rows) + (more > 0 ? `\n  … and ${more} more` : "");
}

export function describeAudit(audit: Audit): string {
  const reached = audit.survivors.filter((s) => s.reached);
  const unreached = audit.survivors.filter((s) => !s.reached);
  const parts: string[] = [];
  if (reached.length > 0) parts.push(`Everything still passed with the code changed like this:\n${listSurvivors(reached)}`);
  if (unreached.length > 0) parts.push(`No input ever executed this code:\n${listSurvivors(unreached)}`);
  if (audit.idleLaws.length > 0) {
    parts.push(`These never noticed any injected bug: ${audit.idleLaws.map((l) => `"${l}"`).join(", ")}`);
  }
  if (audit.untried > 0) parts.push(`${audit.untried} more were not tried: the time budget ran out.`);
  return parts.join("\n\n");
}

/** One line for a passing check, suitable for a pull request. */
export function summarize(e: Evidence): string {
  const parts = [`${e.subject}: ${count(e.runs, "input")}, ${count(e.laws.length, "law")}`];
  if (e.audit) parts.push(`caught ${e.audit.caught}/${e.audit.injected} injected bugs (${percent(e.audit.score)})`);
  if (e.audit?.untried) parts.push(`${e.audit.untried} not tried`);
  if (e.auditSkipped) parts.push(`not audited: ${e.auditSkipped}`);
  if (e.discarded > 0) parts.push(`${e.discarded} inputs discarded`);
  parts.push(`${Math.round(e.ms)} ms`);
  return parts.join(" · ");
}

let warned = false;
export function publish(evidence: Evidence): void {
  const mode = process.env.DISPROVE_REPORT;
  if (mode && mode !== "0") {
    const details = evidence.audit ? describeAudit(evidence.audit) : "";
    console.log(`✓ ${summarize(evidence)}${details ? `\n\n${details}\n` : ""}`);
  } else if (evidence.auditSkipped && !warned) {
    warned = true;
    console.warn(`disprove: laws are not being audited (${evidence.auditSkipped}). Run the tests on Node.js for the full check.`);
  }
}

export const count = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? "" : "s"}`;

/** Code as its author would recognize it: on one line, without what module runners and transpilers do to imports. */
export function tidy(code: string, max: number): string {
  const line = code
    .replace(/\(0,\s*(?:\w+\.)?(\w+)\)/g, "$1")
    .replace(/__vi(?:te_ssr)?_import_\w+__\./g, "")
    .replace(/\s+/g, " ")
    .trim();
  return line.length > max ? `${line.slice(0, max - 3)}...` : line;
}
