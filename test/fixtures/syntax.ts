// Syntax that is easy to break when code is rewritten in place. Every export is called with one integer.
type Box<T> = { value: T };
export const oneLine = (n: number) => n + 1;
export const objectBody = (n: number) => ({ n, twice: n * 2 });
export const sequence = (n: number) => (n++, n > 3 ? "big" : "small");
export const curried = (n: number) => (m: number) => (k: number) => n * m - k;
export const callCurried = (n: number) => curried(n)(2)(1);
export function strict(n: number) { "use strict"; return n - 1; }
export function strictLines(n: number) {
  "use strict";
  return n > 0 && n < 5;
}
// prettier-ignore
export function noSemicolons(n: number) {
  let x = n
  x += 1
  const y = [x, 2]
  x -= y.length
  if (x > 2) x = 2
  else x++
  y.push(x)
  return y
}
export function loops(n: number) {
  let out = "";
  for (let i = 0; ; i++) { if (i >= 3) break; out += i; }
  for (let i = n; i > n - 2; i--) out += `${i},`;
  let k = 0;
  while (k < 2) k += 1;
  do k--; while (k > 0);
  for (const c of "ab") out += c;
  outer: for (const a of [1, 2]) for (const b of [1, 2]) { if (b > a) continue outer; out += a * b; }
  return out + k;
}
export function chains(n: number) {
  const o: { a?: { list: number[]; get(): number } } = n % 2 ? { a: { list: [3, 1, 2], get() { return this.list.length; } } } : {};
  return [o.a?.list.filter((x) => x > 1).slice(0, 1).length, o.a?.get(), o.a?.list.toSorted()[0] ?? -1, !o.a];
}
export function switches(n: number) {
  switch (n % 3) { case 0: return "zero"; case 1: { const s = "one"; return s.toUpperCase(); } default: return -n; }
}
export function throwsAndCatches(n: number) {
  try { if (n > 2) throw new RangeError("too big: " + n); return n; } catch (e) { return (e as Error).message; } finally { n = 0; }
}
export function defaults(n: number, { a = n * 2, b: [c = 1] = [] } = {} as { a?: number; b?: number[] }) { return a + c; }
export function* numbers(n: number): Generator<number> { for (let i = 0; i < n % 4; i++) yield i * 2; }
export const spread = (n: number) => [...numbers(n), ...new Set([n, n])];
export class Counter {
  static made = 0;
  static { Counter.made += 1; }
  #n: number;
  step = 1 + 1;
  bump = () => { this.#n += this.step; return this; };
  constructor(n: number) { this.#n = n; }
  get value(): number { return this.#n; }
  set value(v: number) { this.#n = v - 1; }
  static of(n: number): Counter { return new this(n); }
}
export class Loud extends Counter {
  constructor(n: number) { super(n + 1); this.value = this.value + 1; }
  override get value(): number { return super.value * 10; }
  override set value(v: number) { super.value = v; }
}
export const classes = (n: number) => [Counter.of(n).bump().value, new Loud(n).bump().value, Counter.made];
export const generic = <T,>(value: T): Box<T> => ({ value });
export const bigints = (n: number) => String(2n ** BigInt(Math.abs(n) % 8) - 1n);
export const regexps = (n: number) => `a/${n}/b`.replace(/\/(\d+)\//g, (_, d: string) => `<${Number(d) + 1}>`);
export function closures(n: number) {
  const fns: (() => number)[] = [];
  for (let i = 0; i < 3; i++) fns.push(() => i * n);
  return fns.map((f) => f());
}
export function hoisted(n: number) { return later(n); function later(m: number) { return m ? m : -1; } }
export const logical = (n: number) => [n || 7, n && 7, (n > 2 ? null : n) ?? 9, !(n > 1) || n === 4];
