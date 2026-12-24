import * as fc from "fast-check";
import { similarity } from "./copy.ts";
import { Hang, isThenable, scope, settled } from "./flow.ts";
import type { Fn } from "./inspect.ts";
import { callerOf, DisproveError, type Evidence, tidy } from "./report.ts";
import { type Options, search, SKIP, TERMINATES, type Violation } from "./search.ts";
import { clone, equal, hash, show, showArgs } from "./value.ts";

type AnyFn = (...args: any[]) => any;

/** One generator per parameter, or a single generator for the whole argument list when arguments depend on each other. */
export type Given<Args extends unknown[]> = { [K in keyof Args]: fc.Arbitrary<Args[K]> } | fc.Arbitrary<Args>;

export interface DisproveOptions<F extends AnyFn> extends Options<Parameters<F>> {
  given: Given<Parameters<F>>;
  /**
   * What must be true of every call, by name. A law breaks by returning false or by throwing, so assertion libraries
   * work too. It receives the result followed by the original arguments.
   */
  holds?: Record<string, (out: Awaited<ReturnType<F>>, ...args: Parameters<F>) => unknown>;
  /** A slower, obviously correct version (or the one being replaced) that must always agree. */
  matches?: (...args: Parameters<F>) => ReturnType<F> | Awaited<ReturnType<F>>;
  /** How to compare with `matches`. Default: deep equality, with NaN equal to itself and 0 equal to -0. */
  equal?: (out: Awaited<ReturnType<F>>, expected: Awaited<ReturnType<F>>) => boolean;
  /** Only consider inputs for which this is true. Prefer generating valid inputs. */
  when?: (...args: Parameters<F>) => boolean;
  /** Which errors are part of the contract. Without it any throw is a failure, unless `matches` throws as well. */
  throws?: (error: any, ...args: Parameters<F>) => boolean;
  /** Set when modifying the arguments is the point. */
  mutates?: boolean;
  /** Set when `matches` is deliberately almost the same code. */
  allowCopy?: boolean;
}

const NO_CRASH = "does not throw";
const NO_MUTATION = "leaves its arguments alone";
const BUILTIN = new Set([TERMINATES, NO_CRASH, NO_MUTATION]);
const COPY_THRESHOLD = 0.9;

/**
 * Tries to prove that `subject` breaks one of its laws, then that the laws would not notice if it did.
 * Resolves with the evidence when both attempts fail; rejects with a `DisproveError` otherwise.
 */
export async function disprove<F extends AnyFn>(subject: F, options: DisproveOptions<F>): Promise<Evidence> {
  type Args = Parameters<F>;
  type Out = Awaited<ReturnType<F>>;
  const caller = callerOf(disprove);
  const { given, holds = {}, matches, when, throws } = options;
  const name = subject.name || "the function";
  const same = options.equal ?? equal;
  const matchLaw = matches && `matches ${matches.name && matches.name !== "matches" ? matches.name : "the reference"}`;
  const userLaws = Object.entries(holds);
  const laws = [...(matchLaw ? [matchLaw] : []), ...userLaws.map(([law]) => law)];
  if (laws.length === 0) throw new TypeError("disprove() needs something to check: pass `holds`, `matches` or both.");

  if (matches && !options.allowCopy && similarity(subject, matches) >= COPY_THRESHOLD) {
    throw new DisproveError(
      "copied",
      `${matchLaw!.slice(8)} is the same algorithm as ${name}, so it has the same bugs and agreeing proves nothing.\n\n` +
        "Write the reference the slow, obvious way: brute force, a full scan, the definition spelled out.\n" +
        "If they really are meant to be near-identical:  allowCopy: true",
      { caller },
    );
  }

  function* attempt(args: Args, timeout: number, [call]: Fn[]): Generator<unknown, Violation[] | typeof SKIP, any> {
    if (when && !when(...clone(args))) return SKIP;
    const passed = clone(args);
    let out: Out | undefined;
    let error: unknown;
    let threw = false;
    scope.on = true;
    try {
      const result: unknown = call!(...passed);
      out = isThenable(result) ? yield settled(result, timeout) : result;
    } catch (e) {
      if (fc.PreconditionFailure.isFailure(e)) return SKIP;
      if (e instanceof Hang) return [{ law: TERMINATES, error: e }];
      threw = true;
      error = e;
    } finally {
      scope.on = false;
    }
    const broken: Violation[] = [];

    if (matches) {
      let expected: Out | undefined;
      let expectedError: unknown;
      let bothThrow = false;
      try {
        expected = yield matches(...clone(args));
      } catch (e) {
        if (fc.PreconditionFailure.isFailure(e)) return SKIP;
        bothThrow = threw;
        expectedError = e;
        if (!threw) broken.push({ law: matchLaw!, returned: out, expected: e });
      }
      if (bothThrow) return [];
      if (!threw && !expectedError && !same(out as Out, expected as Out)) {
        broken.push({ law: matchLaw!, returned: out, expected });
      }
    }
    if (threw) {
      return throws?.(error, ...clone(args)) ? [] : [...broken, { law: NO_CRASH, error }];
    }
    if (!options.mutates && !equal(passed, args)) {
      return [...broken, { law: NO_MUTATION, returned: out, expected: passed }];
    }
    // Laws get the very objects involved, so that they can be about identity too.
    const seen = options.mutates ? clone(args) : passed;
    const before = clone(out);
    for (const [law, holdsFor] of userLaws) {
      try {
        const verdict: unknown = yield holdsFor(out as Out, ...seen);
        if (verdict === false) broken.push({ law, returned: before });
      } catch (e) {
        if (fc.PreconditionFailure.isFailure(e)) return SKIP;
        broken.push({ law, returned: before, error: e });
      }
      if (!equal(out, before) || !equal(seen, args)) {
        throw new TypeError(`The law "${law}" modifies the values it is given, which misleads the laws after it. Copy them first.`);
      }
    }
    return broken;
  }

  const source = (fn: AnyFn): string => Function.prototype.toString.call(fn);
  return search<Args>(
    {
      subject: name,
      arbitrary: (Array.isArray(given) ? fc.tuple(...given) : given) as fc.Arbitrary<Args>,
      laws,
      targets: [subject],
      entries: [subject],
      defaultSeed: hash([subject, ...(matches ? [matches] : []), ...userLaws.map(([, law]) => law)].map(source).join("\n")),
      attempt,
      builtin: BUILTIN,
      literal: (args) => `[${showArgs(args, 2000)}]`,
      explain(args, { law, returned, expected, error }) {
        const rows: [string, string][] = [["call", `${subject.name || "fn"}(${showArgs(args)})`]];
        if (law === NO_MUTATION) return [...rows, ["arguments after", showArgs(expected as Args)]];
        if (law === NO_CRASH || law === TERMINATES) return [...rows, ["error", describeError(error)]];
        rows.push(["returned", show(returned)]);
        if (law === matchLaw) rows.push([expected instanceof Error ? "should throw" : "expected", show(expected)]);
        if (error) rows.push(["law threw", describeError(error)]);
        if (Object.hasOwn(holds, law)) rows.push(["law", tidy(source(holds[law]!), 200)]);
        return rows;
      },
    },
    options,
    caller,
  );
}

export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return show(error);
  const frame = error.stack?.split("\n").find((l) => /^\s+at .*[\w)]:\d+:\d+\)?$/.test(l) && !/node:|node_modules/.test(l));
  const message = error.message.split("\n").slice(0, 6).join("\n");
  return `${error.name}: ${message}${frame ? `\n${frame.trim()}` : ""}`;
}
