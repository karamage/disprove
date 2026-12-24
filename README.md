<div align="center">

# disprove

**Property-based testing for code you didn't write.**

*TypeScript & JavaScript property-based testing with built-in, in-memory mutation testing — built for verifying AI-generated code in Vitest, Jest, and `node:test`.*

[![CI](https://github.com/karamage/disprove/actions/workflows/ci.yml/badge.svg)](https://github.com/karamage/disprove/actions/workflows/ci.yml)
[![Node.js](https://img.shields.io/badge/node-%3E%3D22.12-339933?logo=node.js&logoColor=white)](package.json)
[![fast-check](https://img.shields.io/badge/fast--check-4.11%2B%20%7C%205-141413)](https://fast-check.dev)
[![Dependencies](https://img.shields.io/badge/dependencies-1%20(acorn)-52504A)](package.json)
[![License: MIT](https://img.shields.io/badge/license-MIT-C23020)](LICENSE)

[**Website & Interactive Demo**](https://karamage.github.io/disprove/) · [**日本語 README**](README.ja.md) · [**Agent Skill**](skills/disprove/SKILL.md) · [**Examples**](examples)

<img src="assets/demo.svg" alt="Terminal: a law about medians passes 1000 inputs, and disprove reports that it also accepts a version of the function that returns undefined." width="860">

</div>

---

Your agent wrote the function. It also wrote the tests, and they are green. What does that tell you?

`disprove` tries to prove the code wrong, twice — in one function call, inside your existing test runner:

1. **Attack the code (Property-based testing).** [fast-check](https://fast-check.dev) generates 1,000 inputs and shrinks whatever breaks your law down to the smallest counterexample.
2. **Attack the test (In-memory mutation testing).** If nothing broke, `disprove` compiles a single in-memory V8 twin with bugs behind switches and replays the same inputs. If your laws stay green with bugs injected, you get a failure listing the exact mutations they missed.

You review three lines of law instead of three hundred lines of implementation — and know those three lines actually catch bugs.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/architecture-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="assets/architecture-light.svg">
    <img src="assets/architecture-light.svg" alt="Two-phase falsification pipeline: Phase 1 runs 1,000 fast-check inputs to find counterexamples; Phase 2 compiles an in-memory V8 twin with mutant switches and replays inputs to audit the laws." width="860">
  </picture>
</p>

## Why disprove?

- **Zero setup.** No config file, no plugin, no build step, no rewritten source files. One `await disprove(...)` inside Vitest, `node:test`, or Jest, with only one runtime dependency (`acorn`).
- **Sub-second mutation auditing.** Both phases together typically finish in **0.1 to 0.5 seconds per function** — fast enough to run on every save and every PR.
- **Built for AI coding agents.** Failures are short, deterministic from source code, name the exact line and surviving mutation, and tell Claude Code, Cursor, or Codex what to fix next.
- **Catches weak tests and reward hacking.** Weakening a property to get to green fails Phase 2. Copying the implementation into `matches` is detected and rejected (`verdict: "copied"`).
- **Nothing new to learn.** Generators are plain `fast-check` arbitraries, which developers and LLMs already know.

## Contents

- [Install & Agent Skill](#install--agent-skill)
- [Phase 1: Attack the code (Property-based testing)](#phase-1-attack-the-code-property-based-testing)
- [Phase 2: Attack the test (In-memory mutation testing)](#phase-2-attack-the-test-in-memory-mutation-testing)
- [Differential testing: verify fast code against an obvious spec](#differential-testing-verify-fast-code-against-an-obvious-spec)
- [Stateful model testing for classes and state machines](#stateful-model-testing-for-classes-and-state-machines)
- [Audit existing Vitest, Jest, and node:test suites](#audit-existing-vitest-jest-and-nodetest-suites)
- [Use with Claude Code, Cursor, and Codex](#use-with-claude-code-cursor-and-codex)
- [Comparison: disprove vs fast-check vs Stryker](#comparison-disprove-vs-fast-check-vs-stryker)
- [API & Options](#api--options)
- [How the V8 twin engine works](#how-the-v8-twin-engine-works)
- [FAQ & Limits](#faq--limits)

## Install & Agent Skill

```sh
npm install --save-dev fast-check https://github.com/karamage/disprove/releases/download/v0.1.0/disprove-0.1.0.tgz
```

Works with **Vitest**, **`node:test`**, and **Jest** on **Node.js 22.12+**, with **fast-check 4.11+ or 5**.

To teach your coding agent (Claude Code, Codex, Cursor, and other Agent Skills compatible tools) when and how to write properties and respond to `DisproveError` verdicts, install the bundled [skill](skills/disprove/SKILL.md):

```sh
npx skills add karamage/disprove
```

## Phase 1: Attack the code (Property-based testing)

Here is a cart discount allocator. Its two hand-written unit tests pass:

```ts
export function allocateDiscount(prices: number[], discount: number): number[] {
  const total = prices.reduce((sum, p) => sum + p, 0);
  return prices.map((price) => Math.max(0, price - Math.floor((price * discount) / total)));
}
```

State the invariant that must hold for every cart, and pass it to `disprove`:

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

Two items at ¥1 with ¥1 off, and rounding eats the entire discount. Paste the printed `cases` line into options so that regression input is always tried first.

## Phase 2: Attack the test (In-memory mutation testing)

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

`median` is correct, and 1,000 generated inputs agree. With plain property-based testing, that is a green checkmark. With `disprove`:

```text
DisproveError: median passed 1000 inputs, but so did broken versions of it: 15 of 18 injected bugs were caught (83%, but even returning undefined goes unnoticed).

Everything still passed with the code changed like this:
  examples/median.ts:3  sorted.length / 2  →  sorted.length * 2
  examples/median.ts:4  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - ...  →  return undefined
  examples/median.ts:4  sorted.length % 2 === 1  →  true

Tighten the checks so that these would fail, or widen the inputs to reach the code.
```

In JavaScript, `x < undefined` is always `false`, so a `median` that returns `undefined` satisfies the textbook property. This is how a plausible-looking test written by a hurried agent — or a hurried human — ends up verifying nothing. It is also why weakening a law to force green CI stops working.

## Differential testing: verify fast code against an obvious spec

Write the slow, brute-force reference yourself, let the agent write the fast algorithm, and require them to agree on every generated input:

```ts
function countEveryUnit(intervals: [number, number][]) {
  const covered = new Set<number>();
  for (const [start, end] of intervals) for (let t = start; t < end; t++) covered.add(t);
  return covered.size;
}

await disprove(totalCovered, { given: [fc.array(interval)], matches: countEveryUnit });
```

No matter how intricate `totalCovered` becomes, you review six lines of specification. If `matches` turns out to be the implementation with variables renamed, `disprove` catches the structural similarity and rejects it with `verdict: "copied"` — two copies of the same code share the same bugs.

## Stateful model testing for classes and state machines

`disproveModel` finds the shortest sequence of method calls after which a stateful class and a plain reference model (`Map`, array, or number) disagree — and then audits the model check with mutation testing too.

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

See the complete runnable example in [examples/inventory.test.ts](examples/inventory.test.ts), alongside [discount](examples/discount.test.ts), [median](examples/median.test.ts), and [interval coverage](examples/coverage.test.ts).

## Audit existing Vitest, Jest, and node:test suites

Already have example-based unit tests? `audit` puts ordinary assertions through Phase 2 so you can see which mutations slip past your current test suite:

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

Line 5 is the exact line holding the rounding bug. Notice the 81% score: unit tests can look thorough and still miss a real bug already sitting in the code. Injected bugs measure the tests; generated inputs search the code. That is why `disprove` runs both.

## Use with Claude Code, Cursor, and Codex

`disprove` is designed as a verification loop for coding agents. Every `DisproveError` carries a structured `verdict`, a minimal `counterexample`, and `evidence` so an agent knows whether to fix the implementation, tighten the laws, or fix its generators:

| Verdict | Meaning | Next action |
| --- | --- | --- |
| `disproved` | The function or class broke a law | Fix the implementation and keep the printed `cases` input |
| `weak` | Injected bugs survived or essential mutations went unnoticed | Tighten `holds` / `matches`, or widen `given` to reach dead branches |
| `flaky` | The same input produced different results | Pass clock, randomness, or shared state explicitly as parameters |
| `starved` | Nearly all generated inputs were rejected by `when` / `fc.pre` | Build valid inputs directly with `.map()` / `.chain()` |
| `copied` | `matches` mirrors the implementation under test | Write a genuinely independent brute-force reference |
| `untestable` | No mutable logic was reached in `targets` | Pass the underlying functions or classes via `targets` |

Enable PR-ready one-line summaries in CI or local runs with `DISPROVE_REPORT=1`, and explore fresh inputs in nightly jobs with `DISPROVE_SEED=random`.

## Comparison: disprove vs fast-check vs Stryker

| Capability | `disprove` | `fast-check` | `Stryker` | Hand-written unit tests |
| --- | --- | --- | --- | --- |
| Finds edge-case bugs via generated inputs | Yes (via `fast-check`) | Yes | No | No |
| Audits test strength with mutation testing | Yes (automatic Phase 2) | No | Yes | No |
| Catches vacuous / weakened laws (`return undefined`) | Yes (essential mutants) | No | Partial (score only) | No |
| Rewrites project files / separate config | **No** (in-memory V8 twin) | No | Yes (`stryker.config`) | No |
| Typical runtime on [`allocateDiscountFixed`](examples/discount.ts) | **0.7 s** (`vitest run`, 36 bugs) | < 0.2 s (no audit) | 2.7 s (`stryker run`, 26 mutants) | < 0.1 s |
| Detects copied reference implementations | Yes (`verdict: "copied"`) | No | No | No |
| Best suited for | Pure logic, state machines, AI-generated code | Async races, UI, custom generators | Full-repo mutation reports | Specific regression examples |

- **Use [fast-check](https://fast-check.dev) directly** for race conditions, UI workflows, or when there is no target function to inspect. `disprove` is built on top of `fast-check` and adds the in-memory mutation audit.
- **Use [Stryker](https://stryker-mutator.io)** for whole-repository mutation campaigns with a broader set of mutators. `disprove` answers for one function right now, inside your existing test run.

## API & Options

Exports: `disprove`, `disproveModel`, `audit`, `DisproveError`, and `summarize`.

### `disprove(fn, options)`

| Option | Description |
| --- | --- |
| `given` | One `fast-check` arbitrary per parameter, or one arbitrary producing the whole argument tuple |
| `holds` | Named laws: `(result, ...args) => boolean`. Throwing fails too, so `expect` works. May be `async` |
| `matches` | Reference implementation that must agree (deep equality, `NaN === NaN`, `0 === -0`; override with `equal`) |
| `equal` | Custom comparator for `matches`: `(actual, expected) => boolean` |
| `throws` | `(error, ...args) => boolean` defining which thrown errors are part of the contract |
| `when` | Skips inputs that fail a precondition (prefer constructing valid inputs with `.map()` / `.chain()`) |
| `mutates` | Set `true` if `fn` is intended to mutate its arguments; otherwise mutating inputs fails the check |
| `allowCopy` | Set `true` if `matches` is deliberately near-identical to `fn` |

### Shared options (`disprove` & `disproveModel`)

| Option | Default | Description |
| --- | --- | --- |
| `cases` | — | Regression inputs to try before generated ones (e.g., past counterexamples or production logs) |
| `runs` | `1000` | Number of inputs to generate |
| `minScore` | `0.8` | Minimum fraction of injected bugs that must be caught (`0` to `1`) |
| `targets` | `fn` | Functions or classes to inject bugs into when `fn` is a wrapper |
| `audit` | `true` | Set `false` to skip Phase 2 |
| `timeout` | `1000` | Milliseconds before a call counts as hanging (also interrupts `while (true)` loops) |
| `budget` | `2000` | Time budget in milliseconds for each phase |
| `seed` | derived | Deterministic hash of source code so CI stays reproducible; override with `DISPROVE_SEED=random` |
| `maxSteps` | `30` | *(Only `disproveModel`)* Maximum length of generated action sequences |

## How the V8 twin engine works

Traditional mutation testing rewrites files on disk, restarts your test runner, and takes a coffee break. `disprove` never touches your files or mutates your original functions.

V8's inspector exposes which variables a function closes over. `disprove` parses the function with `acorn`, rewrites every candidate mutation site behind a runtime switch, and evaluates the instrumented source once in an equivalent closure environment — creating a **twin**:

```js
if (left <= 0) break;                                   // yours
if (__disprove__(7) ? left < 0 : left <= 0) break;      // its twin
```

Testing a mutant is flipping one integer switch and replaying the recorded inputs until a law complains. The twin gets its own deep copy of module-level data, so injected bugs cannot poison real caches.

**Verified on real-world libraries:** we tested the V8 twin engine on **865 plain-data functions** exported by `lodash-es`, `date-fns`, `Ramda`, `semver`, and `change-case`. Inputs reached mutable logic in **794 functions**, and **all 794 twins behaved identically to the originals** across **Node.js 22, 24, and 26**.

## FAQ & Limits

### Is passing `disprove` a mathematical proof?
No. Passing is strong empirical evidence across 1,000 inputs plus mutation auditing, not formal proof. For the 1% of code where formal proof is required, use [Lean](https://lean-lang.org).

### Can it catch a wrong requirement?
No tool can tell you that you specified the wrong business rule. Read the laws — they are kept short so a human can actually review them.

### What code gets mutated?
`fn` and functions it calls in the same file. Pass functions or classes from other modules via `targets`. Private methods and closures work; for class methods, pass the class itself. If external shared state causes the twin to diverge, `disprove` detects it and reports that it could not audit.

### Does it work with Bun or Jest?
- **Bun** has no V8 inspector. Phase 1 (property-based testing) runs normally; Phase 2 is skipped with a warning.
- **Jest** needs ESM transform configuration for `node_modules` (same as `fast-check` 5):
  ```js
  transformIgnorePatterns: ["/node_modules/(?!(disprove|fast-check|pure-rand)/)"]
  ```

### Why doesn't CI fail randomly on different days?
By default, `seed` is derived from the source code of your function and laws. Same code, same inputs, same verdict. Use `DISPROVE_SEED=random` in nightly workflows to explore new input space continuously.

## Thanks

To Nicolas Dubien for [fast-check](https://github.com/dubzzz/fast-check), without which this would not exist, and to everyone who built QuickCheck, Hypothesis, and mutation testing before it.

## License

[MIT](LICENSE)
