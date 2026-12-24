type Interval = [start: number, end: number];

/** Total length covered by intervals that may overlap. Fast, and wrong. */
export function totalCovered(intervals: Interval[]): number {
  if (intervals.length === 0) return 0;
  const sorted = intervals.toSorted((a, b) => a[0] - b[0]);
  let total = 0;
  let [start, end] = sorted[0]!;
  for (const [nextStart, nextEnd] of sorted.slice(1)) {
    if (nextStart <= end) {
      end = nextEnd;
    } else {
      total += end - start;
      [start, end] = [nextStart, nextEnd];
    }
  }
  return total + end - start;
}

/** An interval inside the previous one no longer shortens it. */
export function totalCoveredFixed(intervals: Interval[]): number {
  if (intervals.length === 0) return 0;
  const sorted = intervals.toSorted((a, b) => a[0] - b[0]);
  let total = 0;
  let [start, end] = sorted[0]!;
  for (const [nextStart, nextEnd] of sorted.slice(1)) {
    if (nextStart <= end) {
      end = Math.max(end, nextEnd);
    } else {
      total += end - start;
      [start, end] = [nextStart, nextEnd];
    }
  }
  return total + end - start;
}
