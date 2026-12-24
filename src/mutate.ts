import { parse } from "acorn";

/** One injected bug. `id` is what the instrumented code asks the runtime about. */
export interface Mutant {
  id: number;
  /** Offsets into the script it came from. */
  start: number;
  end: number;
  before: string;
  after: string;
  /** Probe id of the function the mutant lives in. */
  owner: number;
  /** True for mutants that exist in any function (such as dropping the return value) and so prove little. */
  trivial: boolean;
  /** True when it wipes out whatever a target returns. No law worth its name lets that pass. */
  essential: boolean;
}

export interface Instrumented {
  code: string;
  mutants: Mutant[];
  /** First id not in use, so that several functions can share one runtime. */
  nextId: number;
}

export interface Node {
  type: string;
  start: number;
  end: number;
  [key: string]: any;
}

interface Alternative {
  text: string;
  after?: string;
  trivial?: boolean;
  essential?: boolean;
}

export const RUNTIME = "__disprove__";

const COMPARE: Record<string, string> = {
  "<": "<=", "<=": "<", ">": ">=", ">=": ">", "===": "!==", "!==": "===", "==": "!=", "!=": "==",
};
const ARITHMETIC: Record<string, string> = { "+": "-", "-": "+", "*": "/", "/": "*", "%": "*" };
const ASSIGN: Record<string, string> = { "+=": "-=", "-=": "+=", "*=": "/=", "/=": "*=" };
const MATH: Record<string, string> = { max: "min", min: "max", floor: "ceil", ceil: "floor", round: "floor", trunc: "ceil" };
const SWAP: Record<string, string> = {
  some: "every", every: "some", startsWith: "endsWith", endsWith: "startsWith", indexOf: "lastIndexOf",
  lastIndexOf: "indexOf", push: "unshift", unshift: "push", shift: "pop", pop: "shift",
  toLowerCase: "toUpperCase", toUpperCase: "toLowerCase",
};
/** Methods returning something shaped like their receiver: forgetting the call is a plausible bug. */
const DROP = new Set([
  "filter", "sort", "toSorted", "reverse", "toReversed", "slice", "flat", "concat",
  "trim", "trimStart", "trimEnd", "normalize", "padStart", "padEnd", "replace", "replaceAll",
]);

export function parseScript(source: string): Node {
  const options = { ecmaVersion: "latest", allowReturnOutsideFunction: true, allowHashBang: true } as const;
  try {
    // Sloppy scripts first: whatever needs module syntax fails here, and whatever does not may rely on not being strict.
    return parse(source, { ...options, sourceType: "script", allowAwaitOutsideFunction: false }) as unknown as Node;
  } catch {
    return parse(source, { ...options, sourceType: "module" }) as unknown as Node;
  }
}

export const isFunction = (n: Node): boolean =>
  n.type === "FunctionDeclaration" || n.type === "FunctionExpression" || n.type === "ArrowFunctionExpression";
export const isClass = (n: Node): boolean => n.type === "ClassDeclaration" || n.type === "ClassExpression";

function* children(node: Node): Generator<[string, Node]> {
  for (const key in node) {
    const value = node[key];
    if (Array.isArray(value)) {
      for (const item of value) if (item && typeof item.type === "string") yield [key, item];
    } else if (value && typeof value.type === "string") yield [key, value];
  }
}

/** How many return statements a function body has, not counting those of functions inside it. */
const resultsOf = (node: Node): number =>
  isFunction(node) || isClass(node)
    ? 0
    : [...children(node)].reduce((n, [, child]) => n + resultsOf(child), node.type === "ReturnStatement" ? 1 : 0);

/** Every identifier in some code, whatever it means there. */
export const namesIn = (node: Node): string[] =>
  node.type === "Identifier" ? [node.name] : [...children(node)].flatMap(([, child]) => namesIn(child));

/** Finds a function by position, and how to turn its source text into an expression that evaluates to it. */
export function sourceAt(root: Node, offset: number, wantClass: boolean): { node: Node; wrap: (code: string) => string } | undefined {
  let found: { node: Node; parent: Node | undefined } | undefined;
  const visit = (node: Node, parent: Node | undefined): void => {
    if (offset < node.start || offset >= node.end) return;
    if (wantClass ? isClass(node) : isFunction(node)) found = { node, parent };
    for (const [, child] of children(node)) visit(child, node);
  };
  visit(root, undefined);
  if (!found) return undefined;
  const { node, parent } = found;
  // Class members need their class: `super` and private names do not exist without it.
  if (parent?.type === "MethodDefinition") return undefined;
  if (parent?.type === "Property" && (parent.method || parent.kind !== "init")) {
    if (parent.kind !== "init") return undefined;
    const prefix = `${node.async ? "async " : ""}${node.generator ? "*" : ""}`;
    return { node, wrap: (code) => `({ ${prefix}method${code} }).method` };
  }
  return { node, wrap: (code) => `(${code})` };
}

/**
 * Rewrites a function (or class) so that every mutant is present at once, each behind a switch: `a < b` becomes
 * `(__disprove__(7) ? a <= b : a < b)`. Trying a mutant is then a variable write rather than a recompilation, and the
 * same call records which code was reached.
 */
export function instrument(source: string, target: Node, firstId: number, isSubject: boolean): Instrumented {
  const onlyResult = isSubject && isFunction(target) && resultsOf(target.body) <= 1;
  const mutants: Mutant[] = [];
  const sites = new Map<Node, { alts: Alternative[]; owner: number }>();
  const statements: Node[] = [];
  const wraps: Wrap[] = [];
  const resultIgnored = new Set<Node>();
  let nextId = firstId;

  const text = (n: Node): string => source.slice(n.start, n.end);
  const wrap = (n: { start: number; end: number }, open: string, close: string): void =>
    void wraps.push({ start: n.start, end: n.end, open, close });
  /** Inserts code outside of any wrap that starts at the same position. */
  const insert = (at: number, code: string): void => wrap({ start: at, end: Infinity }, code, "");
  const add = (node: Node, owner: number, ...alts: Alternative[]): void => {
    const site = sites.get(node) ?? { alts: [], owner };
    site.alts.push(...alts);
    sites.set(node, site);
  };
  const splice = (node: Node, start: number, end: number, by: string): string =>
    source.slice(node.start, start) + by + source.slice(end, node.end);
  const swapOperator = (node: Node, operator: string): string => {
    const at = source.indexOf(node.operator, node.left.end);
    return splice(node, at, at + node.operator.length, operator);
  };
  const noResult = (owner: number): Alternative => ({
    text: "undefined", after: "return undefined", trivial: true, essential: onlyResult && owner === firstId,
  });
  const isText = (n: Node): boolean =>
    n.type === "TemplateLiteral" || (n.type === "Literal" && typeof n.value === "string") ||
    (n.type === "BinaryExpression" && n.operator === "+" && (isText(n.left) || isText(n.right)));

  function collect(node: Node, owner: number, inChain: boolean): void {
    switch (node.type) {
      case "BinaryExpression": {
        const swapped = COMPARE[node.operator] ?? (isText(node) ? undefined : ARITHMETIC[node.operator]);
        if (swapped) add(node, owner, { text: swapOperator(node, swapped) });
        break;
      }
      case "LogicalExpression":
        if (node.operator === "??") add(node, owner, { text: text(node.left) });
        else add(node, owner, { text: swapOperator(node, node.operator === "&&" ? "||" : "&&") });
        break;
      case "UnaryExpression":
        if (node.operator === "!" || node.operator === "-") add(node, owner, { text: text(node.argument) });
        break;
      case "Literal":
        if (typeof node.value === "number") add(node, owner, { text: String(node.value + 1) });
        else if (typeof node.value === "bigint") add(node, owner, { text: `${node.value + 1n}n` });
        else if (typeof node.value === "boolean") add(node, owner, { text: String(!node.value) });
        break;
      case "ArrayExpression":
        if (node.elements.length > 0) add(node, owner, { text: "[]" });
        break;
      case "IfStatement":
      case "ConditionalExpression":
        add(node.test, owner, { text: "true" }, { text: "false" });
        break;
      case "ReturnStatement":
        if (node.argument) {
          add(node.argument, owner, noResult(owner));
        }
        break;
      case "AssignmentExpression":
        if (ASSIGN[node.operator] && !isText(node.right)) {
          add(node, owner, { text: swapOperator(node, ASSIGN[node.operator]!) });
        }
        break;
      case "ExpressionStatement": {
        const { expression } = node;
        const removable = ["AssignmentExpression", "UpdateExpression", "CallExpression"].includes(expression.type);
        if (removable && expression.callee?.type !== "Super") {
          add(expression, owner, { text: "undefined", after: "(removed)" });
        }
        break;
      }
      case "CallExpression": {
        const { callee } = node;
        if (callee.property?.name === "forEach" && node.arguments[0]) resultIgnored.add(node.arguments[0]);
        if (inChain || callee.type !== "MemberExpression" || callee.computed || callee.object.type === "Super") break;
        const name: string = callee.property.name;
        const math = callee.object.type === "Identifier" && callee.object.name === "Math";
        const swapped = math ? MATH[name] : Object.hasOwn(SWAP, name) ? SWAP[name] : undefined;
        if (swapped) add(node, owner, { text: splice(node, callee.property.start, callee.property.end, swapped) });
        else if (!math && DROP.has(name)) add(node, owner, { text: text(callee.object) });
        break;
      }
    }
  }

  function visit(node: Node, owner: number | undefined, inChain: boolean): void {
    if (isFunction(node)) {
      owner = nextId++;
      if (node.body.type === "BlockStatement") {
        const directive = node.body.body.findLast((s: Node) => s.directive !== undefined);
        insert(directive?.end ?? node.body.start + 1, `;${RUNTIME}(${owner});`);
      } else {
        wrap(node.body, `(${RUNTIME}(${owner}),`, ")");
        if (!resultIgnored.has(node)) add(node.body, owner, noResult(owner));
      }
    } else if (owner !== undefined) {
      collect(node, owner, inChain);
      if (node.type === "ExpressionStatement" && node.directive === undefined) statements.push(node);
      if (["WhileStatement", "DoWhileStatement", "ForStatement"].includes(node.type)) {
        // Mutants love to create infinite loops. Counting iterations stops them long before the watchdog would.
        if (node.test) wrap(node.test, `${RUNTIME}.loop()&&(`, ")");
        else insert(source.indexOf(";", node.init?.end ?? node.start) + 1, `${RUNTIME}.loop()`);
      }
    }
    for (const [key, child] of children(node)) {
      if ((key === "key" || key === "property") && !node.computed) continue;
      // Field initializers and static blocks run at construction or load time, not inside a function we can switch.
      const childOwner = node.type === "PropertyDefinition" || node.type === "StaticBlock" ? undefined : owner;
      // Parenthesizing part of `a?.b.c()` would break its short-circuit, so only whole chains can be replaced.
      const chained = node.type === "ChainExpression" || (inChain && (key === "object" || key === "callee"));
      visit(child, childOwner, chained);
    }
  }
  visit(target, undefined, false);

  const starts = new Set([...sites.keys()].map((n) => n.start));
  // A statement now starting with "(" could be read as a call on the previous line. A block cannot.
  for (const statement of statements) if (starts.has(statement.start)) wrap(statement, "{", "}");

  for (const [node, { alts, owner }] of sites) {
    let open = "(";
    for (const { text: code, after = code, trivial = false, essential = false } of alts) {
      const id = nextId++;
      const before = after === "return undefined" ? `return ${text(node)}` : text(node);
      mutants.push({ id, start: node.start, end: node.end, before, after, owner, trivial, essential });
      open += `${RUNTIME}(${id})?(${code}):`;
    }
    wrap(node, `${open}(`, "))");
  }
  return { code: applyWraps(source, wraps, target.start, target.end), mutants, nextId };
}

interface Wrap {
  start: number;
  end: number;
  open: string;
  close: string;
}

function applyWraps(source: string, wraps: Wrap[], from: number, to: number): string {
  // Outermost first; wraps of the very same range nest in the order they were added.
  const opens = wraps.map((w, order) => ({ ...w, order })).sort((a, b) => a.start - b.start || b.end - a.end || a.order - b.order);
  const closes = opens.filter((w) => w.close).sort((a, b) => a.end - b.end || b.start - a.start || b.order - a.order);
  let out = "";
  let at = from;
  let o = 0;
  let c = 0;
  while (o < opens.length || c < closes.length) {
    const openAt = opens[o]?.start ?? Infinity;
    const closeAt = closes[c]?.end ?? Infinity;
    const next = Math.min(openAt, closeAt);
    out += source.slice(at, next);
    at = next;
    out += closeAt <= openAt ? closes[c++]!.close : opens[o++]!.open;
  }
  return out + source.slice(at, to);
}
