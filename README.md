<div align="center">

# disprove

**Property-based testing for code you didn't write.**

[![CI](https://github.com/karamage/disprove/actions/workflows/ci.yml/badge.svg)](https://github.com/karamage/disprove/actions/workflows/ci.yml)
[![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

English · [日本語](README.ja.md)

<img src="assets/demo.svg" alt="Terminal: a law about medians passes 1000 inputs, and disprove reports that it also accepts a version of the function that returns undefined." width="860">

</div>

Your agent wrote the function. It also wrote the tests, and they are green. What does that tell you?

`disprove` tries to prove the code wrong, twice:

1. **It attacks the code.** [fast-check](https://fast-check.dev) generates a thousand inputs and shrinks whatever breaks
   your law to the smallest example.
2. **It attacks the test.** If nothing broke, it injects bugs into your function, one at a time, and replays the same
   inputs. If your laws stay green with the bugs in, you get a failure listing what they missed.

You get to read three lines of law instead of three hundred lines of implementation, and to know that those three lines
hold weight.

- **No setup.** No config file, no plugin, no build step. One function call inside the test runner you already use.
- **Fast.** Both steps together usually take 0.1 to 0.5 seconds per function.
- **Made to be read by agents.** Failures are short, name the line, and say what to do next. Same code, same verdict.
- **Nothing new to learn.** Generators are plain fast-check, which every model already knows.

## Install

```sh
npm install --save-dev fast-check https://github.com/karamage/disprove/releases/download/v0.1.0/disprove-0.1.0.tgz
```

Works with Vitest, `node:test` and Jest, on Node.js 22.12 or later, with fast-check 4.11+ or 5.

To teach your coding agent when and how to use it, add the [skill](skills/disprove/SKILL.md):

```sh
npx skills add karamage/disprove
```

## It attacks the code

Here is a function that spreads a discount over a cart. Its two unit tests pass.

```ts
export function allocateDiscount(prices: number[], discount: number): number[] {
  const total = prices.reduce((sum, p) => sum + p, 0);
  return prices.map((price) => Math.max(0, price - Math.floor((price * discount) / total)));
}
```

State what must be true of every cart, and hand it over:

```ts
import * as fc from "fast-check";
import { disprove } from "disprove";
import { test } from "vitest";

test("allocateDiscount", async () => {
  await disprove(allocateDiscount, {
    given: [fc.array(fc.nat(100_000)), fc.nat(100_000)],
    holds: {
      "the total drops by exactly the discount": (after, prices, discount) =>
        sum(after) === Math.max(0, sum(prices) - discount),
    },
  });
});
```

```text
DisproveError: allocateDiscount broke a law: the total drops by exactly the discount

  call      allocateDiscount([1,1], 1)
  returned  [1,1]
  law       (after, prices, discount) => sum(after) === Math.max(0, sum(prices) - discount)

Found after 0 passing inputs, simplified in 67 steps. Unless the law itself is wrong, fix the code. Then keep the input:
  cases  [[[1,1], 1]]
  seed   -325311304
```

Two items at ¥1, ¥1 off, and nobody gets the discount. Paste the `cases` line into the options and that input is tried
first from now on.

## It attacks the test

This law is the textbook definition of a median: at most half of the values lie below it, and at most half above.

```ts
await disprove(median, {
  given: [fc.array(fc.integer(), { minLength: 1 })],
  holds: {
    "splits the list in half": (m, xs) =>
      xs.filter((x) => x < m).length <= xs.length / 2 && xs.filter((x) => x > m).length <= xs.length / 2,
  },
});
```

`median` is correct, and a thousand inputs agree. With plain property-based testing that is a green check. Here:

```text
DisproveError: median passed 1000 inputs, but so did broken versions of it: 15 of 18 injected bugs were caught (83%, but even returning undefined goes unnoticed).

Everything still passed with the code changed like this:
  examples/median.ts:3  sorted.length / 2  →  sorted.length * 2
  examples/median.ts:4  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - ...  →  return undefined
  examples/median.ts:4  sorted.length % 2 === 1  →  true

Tighten the checks so that these would fail, or widen the inputs to reach the code.
```

`x < undefined` is always false, so a `median` that returns nothing at all satisfies the law. This is how a plausible test
from a hurried agent, or a hurried human, ends up verifying nothing. It is also why weakening a law to get to green does
not work.

## The strongest law: a version too simple to be wrong

Write the slow, obvious version yourself, let the agent write the fast one, and require them to agree:

```ts
function countEveryUnit(intervals: [number, number][]) {
  const covered = new Set<number>();
  for (const [start, end] of intervals) for (let t = start; t < end; t++) covered.add(t);
  return covered.size;
}

await disprove(totalCovered, { given: [fc.array(interval)], matches: countEveryUnit });
```

You review six lines, however clever `totalCovered` becomes. If `matches` turns out to be the implementation with the
variables renamed, `disprove` refuses it: the two would share their bugs.

## Stateful code

`disproveModel` finds the shortest sequence of calls after which a class and a plain model of it disagree.

```ts
await disproveModel({
  real: () => new Inventory(),
  model: () => ({ stock: 0, reserved: new Map<string, number>() }),
  actions: {
    restock: { given: [quantity], real: (r, n) => r.restock(n), model: (m, n) => void (m.stock += n) },
    reserve: { given: [order, quantity], real: (r, id, n) => r.reserve(id, n), model: (m, id, n) => { /* … */ } },
    cancel: { given: [order], real: (r, id) => r.cancel(id), model: (m, id) => { /* … */ } },
  },
  holds: { "stock agrees": (r, m) => r.stock === m.stock },
});
```

```text
DisproveError: Inventory broke a law: reserve returns what the model says

  steps     1. reserve("a", 0)
            2. cancel("a")
            3. reserve("a", 0)
  returned  false
  expected  true
  model     {"stock":0,"reserved":new Map([["a",0]])}
```

The [complete example](examples/inventory.test.ts) is in the repository, next to [the others](examples).

## The tests you already have

`audit` puts ordinary tests through the second step. These are the two unit tests from above:

```ts
await audit(
  () => {
    expect(allocateDiscount([1000, 1000], 200)).toEqual([900, 900]);
    expect(allocateDiscount([1000, 3000], 400)).toEqual([900, 2700]);
  },
  { targets: [allocateDiscount], minScore: 0.9 },
);
```

```text
DisproveError: allocateDiscount passed, but so did broken versions of it: 9 of 11 injected bugs were caught (81%, need 90%).

Everything still passed with the code changed like this:
  examples/discount.ts:5  Math.floor(price * discount / total)  →  Math.ceil(price * discount / total)
  examples/discount.ts:6  0  →  1

Tighten the checks so that these would fail, or widen the inputs to reach the code.
```

Line 5 is where the real bug is. Note the 81%, though: tests can score well and still miss a bug that is already there.
Injected bugs measure the tests; only generated inputs search the code. That is why `disprove` does both.

## Options

| `disprove(fn, options)` | |
| --- | --- |
| `given` | One fast-check generator per parameter, or one that produces the whole argument list |
| `holds` | Laws by name: `(result, ...args) => boolean`. Throwing fails too, so `expect` works. May be async |
| `matches` | A reference implementation that must agree. Compared deeply, `0` equal to `-0`; override with `equal` |
| `throws` | `(error, ...args) => boolean`: which errors are part of the contract |
| `when` | Skips inputs. Prefer generating valid ones |
| `mutates` | Set to `true` if `fn` is meant to modify its arguments. Otherwise doing so is a failure |

| Shared with `disproveModel` | Default | |
| --- | --- | --- |
| `cases` | | Inputs to always try first: old counterexamples, rows from production logs |
| `runs` | `1000` | Inputs to generate |
| `minScore` | `0.8` | Share of injected bugs that must be caught |
| `targets` | `fn` | Functions and classes to inject bugs into, when `fn` is a wrapper |
| `audit` | `true` | `false` skips the second step |
| `timeout` | `1000` | Milliseconds before a call counts as hanging. Interrupts `while (true)` as well |
| `budget` | `2000` | Milliseconds for each of the two steps |
| `seed` | derived | Comes from the source code, so CI does not fail on Tuesday for a bug from last month |

`DISPROVE_REPORT=1` prints a line of evidence per check, for a pull request. `DISPROVE_SEED=random` explores new inputs on
every run, for a nightly job.

Failures are `DisproveError`s with a `verdict` (`disproved`, `weak`, `flaky`, `starved`, `copied` or `untestable`), a
`counterexample` and the `evidence` so far.

## How it works

Mutation testing usually means a separate tool that rewrites your files, restarts your tests and takes a coffee break.
`disprove` never touches your files, or even your functions.

V8 can tell which variables a function closes over. That is enough to evaluate its source a second time in an equivalent
environment, giving a twin that behaves the same but was compiled with every bug already inside, each behind a switch:

```js
if (left <= 0) break;                                   // yours
if (__disprove__(7) ? left < 0 : left <= 0) break;      // its twin
```

Trying a bug is flipping a switch and replaying the recorded inputs until a law complains. The twin gets its own copy of
module-level data, so an injected bug cannot poison a real cache. We tried it on
the 865 functions exported by lodash-es, date-fns, Ramda, semver and change-case that take plain data. Our handful of
inputs reached mutable logic in 794 of them, and all 794 twins behaved like the originals, on Node.js 22, 24 and 26.

### Compared with

- **fast-check** does all the generating and shrinking here, and does it superbly. Use it directly for race conditions,
  for UI, or whenever there is no function to point at. `disprove` adds the second step.
- **Stryker** mutates a whole project against your whole test suite, with more kinds of mutants. Use it for the big
  picture. `disprove` answers for one function, right now, inside the test. With the same laws on
  [`allocateDiscountFixed`](examples/discount.ts), `vitest run` took 0.7 s including 36 injected bugs, `stryker run` 2.7 s
  for 26 mutants.

### Limits

- Passing is strong evidence, not proof. For the 1% of code where that is not enough, there is
  [Lean](https://lean-lang.org).
- No tool can tell that you wrote down the wrong requirement. Read the laws. They are short so that you can.
- Bugs are injected into `fn` and the functions it calls in the same file. Name others in `targets`.
- Private methods and closures work. Individual class methods do not: pass the class. State shared with code outside the
  twin may make it behave differently; `disprove` notices, and says it could not audit.
- Bun has no V8 inspector. The first step works there, the second is skipped with a warning.
- Jest needs to transform ES modules in `node_modules`, as for fast-check 5:
  `transformIgnorePatterns: ["/node_modules/(?!(disprove|fast-check|pure-rand)/)"]`.

## Thanks

To Nicolas Dubien for [fast-check](https://github.com/dubzzz/fast-check), without which this would not exist, and to
everyone who worked on QuickCheck, Hypothesis and mutation testing before it.

[MIT](LICENSE)
