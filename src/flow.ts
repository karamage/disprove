import vm from "node:vm";

export type Maybe<T> = T | Promise<T>;

export const isThenable = (v: unknown): v is PromiseLike<unknown> =>
  typeof v === "object" && v !== null && typeof (v as any).then === "function";

/**
 * Runs a generator, resolving every value it yields. It stays fully synchronous until a promise shows up, so
 * synchronous code under test is never interleaved with anything else.
 */
export function drive<T>(gen: Generator<unknown, T, any>): Maybe<T> {
  let step = gen.next();
  while (!step.done) {
    const value = step.value;
    if (isThenable(value)) return resume(gen, value);
    step = gen.next(value);
  }
  return step.value;
}

async function resume<T>(gen: Generator<unknown, T, any>, pending: PromiseLike<unknown>): Promise<T> {
  for (;;) {
    let step: IteratorResult<unknown, T>;
    let value: unknown;
    let failed = false;
    try {
      value = await pending;
    } catch (error) {
      failed = true;
      value = error;
    }
    step = failed ? gen.throw(value) : gen.next(value);
    while (!step.done && !isThenable(step.value)) step = gen.next(step.value);
    if (step.done) return step.value;
    pending = step.value as PromiseLike<unknown>;
  }
}

/** Whether the code under test, as opposed to a law, is what is executing right now. */
export const scope = { on: false };

export class Hang extends Error {
  override name = "Hang";
}

// The main realm's global: `vm.Script#runInThisContext` always runs there, even when we are loaded inside a VM context.
export const mainGlobal = vm.runInThisContext("globalThis") as Record<PropertyKey, unknown>;
const SLOT = Symbol.for("disprove.guarded");
const trampoline = new vm.Script(`globalThis[Symbol.for("disprove.guarded")]()`);

/** Calls `fn`, interrupting it with a `Hang` if its synchronous part runs longer than `ms`. Beats `while (true)`. */
export function guarded<T>(fn: () => T, ms: number): T {
  const previous = mainGlobal[SLOT];
  mainGlobal[SLOT] = fn;
  try {
    return trampoline.runInThisContext({ timeout: Math.max(1, Math.ceil(ms)) }) as T;
  } catch (error) {
    if ((error as any)?.code === "ERR_SCRIPT_EXECUTION_TIMEOUT") throw new Hang(`still running after ${ms} ms`);
    throw error;
  } finally {
    mainGlobal[SLOT] = previous;
  }
}

/** The asynchronous counterpart of `guarded`, for promises that never settle. */
export async function settled<T>(promise: PromiseLike<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Hang(`promise not settled after ${ms} ms`)), ms);
  });
  try {
    return await Promise.race([promise, late]);
  } finally {
    clearTimeout(timer);
  }
}
