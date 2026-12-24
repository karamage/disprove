import * as fc from "fast-check";
import { describeError } from "./disprove.ts";
import { Hang, isThenable, scope, settled } from "./flow.ts";
import type { Fn } from "./inspect.ts";
import { callerOf, type Evidence, tidy } from "./report.ts";
import { type Options, search, SKIP, TERMINATES, type Violation } from "./search.ts";
import { clone, equal, hash, show, showArgs } from "./value.ts";

/** One thing that can be done to the system. */
export interface Action<Real, Model, Args extends unknown[]> {
  /** One generator per argument. Omit it for actions without arguments. */
  given?: { [K in keyof Args]: fc.Arbitrary<Args[K]> };
  /** Steps for which this is false are left out. */
  when?: (model: Model, ...args: Args) => boolean;
  /** Does it for real. */
  real: (real: Real, ...args: Args) => unknown;
  /** Does it to the model. If it returns something, `real` must return the same. */
  model: (model: Model, ...args: Args) => unknown;
}

/** A step of a sequence: the name of the action, then its arguments. */
export type Step = [action: string, ...args: unknown[]];

export interface ModelOptions<Real, Model, Actions extends Record<string, unknown[]>>
  extends Omit<Options<Step[]>, "targets"> {
  /** Builds the system under test. Called afresh for every sequence. */
  real: () => Real | Promise<Real>;
  /** Builds the simplest thing that behaves the same: a number, an array, a Map. */
  model: () => Model;
  actions: { [Name in keyof Actions]: Action<Real, Model, Actions[Name]> };
  /** What must be true after every step, by name. Breaks by returning false or by throwing. */
  holds?: Record<string, (real: Real, model: Model) => unknown>;
  /** The classes or functions `real` is made of, to inject bugs into. Defaults to the class of whatever `real` builds. */
  targets?: Options<Step[]>["targets"];
  /** Longest sequence to try. Default 30. */
  maxSteps?: number;
}

interface Broken {
  at: number;
  model: unknown;
}

const NO_CRASH = "does not throw";

/**
 * Tries to find a sequence of actions after which a stateful system and a simple model of it disagree, then checks that
 * the comparison would notice bugs in the system.
 */
export async function disproveModel<Real, Model, Actions extends Record<string, unknown[]>>(
  options: ModelOptions<Real, Model, Actions>,
): Promise<Evidence> {
  const caller = callerOf(disproveModel);
  const { real: createReal, model: createModel, holds = {}, maxSteps = 30 } = options;
  const actions = options.actions as unknown as Record<string, Action<Real, Model, unknown[]>>;
  const names = Object.keys(actions);
  if (names.length === 0) throw new TypeError("disproveModel() needs at least one action.");
  const sameResult = (name: string): string => `${name} returns what the model says`;
  // Comparing return values only becomes a law once the model returns one.
  const laws = Object.keys(holds);

  const sample = await createReal();
  const built = (sample as any)?.constructor;
  const inferred = typeof built === "function" && built !== Object ? built : createReal;
  const subject = inferred === createReal ? createReal.name || "the system" : built.name;
  const lastBroken = new WeakMap<Violation, Broken>();

  function* attempt(steps: Step[], timeout: number, [create, ...perform]: Fn[]): Generator<unknown, Violation[] | typeof SKIP, any> {
    const model = createModel();
    let real: Real;
    scope.on = true;
    try {
      real = yield create!();
    } finally {
      scope.on = false;
    }
    const broken: Violation[] = [];
    const report = (at: number, violation: Violation): void => {
      broken.push(violation);
      lastBroken.set(violation, { at, model: clone(model) });
    };
    for (const [at, [name, ...args]] of steps.entries()) {
      const action = actions[name]!;
      if (action.when && !action.when(model, ...clone(args))) continue;
      const expected: unknown = clone(action.model(model, ...clone(args)));
      if (expected !== undefined && !laws.includes(sameResult(name))) laws.push(sameResult(name));
      let returned: unknown;
      scope.on = true;
      try {
        const result = perform[names.indexOf(name)]!(real, ...clone(args));
        returned = isThenable(result) ? yield settled(result, timeout) : result;
      } catch (error) {
        report(at, { law: error instanceof Hang ? TERMINATES : NO_CRASH, error });
        return broken;
      } finally {
        scope.on = false;
      }
      if (expected !== undefined && !equal(returned, expected)) report(at, { law: sameResult(name), returned, expected });
      for (const [law, holdsFor] of Object.entries(holds)) {
        try {
          if ((yield holdsFor(real, model)) === false) report(at, { law });
        } catch (error) {
          report(at, { law, error });
        }
      }
      // Later steps would only pile onto a state that is already wrong.
      if (broken.length > 0) return broken;
    }
    return broken;
  }

  const step = fc.oneof(
    ...names.map((name) => fc.tuple(...(actions[name]!.given ?? [])).map((args): Step => [name, ...args])),
  );
  const call = ([name, ...args]: Step): string => `${name}(${showArgs(args)})`;
  const userCode = names.flatMap((n) => [actions[n]!.real, actions[n]!.model]);

  return search<Step[]>(
    {
      subject,
      arbitrary: fc.array(step, { minLength: 1, maxLength: maxSteps, size: "max" }),
      laws,
      targets: [inferred],
      entries: [createReal, ...names.map((n) => actions[n]!.real as Fn)],
      defaultSeed: hash([built ?? createReal, ...userCode, ...Object.values(holds)].map(String).join("\n")),
      attempt,
      builtin: new Set([TERMINATES, NO_CRASH]),
      literal: (steps) => show(steps, 4000),
      explain(steps, violation) {
        const { law, returned, expected, error } = violation;
        const { at, model } = lastBroken.get(violation) ?? { at: steps.length - 1, model: undefined };
        const rows: [string, string][] = [["steps", steps.slice(0, at + 1).map((s, i) => `${i + 1}. ${call(s)}`).join("\n")]];
        if (names.some((n) => sameResult(n) === law)) rows.push(["returned", show(returned)], ["expected", show(expected)]);
        if (model !== undefined) rows.push(["model", show(model)]);
        if (error) rows.push(["error", describeError(error)]);
        if (Object.hasOwn(holds, law)) rows.push(["law", tidy(String(holds[law]), 200)]);
        return rows;
      },
    },
    options,
    caller,
  );
}
