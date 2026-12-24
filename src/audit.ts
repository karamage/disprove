import { drive, guarded, Hang, type Maybe } from "./flow.ts";
import { type Fn, Unsupported } from "./inspect.ts";
import { createLocator, type Position } from "./locate.ts";
import { tidy } from "./report.ts";
import { type Runtime, Twins, type TwinMutant } from "./twin.ts";

/** A function or class whose source gets the injected bugs. */
export type Target = Fn | (abstract new (...args: any[]) => unknown);

export interface Survivor extends Partial<Position> {
  before: string;
  after: string;
  /** False when no input ever executed this code. */
  reached: boolean;
  /** True when whatever the function returns was replaced by undefined. */
  essential: boolean;
}

export interface Audit {
  /** Injected bugs that were tried, and how many of them the checks noticed. */
  injected: number;
  caught: number;
  /** caught / injected */
  score: number;
  survivors: Survivor[];
  /** Laws that did not notice a single injected bug. */
  idleLaws: string[];
  /** Injected bugs left untried because the time budget ran out. */
  untried: number;
}

export interface Plan {
  laws: string[];
  /** How many recorded inputs there are to replay. */
  inputs: number;
  /**
   * Replays a recorded input through `entries`, given in the same order but calling the twins. Yields whatever it needs
   * awaited and returns the names of the laws that broke.
   */
  replay(index: number, timeout: number, entries: Fn[]): Generator<unknown, string[], any>;
  budget: number;
  timeout: number;
}

export type AuditOutcome =
  | { status: "done"; audit: Audit }
  | { status: "unsupported"; reason: string }
  | { status: "nothing-to-mutate" }
  | { status: "not-called" }
  | { status: "flaky"; input: number; laws: string[] };

const MIN_INPUTS = 25;

export type Auditor = (plan: Plan) => Promise<AuditOutcome>;

/**
 * Gets ready to audit `targets` as reached through `entries`, the functions of the test that call them. To be called
 * before the test runs, while module-level state is still what the test expects to start from.
 */
export function prepareAudit(targets: Target[], entries: Fn[]): Auditor {
  const switchboard = createSwitchboard();
  let twins: Twins;
  try {
    twins = new Twins(switchboard.runtime, targets as Fn[], entries);
  } catch (error) {
    if (!(error instanceof Unsupported)) throw error;
    return async () => ({ status: "unsupported", reason: error.message });
  }
  return async (plan) => drive(auditSteps(plan, targets, entries, twins, switchboard));
}

interface Switchboard {
  runtime: Runtime;
  hit: Set<number>;
  /** Id of the mutant that is on, or -1. */
  active: number;
  loops: number;
  loopLimit: number;
}

function createSwitchboard(): Switchboard {
  const hit = new Set<number>();
  const board: Omit<Switchboard, "runtime"> = { hit, active: -1, loops: 0, loopLimit: Infinity };
  const runtime = Object.assign(
    (id: number): boolean => {
      hit.add(id);
      return id === board.active;
    },
    {
      loop(): true {
        if (++board.loops > board.loopLimit) throw new Hang("runaway loop");
        return true;
      },
    },
  );
  return Object.assign(board, { runtime });
}

function* auditSteps(
  plan: Plan,
  targets: Target[],
  originals: Fn[],
  twins: Twins,
  board: Switchboard,
): Generator<unknown, AuditOutcome, any> {
  const entries = originals.map((fn) => twins.of(fn));
  const { mutants } = twins;
  if (mutants.every((m) => m.trivial)) return { status: "nothing-to-mutate" };

  const run = (index: number, timeout: number, fns: Fn[]): Maybe<string[]> => {
    board.loops = 0;
    try {
      return guarded(() => drive(plan.replay(index, timeout, fns)), timeout);
    } catch (error) {
      if (error instanceof Hang) return ["returns in time"];
      throw error;
    }
  };

  /** Replays inputs until one breaks a law that `stop` cares about. */
  function* attempt(
    order: number[],
    timeout: number,
    stop: (laws: string[]) => boolean,
  ): Generator<unknown, { at: number; laws: string[] } | undefined, any> {
    twins.reset();
    const loop = function* (): Generator<unknown, { at: number; laws: string[] } | undefined, any> {
      for (let at = 0; at < order.length; at++) {
        board.loops = 0;
        const laws: string[] = yield* plan.replay(order[at]!, timeout, entries);
        if (laws.length > 0 && stop(laws)) return { at, laws };
      }
      return undefined;
    };
    try {
      return yield guarded(() => drive(loop()), timeout);
    } catch (error) {
      if (error instanceof Hang) return { at: -1, laws: [] };
      throw error;
    }
  }

  twins.reset();
  // Without a mutant, the recorded inputs must pass again. This also measures reach and speed.
  const order = Array.from({ length: plan.inputs }, (_, i) => i);
  let maxLoops = 0;
  const started = performance.now();
  for (const index of order) {
    const laws: string[] = yield run(index, plan.timeout, entries);
    if (laws.length === 0) {
      maxLoops = Math.max(maxLoops, board.loops);
      continue;
    }
    for (const again of order) {
      const broken: string[] = yield run(again, plan.timeout, originals);
      if (broken.length > 0) return { status: "flaky", input: again, laws: broken };
    }
    const names = targets.map((t) => t.name).join(", ");
    const reason = `a copy of ${names} behaves differently, which happens when it shares changing state with other code`;
    return { status: "unsupported", reason };
  }
  const perInput = (performance.now() - started) / Math.max(1, order.length);
  board.loopLimit = Math.max(10_000, maxLoops * 100);

  const candidates = mutants.filter((m) => board.hit.has(m.owner)).map((mutant) => ({ mutant, reached: board.hit.has(mutant.id) }));
  if (candidates.length === 0) return { status: "not-called" };
  if (candidates.every((c) => c.mutant.trivial)) return { status: "nothing-to-mutate" };

  const deadline = performance.now() + plan.budget;
  const affordable = Math.floor(plan.budget / candidates.length / Math.max(perInput, 1e-4));
  order.length = Math.min(order.length, Math.max(MIN_INPUTS, affordable));
  const timeout = Math.min(plan.timeout, Math.max(250, perInput * order.length * 20));

  const survivors: typeof candidates = [];
  const idle = new Set(plan.laws);
  const caught: TwinMutant[] = [];
  let untried = 0;
  for (const candidate of candidates) {
    if (!candidate.reached) {
      survivors.push(candidate);
      continue;
    }
    if (performance.now() > deadline) {
      untried++;
      continue;
    }
    board.active = candidate.mutant.id;
    const broken: { at: number; laws: string[] } | undefined = yield* attempt(order, timeout, () => true);
    board.active = -1;
    if (!broken) {
      survivors.push(candidate);
      continue;
    }
    caught.push(candidate.mutant);
    for (const law of broken.laws) idle.delete(law);
    // An input that exposed one bug tends to expose the next.
    if (broken.at > 0) order.unshift(...order.splice(broken.at, 1));
  }

  // A law may look idle only because another one fired first. Give it every caught bug, and every input, to itself.
  for (const law of idle) {
    for (const mutant of caught) {
      if (performance.now() > deadline) {
        idle.clear();
        break;
      }
      board.active = mutant.id;
      const broken: { laws: string[] } | undefined = yield* attempt(order, timeout, (laws) => laws.includes(law));
      board.active = -1;
      if (broken?.laws.includes(law)) {
        idle.delete(law);
        break;
      }
    }
  }

  if (caught.length === 0 && untried > 0) {
    return { status: "unsupported", reason: "it is too slow to try any injected bug within the time `budget`" };
  }
  const injected = caught.length + survivors.length;
  return {
    status: "done",
    audit: {
      injected,
      caught: caught.length,
      score: caught.length / injected,
      survivors: describe(survivors),
      idleLaws: [...idle],
      untried,
    },
  };
}

function describe(survivors: { mutant: TwinMutant; reached: boolean }[]): Survivor[] {
  const locators = new Map<string, ReturnType<typeof createLocator>>();
  return survivors.map(({ mutant, reached }) => {
    const { scriptId, url, source } = mutant.located;
    let locate = locators.get(scriptId);
    if (!locate) {
      const own = survivors.map((s) => s.mutant).filter((m) => m.located.scriptId === scriptId);
      // Some context on both sides keeps the alignment honest.
      const from = Math.max(0, Math.min(...own.map((m) => m.start)) - 2000);
      const to = Math.min(source.length, Math.max(...own.map((m) => m.end)) + 2000);
      locate = createLocator(url, source, from, to);
      locators.set(scriptId, locate);
    }
    const { before, after, essential } = mutant;
    return { ...locate(mutant.start), before: tidy(before, 70), after: tidy(after, 70), reached, essential };
  });
}
