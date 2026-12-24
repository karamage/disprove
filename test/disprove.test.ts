import * as fc from "fast-check";
import { describe, expect, test, vi } from "vitest";
import { disprove, DisproveError, summarize } from "../src/index.ts";
import * as s from "./fixtures/subjects.ts";

const rejection = async (run: Promise<unknown>): Promise<DisproveError> => {
  const outcome = await run.then(() => new Error("it passed"), (e: unknown) => e);
  if (!(outcome instanceof DisproveError)) throw outcome;
  return outcome;
};

describe("finding bugs", () => {
  test("reports the smallest input, the law and what to do with them", async () => {
    const e = await rejection(
      disprove(s.double, { given: [fc.integer()], holds: { "stays under 1000": (out) => out < 1000 } }),
    );
    expect(e.verdict).toBe("disproved");
    expect(e.counterexample).toMatchObject({ law: "stays under 1000", input: [500], returned: 1000 });
    expect(e.message).toContain("double broke a law: stays under 1000");
    expect(e.message).toContain("call      double(500)");
    expect(e.message).toContain("cases  [[500]]");
    expect(e.stack).toMatch(/disprove\.test\.ts/);
  });

  test("a crash is a failure, with the line it came from", async () => {
    const e = await rejection(disprove(s.crashes, { given: [fc.nat()], holds: { same: (out, n) => out === n } }));
    expect(e.counterexample).toMatchObject({ law: "does not throw", input: [101] });
    expect(e.message).toMatch(/RangeError: too big: 101\s+at .*subjects\.ts/);
  });

  test("unless it is part of the contract", async () => {
    await disprove(s.crashes, {
      given: [fc.nat(200)],
      holds: { same: (out, n) => out === n && n <= 100 },
      throws: (error, n) => error instanceof RangeError && n > 100,
    });
  });

  test("an infinite loop is interrupted", async () => {
    const e = await rejection(
      disprove(s.spins, { given: [fc.nat()], holds: { same: (out, n) => out === n }, timeout: 30 }),
    );
    expect(e.counterexample!.law).toBe("returns in time");
    expect(e.message).toContain("spins did not return");
  });

  test("so is a promise that never settles", async () => {
    const e = await rejection(
      disprove(s.neverSettles, { given: [fc.nat()], holds: { next: (out, n) => out === n + 1 }, timeout: 30 }),
    );
    expect(e.counterexample!.law).toBe("returns in time");
  });

  test("modifying the arguments is caught, even though the laws see the originals", async () => {
    const options = {
      given: [fc.array(fc.integer())] as [fc.Arbitrary<number[]>],
      holds: { sorted: (out: number[]) => out.every((x, i) => i === 0 || out[i - 1]! <= x) },
    };
    const e = await rejection(disprove(s.sortsInPlace, options));
    expect(e.counterexample!.law).toBe("leaves its arguments alone");
    const reference = (xs: number[]) => xs.toSorted((a, b) => a - b);
    await disprove(s.sortsInPlace, { given: options.given, matches: reference, mutates: true });
  });

  test("shrinking sticks to the law that broke first", async () => {
    const e = await rejection(
      disprove(s.double, {
        given: [fc.integer({ min: 0, max: 10_000 })],
        holds: { "under 5000": (out) => out < 5000, "not 42": (out) => out !== 42 },
      }),
    );
    expect(["2500", "21"]).toContain(String((e.counterexample!.input as number[])[0]));
    expect(e.counterexample!.input).toEqual(e.counterexample!.law === "under 5000" ? [2500] : [21]);
  });

  test("laws can use assertions, and can be asynchronous", async () => {
    const e = await rejection(
      disprove(s.double, { given: [fc.nat()], holds: { small: async (out) => expect(out).toBeLessThan(10) } }),
    );
    expect(e.counterexample!.input).toEqual([5]);
    expect(e.message).toContain("law threw");
  });

  test("laws see the actual objects, and must not touch them", async () => {
    const same = <T,>(xs: T): T => xs;
    const given: [fc.Arbitrary<number[]>] = [fc.array(fc.integer())];
    await disprove(same<number[]>, { given, holds: { identity: (out, xs) => out === xs }, audit: false });
    const sorting = { sorted: (out: number[]) => out.sort((a, b) => a - b) && true };
    await expect(disprove(same<number[]>, { given, holds: sorting, audit: false })).rejects.toThrow('"sorted" modifies');
  });

  test("known cases run first", async () => {
    await disprove(s.rare, { given: [fc.nat(1000)], holds: { next: (out, n) => out === n + 1 }, minScore: 0.4 });
    const e = await rejection(
      disprove(s.rare, { given: [fc.nat()], holds: { next: (out, n) => out === n + 1 }, cases: [[123_456_789]] }),
    );
    expect(e.counterexample!.input).toEqual([123_456_789]);
  });
});

describe("comparing with a reference", () => {
  test("shows both results", async () => {
    const e = await rejection(
      disprove(s.double, { given: [fc.nat()], matches: function addOne(n) { return n + 1; } }),
    );
    expect(e.counterexample).toMatchObject({ law: "matches addOne", input: [0], returned: 0, expected: 1 });
  });

  test("both throwing counts as agreeing, one of them does not", async () => {
    await disprove(s.crashes, {
      given: [fc.nat(200)],
      matches: (n) => {
        if (n >= 101) throw new Error("different message");
        return n;
      },
    });
    const e = await rejection(disprove(s.crashes, { given: [fc.nat(200)], matches: (n) => n }));
    expect(e.counterexample!.input).toEqual([101]);
  });

  test("refuses a reference that is the implementation in disguise", async () => {
    const e = await rejection(disprove(s.sumTo, { given: [fc.nat(100)], matches: s.sumToCopy }));
    expect(e.verdict).toBe("copied");
    await disprove(s.sumTo, { given: [fc.nat(100)], matches: s.sumToCopy, allowCopy: true });
    await disprove(s.sumTo, { given: [fc.nat(100)], matches: (n) => (n * (n + 1)) / 2 });
  });
});

describe("refusing to vouch for a check that proves nothing", () => {
  test("laws that miss injected bugs", async () => {
    const e = await rejection(
      disprove(s.sumTo, { given: [fc.nat(50)], holds: { "is a number": (out) => typeof out === "number" } }),
    );
    expect(e.verdict).toBe("weak");
    expect(e.message).toMatch(/test\/fixtures\/subjects\.ts:\d+ +total \+= i {2}→ {2}total -= i/);
  });

  test("a law that forgets to return", async () => {
    const forgetful = (out: number, n: number) => {
      void (out === n * 2);
    };
    const e = await rejection(disprove(s.double, { given: [fc.nat()], holds: { doubles: forgetful } }));
    expect(e.verdict).toBe("weak");
    expect(e.message).toContain('never noticed any injected bug: "doubles"');
  });

  test("code that no input reaches", async () => {
    const e = await rejection(
      disprove(s.rare, { given: [fc.nat(1000)], holds: { next: (out, n) => out === n + 1 }, minScore: 1 }),
    );
    expect(e.message).toMatch(/No input ever executed this code:\n +test\/fixtures\/subjects\.ts:\d+/);
  });

  test("generators that produce almost nothing valid", async () => {
    const e = await rejection(
      disprove(s.double, { given: [fc.integer()], holds: { even: () => true }, when: (n) => n === 12_345 }),
    );
    expect(e.verdict).toBe("starved");
  });

  test("wrappers, until told what they wrap", async () => {
    const roundTrip = (xs: number[]) => s.parse(s.format(xs));
    const options = {
      given: [fc.array(fc.nat())] as [fc.Arbitrary<number[]>],
      holds: { "comes back": (out: number[], xs: number[]) => out.join() === xs.join() },
    };
    expect((await rejection(disprove(roundTrip, options))).verdict).toBe("untestable");
    const evidence = await disprove(roundTrip, { ...options, targets: [s.parse, s.format] });
    expect(evidence.audit!.injected).toBeGreaterThan(3);
    expect((await rejection(disprove(roundTrip, { ...options, targets: [s.sumTo] }))).message).toContain("without ever calling sumTo");
  });

  test("results that change from call to call", async () => {
    for (const subject of [s.roll, s.counts]) {
      const e = await rejection(disprove(subject, { given: [fc.nat()], holds: { same: (out, n) => out === n } }));
      expect(e.verdict).toBe("flaky");
    }
  });
});

describe("evidence", () => {
  test("says what was checked", async () => {
    const evidence = await disprove(s.double, { given: [fc.integer()], holds: { doubles: (out, n) => out === n + n } });
    expect(evidence).toMatchObject({ subject: "double", runs: 1000, laws: ["doubles"], audit: { score: 1, survivors: [] } });
    expect(summarize(evidence)).toMatch(/^double: 1000 inputs, 1 law · caught \d+\/\d+ injected bugs \(100%\) · \d+ ms$/);
  });

  test("the same code gets the same verdict", async () => {
    const run = () => rejection(disprove(s.double, { given: [fc.integer()], holds: { small: (out) => out < 777 } }));
    const [a, b] = [await run(), await run()];
    expect(a.message).toBe(b.message);
  });

  test("DISPROVE_SEED=random explores further", async () => {
    vi.stubEnv("DISPROVE_SEED", "random");
    const seeds = new Set<number>();
    for (let i = 0; i < 3; i++) {
      seeds.add((await disprove(s.double, { given: [fc.integer()], holds: { doubles: (out, n) => out === n + n } })).seed);
    }
    vi.unstubAllEnvs();
    expect(seeds.size).toBeGreaterThan(1);
  });

  test("too slow to audit is not the same as audited", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const slow = (n: number): number => {
      const until = performance.now() + 5;
      while (performance.now() < until);
      return n + 1;
    };
    const evidence = await disprove(slow, { given: [fc.nat()], holds: { next: () => true }, budget: 1, minScore: 0 });
    warn.mockRestore();
    expect(evidence.audit).toBeUndefined();
    expect(evidence.auditSkipped).toContain("too slow");
  });

  test("async code is audited too", async () => {
    const evidence = await disprove(s.twice, { given: [fc.integer()], holds: { doubles: (out, n) => out === n + n } });
    expect(evidence.audit!.score).toBe(1);
  });

  test("functions sharing a reassigned variable are audited together", async () => {
    const evidence = await disprove(s.remember, {
      given: [fc.nat()],
      holds: { next: (out, n) => out === n + 1 },
      minScore: 0.4,
    });
    expect(evidence.audit!.survivors.map((x) => x.before)).not.toContain("table.set(n, n + 1)");
  });

  test("injected bugs never leak into the real module", async () => {
    s.cache.clear();
    s.cachedSquare(3);
    const given: [fc.Arbitrary<number>] = [fc.nat(5)];
    const evidence = await disprove(s.cachedSquare, { given, holds: { squares: (out, n) => out === n * n }, minScore: 0.4 });
    expect(evidence.audit!.caught).toBeGreaterThan(2);
    for (const [n, square] of s.cache) expect(square).toBe(n * n);
    expect(s.cachedSquare(4)).toBe(16);
  });

  test("audits running at the same time do not disturb each other", async () => {
    const all = Array.from({ length: 8 }, () =>
      disprove(s.twice, { given: [fc.integer()], holds: { doubles: (out, n) => out === n + n }, runs: 100 }),
    );
    for (const evidence of await Promise.all(all)) expect(evidence.audit!.score).toBe(1);
  });
});

test("one generator can produce all arguments when they depend on each other", async () => {
  const at = (xs: number[], i: number): number => xs[i]!;
  const given = fc.array(fc.nat(), { minLength: 1 }).chain((xs) => fc.tuple(fc.constant(xs), fc.nat(xs.length - 1)));
  await disprove(at, { given, holds: { "is an element": (out, xs) => xs.includes(out) }, audit: false });
});
