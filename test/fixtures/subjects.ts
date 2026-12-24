export const double = (n: number): number => n * 2;
export const crashes = (n: number): number => {
  if (n > 100) throw new RangeError(`too big: ${n}`);
  return n;
};
export const spins = (n: number): number => {
  while (n > 10);
  return n;
};
export const neverSettles = async (n: number): Promise<number> => {
  if (n > 10) await new Promise(() => {});
  return n + 1;
};
export const sortsInPlace = (xs: number[]): number[] => xs.sort((a, b) => a - b);
export const roll = (n: number): number => (Math.random() < 0.05 ? n + 1 : n);
let calls = 0;
export const counts = (n: number): number => (calls++ % 50 === 49 ? n + 1 : n);
export const twice = async (n: number): Promise<number> => {
  await null;
  return n * 2;
};
export const parse = (text: string): number[] => text.split(",").filter((s) => s !== "").map(Number);
export const format = (xs: number[]): string => xs.join(",");
export function sumTo(n: number): number {
  let total = 0;
  for (let i = 1; i <= n; i++) total += i;
  return total;
}
export function sumToCopy(limit: number): number {
  let acc = 0;
  for (let k = 1; k <= limit; k++) acc += k;
  return acc;
}
export function rare(n: number): number {
  if (n === 123_456_789) return -1;
  return n + 1;
}
let table = new Map<number, number>();
export function reset(): void {
  table = new Map();
}
export function remember(n: number): number {
  reset();
  table.set(n, n + 1);
  return table.get(n) ?? -1;
}
export const cache = new Map<number, number>();
export function cachedSquare(n: number): number {
  const known = cache.get(n);
  if (known !== undefined) return known;
  const square = n * n;
  cache.set(n, square);
  return square;
}
