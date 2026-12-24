import { readFileSync } from "node:fs";
import { relative } from "node:path";
import { fileURLToPath } from "node:url";

export interface Position {
  file: string;
  line: number;
  column: number;
}

interface Token {
  text: string;
  at: number;
}

const TOKEN =
  /\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/|(`(?:\\[\s\S]|[^`\\])*`|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|[\p{ID_Start}$_#][\p{ID_Continue}$]*|\d[\w.]*|[^\s])/gu;

function tokenize(source: string, from: number, to: number): Token[] {
  const tokens: Token[] = [];
  for (const m of source.slice(from, to).matchAll(TOKEN)) {
    if (m[1] === undefined) continue;
    const quoted = m[1].length > 1 && /^["']/.test(m[1]);
    tokens.push({ text: quoted ? JSON.stringify(m[1].slice(1, -1)) : m[1], at: from + m.index });
  }
  return tokens;
}

const MAX_CELLS = 60_000_000;

/**
 * Maps offsets of the code V8 is running back to the file on disk by aligning their tokens. Source maps would be the
 * obvious way, but each runner hides them somewhere else; the token streams differ only by erased types and import
 * plumbing, whatever did the transpiling.
 */
export function createLocator(url: string, running: string, from: number, to: number): (offset: number) => Position | undefined {
  let file: string;
  let original: string;
  try {
    file = url.startsWith("file:") ? fileURLToPath(url) : url;
    original = readFileSync(file.replace(/[?#].*$/, ""), "utf8");
  } catch {
    return () => undefined;
  }
  const position = (at: number): Position => {
    const before = original.slice(0, at);
    const line = before.split("\n").length;
    const short = relative(process.cwd(), file).replaceAll("\\", "/");
    return { file: short.startsWith("..") ? file : short, line, column: at - before.lastIndexOf("\n") };
  };
  // Node's type stripping replaces types with spaces, so offsets already agree.
  if (original.length === running.length) return position;

  const a = tokenize(running, from, to);
  const b = tokenize(original, 0, original.length);
  if (a.length * b.length > MAX_CELLS) return () => undefined;
  const matches = align(a, b);
  return (offset) => {
    let index = a.findLastIndex((t) => t.at <= offset);
    while (index >= 0 && !matches.has(index)) index--;
    return index < 0 ? undefined : position(b[matches.get(index)!]!.at);
  };
}

/** Longest common subsequence. Quadratic, but only ever run when there is something to report. */
function align(a: Token[], b: Token[]): Map<number, number> {
  const width = b.length + 1;
  const step = new Uint8Array((a.length + 1) * width);
  let below = new Uint32Array(width);
  for (let i = a.length - 1; i >= 0; i--) {
    const row = new Uint32Array(width);
    for (let j = b.length - 1; j >= 0; j--) {
      if (a[i]!.text === b[j]!.text) {
        row[j] = below[j + 1]! + 1;
        step[i * width + j] = 1;
      } else if (below[j]! > row[j + 1]!) {
        row[j] = below[j]!;
        step[i * width + j] = 2;
      } else {
        row[j] = row[j + 1]!;
        step[i * width + j] = 3;
      }
    }
    below = row;
  }
  const matches = new Map<number, number>();
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    const s = step[i * width + j];
    if (s === 1) matches.set(i++, j++);
    else if (s === 2) i++;
    else j++;
  }
  return matches;
}
