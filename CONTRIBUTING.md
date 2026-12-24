# Contributing

```sh
npm install
npm run check   # types, build, tests
```

- `src/search.ts` looks for a counterexample, `src/audit.ts` injects bugs when there is none.
- `src/mutate.ts` decides which bugs exist. A new one should be a mistake people or models really make, and should not
  often produce equivalent code: every false alarm costs somebody a minute.
- `src/twin.ts` copies functions. If it chokes on some syntax, add the syntax to `test/fixtures/syntax.ts`.
- Outputs quoted in the READMEs are checked by `test/readme.test.ts`.

The most useful bug report is a function and a law for which the verdict is wrong. AI-assisted contributions are welcome
if you have run them and can explain them.
