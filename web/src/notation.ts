/**
 * Short and full notation of arcs, both ways:
 * - expand: arc chains, lists and inline declarations (`(p) -> [t "T"] -> q, r`) become plain
 *   declarations and one arc per line (`place p`, `transition t "T"`, `p -> t`, `t -> q`, …);
 * - collapse: arcs that follow on from each other become one chain (`a -> t` + `t -> b` =
 *   `a -> t -> b`); in Petri nets, places and transitions declared in the selection are written
 *   inline where the chain first uses them.
 * The result must describe the same arcs with no more errors, otherwise nothing changes.
 */
import { buildModel, parse } from "../../src/index.js";
import type { Edge, Endpoint, NodeDecl, Statement } from "../../src/syntax/ast.js";
import type { Edit } from "./edit.js";
import { occurrences } from "./rename.js";

type Loc = { start: { offset: number }; end: { offset: number } };
type List = { stmts: Statement[]; depth: number };

const start = (s: { loc: Loc }) => s.loc.start.offset;
const end = (s: { loc: Loc }) => s.loc.end.offset;
const lineStart = (text: string, pos: number) => text.lastIndexOf("\n", pos - 1) + 1;
const lineEnd = (text: string, pos: number) => {
  const i = text.indexOf("\n", pos);
  return i < 0 ? text.length : i;
};

/** Every statement list (the diagram's and each block's), with its nesting depth. */
function lists(stmts: Statement[], depth = 0, out: List[] = []): List[] {
  out.push({ stmts, depth });
  for (const s of stmts) {
    const body = (s as { body?: unknown }).body;
    if (Array.isArray(body) && body.length) lists(body as Statement[], depth + 1, out);
  }
  return out;
}

/** A string literal for `value` (the parser knows `\\`, `\"` and `\n`). */
const str = (value: string) => `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n")}"`;

const port = (e: Endpoint) => (e.side ? `.${e.side}${e.offset !== null ? `_${e.offset}` : ""}` : "");

/** What follows the node an arc ends at: condition, name, classes, attributes. */
function tail(text: string, e: Edge, withStyle = true): string {
  let out = "";
  if (e.label !== null) out += ` ${str(e.label)}`;
  if (e.id) out += ` #${e.id}`;
  if (withStyle) out += style(text, e);
  return out;
}
function style(text: string, e: Edge): string {
  let out = e.classes.map((c) => ` .${c}`).join("");
  if (e.attrs.length) out += ` { ${e.attrs.map((a) => text.slice(start(a), end(a)).replace(/\s*;\s*$/, "").trim()).join("; ")} }`;
  return out;
}

/** `//` comments in [from, to), outside strings. */
function comments(text: string, from: number, to: number): string[] {
  const out: string[] = [];
  for (let i = from; i < to; i++) {
    const c = text[i];
    if (c === '"') {
      i++;
      while (i < to && text[i] !== '"' && text[i] !== "\n") i += text[i] === "\\" ? 2 : 1;
    } else if (c === "/" && text[i + 1] === "/") {
      const e = Math.min(lineEnd(text, i), to);
      out.push(text.slice(i, e).trimEnd());
      i = e;
    }
  }
  return out;
}

/** True when [s, e) is alone on its lines (whitespace before, whitespace or a comment after). */
const ownLines = (text: string, s: number, e: number) =>
  /^[ \t]*$/.test(text.slice(lineStart(text, s), s)) && /^[ \t]*(\/\/.*)?$/.test(text.slice(e, lineEnd(text, e)));

/** [s, e) grown to its whole lines, with the line break. */
const wholeLines = (text: string, s: number, e: number): [number, number] => [lineStart(text, s), Math.min(text.length, lineEnd(text, e) + 1)];

/** Short-notation statements of a list, grouped by chain: [start, end) and the statements. */
function shortGroups(list: List): { s: number; e: number; items: Statement[] }[] {
  const items = list.stmts.filter((x) => (x.kind === "edge" && x.chain) || (x.kind === "node" && x.inline)) as (Edge | NodeDecl)[];
  items.sort((a, b) => start(a) - start(b));
  const groups: { s: number; e: number; items: Statement[] }[] = [];
  for (const x of items) {
    const g = groups[groups.length - 1];
    if (g && start(x) < g.e) {
      g.e = Math.max(g.e, end(x));
      g.items.push(x);
    } else groups.push({ s: start(x), e: end(x), items: [x] });
  }
  return groups;
}

/**
 * The arcs and errors a source describes, to check a rewrite against. Anonymous places, and
 * `named` places (the names an expand gave them, or a collapse takes away), all count as one.
 */
function summary(text: string, anonymous = new Set<string>()): { arcs: string[]; errors: number } | null {
  const { ast, diagnostics } = parse(text);
  if (!ast) return null;
  const { model, diagnostics: more } = buildModel(ast);
  const id = (x: string) => (x.startsWith("()") || anonymous.has(x) ? "()" : x);
  const arcs = model.edges.map((e) => `${id(e.from.id)}${e.op}${id(e.to.id)}:${e.label ?? ""}`).sort();
  return { arcs, errors: [...diagnostics, ...more].filter((d) => d.severity === "error").length };
}

export type NotationResult = { edits: Edit[]; mode: "expand" | "collapse"; count: number; /** Places made anonymous or given a name. */ named?: Set<string> } | { error: string };

/**
 * Toggle the notation in [from, to) (no selection: the statement at the cursor to expand, or the
 * lines around it, up to blank lines, to collapse). Short notation there is expanded; otherwise
 * plain arcs are collapsed.
 */
export function toggleNotation(text: string, from: number, to: number): NotationResult {
  const { ast } = parse(text);
  if (!ast) return { error: "Fix the syntax errors first" };
  const ls = lists(ast.body);
  const [a, b] = from === to ? [lineStart(text, from), lineEnd(text, from)] : [from, to];
  // Expand: the innermost chain at the cursor, or every outermost chain in the selection.
  const groups = ls.flatMap((l) => shortGroups(l).map((g) => ({ ...g, depth: l.depth })));
  let pick = groups.filter((g) => (from === to ? g.s <= b && g.e >= a : g.s >= a && g.e <= b));
  if (from === to) pick = pick.sort((x, y) => y.depth - x.depth).slice(0, 1);
  else pick = pick.filter((g) => !pick.some((o) => o !== g && o.s <= g.s && o.e >= g.e));
  const result = pick.length ? expand(text, pick) : collapse(text, ast.type, ls, from, to);
  if ("error" in result) return result;
  if (!result.edits.length) return { error: pick.length ? "Nothing to expand" : "Nothing to collapse: select arcs that follow on from each other" };
  // Same arcs, no new errors.
  const out = [...result.edits].sort((x, y) => y.start - x.start).reduce((s, e) => s.slice(0, e.start) + e.text + s.slice(e.end), text);
  const before = summary(text, result.named);
  const after = summary(out, result.named);
  if (!before || !after || after.errors > before.errors || after.arcs.join("\n") !== before.arcs.join("\n"))
    return { error: `Can't ${result.mode} this without changing the diagram` };
  return result;
}

function expand(text: string, groups: { s: number; e: number; items: Statement[] }[]): NotationResult {
  // Names for anonymous places: p1, p2, … not used anywhere yet.
  const used = new Set(text.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? []);
  let n = 0;
  const named = new Set<string>();
  const fresh = () => {
    while (used.has(`p${++n}`));
    used.add(`p${n}`);
    named.add(`p${n}`);
    return `p${n}`;
  };
  const edits: Edit[] = [];
  for (const g of groups) {
    const names = new Map<string, string>();
    const id = (x: string) => names.get(x) ?? x;
    const decls: string[] = [];
    for (const x of g.items) {
      if (x.kind !== "node") continue;
      const inner = text.slice(start(x) + 1, end(x) - 1).trim();
      if (x.anonymous) {
        const name = fresh();
        names.set(x.id, name);
        decls.push(`place ${name}${inner ? ` ${inner}` : ""}`);
      } else if (x.nodeKind === "nop") decls.push(`nop ${inner.replace(/\s+nop(?![A-Za-z0-9_])/, "")}`);
      else decls.push(`${x.nodeKind} ${inner}`);
    }
    const arcs = g.items
      .filter((x): x is Edge => x.kind === "edge")
      .map((e) => `${id(e.from.id)}${port(e.from)} ${e.op} ${id(e.to.id)}${port(e.to)}${tail(text, e)}`);
    const indent = /^[ \t]*/.exec(text.slice(lineStart(text, g.s)))![0];
    const lines = [...comments(text, g.s, g.e), ...decls, ...arcs];
    if (/^[ \t]*$/.test(text.slice(lineStart(text, g.s), g.s))) {
      const after = text.slice(g.e, lineEnd(text, g.e));
      edits.push({ start: lineStart(text, g.s), end: lineEnd(text, g.e), text: lines.map((l) => indent + l).join("\n") + after });
    } else edits.push({ start: g.s, end: g.e, text: lines.join(`\n${indent}`) });
  }
  return { edits, mode: "expand", count: groups.length, named };
}

function collapse(text: string, type: string, ls: List[], from: number, to: number): NotationResult {
  // The lines selected, or the paragraph at the cursor.
  let [a, b] = [lineStart(text, from), lineEnd(text, Math.max(from, to - (to > from && text[to - 1] === "\n" ? 1 : 0)))];
  if (from === to) {
    while (a > 0 && text.slice(lineStart(text, a - 1), a - 1).trim()) a = lineStart(text, a - 1);
    while (b < text.length && text.slice(b + 1, lineEnd(text, b + 1)).trim()) b = lineEnd(text, b + 1);
  }
  const inside = (x: Statement) => start(x as { loc: Loc }) >= a && end(x as { loc: Loc }) <= b && ownLines(text, start(x as { loc: Loc }), end(x as { loc: Loc }));
  const plain = (l: List) => l.stmts.filter((x): x is Edge => x.kind === "edge" && !x.chain && !x.partition && inside(x));
  const list = [...ls].sort((x, y) => plain(y).length - plain(x).length || x.depth - y.depth)[0];
  if (!list || !plain(list).length) return { edits: [], mode: "collapse", count: 0 };
  const arcs = plain(list);

  // Chains: start where no other arc ends (heads first, in order), follow on while the next arc
  // leaves the node without a port of its own (only the first node of a chain can have one).
  const unused = new Set(arcs);
  const chains: Edge[][] = [];
  const next = (e: Edge) => arcs.find((f) => unused.has(f) && f.from.id === e.to.id && !f.from.side);
  const heads = [...arcs.filter((e) => !arcs.some((f) => f !== e && f.to.id === e.from.id && !e.from.side)), ...arcs];
  for (const h of heads) {
    if (!unused.has(h)) continue;
    unused.delete(h);
    const chain = [h];
    for (let f = next(h); f; f = next(chain[chain.length - 1]!)) {
      unused.delete(f);
      chain.push(f);
    }
    // Classes and attributes after the last node apply to every arc of the chain: the last arc
    // keeps its own only if all arcs have the same; otherwise it stays a statement of its own.
    const last = chain[chain.length - 1]!;
    const same = chain.every((e) => style(text, e) === style(text, last));
    if (chain.length > 1 && style(text, last) && !same) {
      chain.pop();
      unused.add(last);
      heads.push(last);
    }
    chains.push(chain);
  }

  // Petri nets: places and transitions declared in the selection go inline where first used.
  const inline = new Map<string, NodeDecl>();
  if (type === "fmc-petri")
    for (const x of list.stmts) {
      if (x.kind !== "node" || x.inline || !inside(x)) continue;
      if (x.nodeKind !== "place" && x.nodeKind !== "transition") continue;
      if (x.body.some((s) => s.kind !== "attr") || (x.nodeKind === "transition" && x.flags.length)) continue;
      inline.set(x.id, x);
    }
  const inlined = new Set<NodeDecl>();
  const named = new Set<string>();
  // Arcs in chains that use each node: a bare place used only here can be anonymous, `()`.
  const uses = new Map<string, number>();
  for (const e of chains.flat()) for (const id of [e.from.id, e.to.id]) uses.set(id, (uses.get(id) ?? 0) + 1);
  const node = (id: string) => {
    const d = inline.get(id);
    if (!d || inlined.has(d)) return id;
    inlined.add(d);
    const rest = text.slice(start(d), end(d)).replace(/^(place|transition)\s+/, "");
    // Only the names an expand gives (`p1`, …): ids written by hand stay.
    const bare = d.nodeKind === "place" && rest.trim() === id && /^p\d+$/.test(id);
    if (bare && uses.get(id) === 2 && occurrences(text, id).length === 3) {
      named.add(id);
      return "()";
    }
    return d.nodeKind === "place" ? `(${rest})` : `[${rest}]`;
  };

  const edits: Edit[] = [];
  let count = 0;
  for (const chain of chains) {
    const shared = chain.length > 1 && style(text, chain[chain.length - 1]!) !== "";
    let out = `${node(chain[0]!.from.id)}${port(chain[0]!.from)}`;
    chain.forEach((e, i) => {
      out += ` ${e.op} ${node(e.to.id)}${port(e.to)}${tail(text, e, !shared)}`;
      if (shared && i === chain.length - 1) out += style(text, e);
    });
    const changed = chain.length > 1 || out !== text.slice(start(chain[0]!), end(chain[0]!));
    if (!changed) continue;
    count++;
    edits.push({ start: start(chain[0]!), end: end(chain[0]!), text: out });
    for (const e of chain.slice(1)) {
      const [s, t] = wholeLines(text, start(e), end(e));
      edits.push({ start: s, end: t, text: "" });
    }
  }
  for (const d of inlined) {
    const [s, t] = wholeLines(text, start(d), end(d));
    edits.push({ start: s, end: t, text: "" });
  }
  return { edits, mode: "collapse", count, named };
}
