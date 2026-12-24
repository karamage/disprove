import { tokenizer } from "acorn";

const GRAM = 4;
const MIN_TOKENS = 30;

/** The shape of a function: its token stream with every name blanked out, cut into overlapping grams. */
function shape(fn: (...args: any[]) => unknown): Map<string, number> | undefined {
  const tokens: string[] = [];
  try {
    const source = Function.prototype.toString.call(fn);
    for (const { type, start, end } of tokenizer(source, { ecmaVersion: "latest" })) {
      tokens.push(type.label === "name" ? "·" : source.slice(start, end));
    }
  } catch {
    return undefined;
  }
  if (tokens.length < MIN_TOKENS) return undefined;
  const grams = new Map<string, number>();
  for (let i = 0; i + GRAM <= tokens.length; i++) {
    const gram = tokens.slice(i, i + GRAM).join(" ");
    grams.set(gram, (grams.get(gram) ?? 0) + 1);
  }
  return grams;
}

/** From 0 to 1, ignoring names and formatting. Functions too short to tell apart score 0. */
export function similarity(a: (...args: any[]) => unknown, b: (...args: any[]) => unknown): number {
  const left = shape(a);
  const right = shape(b);
  if (!left || !right) return 0;
  let shared = 0;
  let total = 0;
  for (const gram of new Set([...left.keys(), ...right.keys()])) {
    shared += Math.min(left.get(gram) ?? 0, right.get(gram) ?? 0);
    total += Math.max(left.get(gram) ?? 0, right.get(gram) ?? 0);
  }
  return shared / total;
}
