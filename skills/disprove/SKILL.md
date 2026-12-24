---
name: disprove
description: Verify TypeScript or JavaScript logic with properties instead of hand-picked examples, using the disprove library. Use when implementing, refactoring or optimizing pure logic (money, dates, permissions, parsers, state machines), when asked for tests that prove something, or when a DisproveError shows up in test output.
---

# Verifying code with disprove

`disprove(fn, { given, holds, matches })` generates inputs with fast-check, reports the smallest one that breaks a law,
and, when none does, injects bugs into `fn` to check that the laws would have noticed. Passing means both.

It runs inside the project's own test runner. Always `await` it. To install:

```sh
npm install --save-dev fast-check https://github.com/karamage/disprove/releases/download/v0.1.0/disprove-0.1.0.tgz
```

```ts
import * as fc from "fast-check";
import { disprove } from "disprove";
import { test } from "vitest";

test("allocateDiscount", async () => {
  await disprove(allocateDiscount, {
    given: [fc.array(fc.nat(100_000)), fc.nat(100_000)], // one generator per parameter
    holds: {
      "the total drops by exactly the discount": (after, prices, discount) =>
        sum(after) === Math.max(0, sum(prices) - discount),
    },
  });
});
```

## Workflow

1. Write the laws from the requirement, before reading the implementation. If you cannot say what must always be true,
   ask; do not derive laws from what the code happens to do.
2. Pick the strongest form that applies:
   - **Reference** (`matches`): a slow, obvious version. Brute force, a full scan, the definition spelled out. When
     refactoring, the old implementation. Never a rearranged copy of the code under test.
   - **Round trip**: `decode(encode(x))` equals `x`.
   - **Conservation**: totals, counts, the set of elements stay the same.
   - **Idempotence**: `f(f(x))` equals `f(x)`.
   - **Order does not matter**: shuffling the input changes nothing.
   - **Monotonicity and bounds**: more in, never less out; results stay within limits.
   - **Stateful code**: `disproveModel`, comparing a class with a plain Map, array or number.
3. Run the test. Read `DisproveError.verdict` (also evident from the message) and act:

| Verdict | Meaning | Do |
| --- | --- | --- |
| `disproved` | The code breaks a law | Fix the code. Paste the reported `cases` line into the options so the input is always tried. |
| `weak` | Broken versions of the code pass too | For each listed change, ask which requirement it violates, and add that law. "No input ever executed" means `given` is too narrow. |
| `flaky` | Same input, different result | Pass the clock, randomness or shared state in as an argument. |
| `starved` | Nearly all inputs were discarded | Build valid inputs with `.map()` / `.chain()` instead of `when`. |
| `copied` | `matches` is the implementation again | Rewrite the reference with a different algorithm. |
| `untestable` | No logic found to inject bugs into | List the real functions or classes in `targets`. |

4. Report the evidence. `DISPROVE_REPORT=1` prints a line per check: inputs tried, injected bugs caught.

## Do not

- Do not weaken or delete a law, narrow `given`, lower `minScore` or set `audit: false` to get to green. If a law is
  wrong, say so and explain why before changing it.
- Do not compute the expected value in a law with the same steps as the implementation.
- Do not chase 100%. A few injected changes are harmless (`<=` for `<` where both branches agree). When one survives,
  say why it does not matter.

## Generators

```ts
const range = fc.tuple(fc.nat(), fc.nat()).map(([start, length]) => [start, start + length]); // valid by construction
const amount = fc.oneof(fc.constant(0), fc.nat(100_000));                                     // make edge cases common
const cart = fc.array(amount).chain((prices) => fc.tuple(fc.constant(prices), fc.nat(sum(prices)))); // dependent
```

`given` also accepts a single generator that yields the whole argument list, for arguments that depend on each other.

## Stateful code

```ts
await disproveModel({
  real: () => new Inventory(),
  model: () => ({ stock: 0 }),
  actions: {
    restock: { given: [fc.nat(10)], real: (r, n) => r.restock(n), model: (m, n) => void (m.stock += n) },
    // If `model` returns something, `real` must return the same.
  },
  holds: { "stock agrees": (r, m) => r.stock === m.stock },
});
```

## Existing tests

`audit(() => { ...assertions... }, { targets: [fn] })` injects bugs into `fn` and reports the ones the assertions miss.
