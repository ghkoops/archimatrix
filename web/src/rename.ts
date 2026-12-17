/**
 * Rename an id across the source: node ids (also as a part of a qualified id or before a port,
 * `inst.a`, `a.right`), edge names (`#name`) and the attribute values that refer to them
 * (`align`, `route-x`, `min-width`, …). Strings, comments, class names (`.name`) and attribute
 * keys stay as they are.
 */
import { buildModel, parse } from "../../src/index.js";
import type { Edit } from "./edit.js";

export const ID = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

/** Attributes whose values are ids (other values, like `label: left`, are never renamed). */
const ID_KEYS = new Set([
  "align",
  "align-top",
  "align-bottom",
  "align-left",
  "align-right",
  "align-center",
  "align-middle",
  "route-x",
  "route-y",
  "min-width",
  "min-height",
  "responder",
  "arrow",
]);

/** Identifier tokens outside strings and comments, with what precedes them. */
function tokens(text: string): { start: number; end: number; word: string }[] {
  const out: { start: number; end: number; word: string }[] = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    if (c === '"') {
      // A string: up to the closing quote (\" and \\ are escapes).
      i++;
      while (i < text.length && text[i] !== '"' && text[i] !== "\n") i += text[i] === "\\" ? 2 : 1;
      i++;
    } else if (c === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
    } else if (/[a-zA-Z_]/.test(c) && !/[a-zA-Z0-9_]/.test(text[i - 1] ?? "")) {
      let e = i + 1;
      while (e < text.length && /[a-zA-Z0-9_]/.test(text[e]!)) e++;
      out.push({ start: i, end: e, word: text.slice(i, e) });
      i = e;
    } else i++;
  }
  return out;
}

/** Is the token at `start` a reference that may be renamed (not a class, key or plain value)? */
function renamable(text: string, start: number, end: number): boolean {
  // `.name` after a space (or at a line start) is a class; `a.b` is a qualified id or port.
  if (text[start - 1] === "." && /^\s?$/.test(text[start - 2] ?? "")) return false;
  // In an attribute (`key: value …` since the last `{`, `;` or line start): only values of id keys.
  let from = start;
  while (from > 0 && !/[{;\n]/.test(text[from - 1]!)) from--;
  const m = /^\s*([a-zA-Z][\w-]*)\s*:/.exec(text.slice(from, end + 2));
  if (m) {
    const keyAt = from + m[0].indexOf(m[1]!);
    if (keyAt === start) return false; // the key itself
    if (keyAt + m[1]!.length <= start && !ID_KEYS.has(m[1]!)) return false;
  }
  return true;
}

/** The identifier at `pos` (inside or touching it), outside strings and comments. */
export function idAt(text: string, pos: number): { start: number; end: number; word: string } | null {
  return tokens(text).find((t) => t.start <= pos && pos <= t.end) ?? null;
}

/** Where `id` is used: the ranges to replace. */
export function occurrences(text: string, id: string): { start: number; end: number }[] {
  return tokens(text).filter((t) => t.word === id && renamable(text, t.start, t.end));
}

/** Ids and edge names of the model (full and last part of qualified ids). */
function knownIds(text: string): Set<string> {
  const { ast } = parse(text);
  if (!ast) return new Set();
  const { model } = buildModel(ast);
  const out = new Set<string>();
  for (const id of model.nodes.keys()) for (const part of id.split(".")) out.add(part);
  for (const e of model.edges) if (e.id) for (const part of e.id.split(".")) out.add(part);
  return out;
}

const errorCount = (text: string) => {
  const { ast, diagnostics } = parse(text);
  if (!ast) return Infinity;
  return [...diagnostics, ...buildModel(ast).diagnostics].filter((d) => d.severity === "error").length;
};

export type RenameResult = { edits: Edit[]; count: number } | { error: string };

/**
 * Rename `from` to `to`: every reference, checked by parsing the result (it must not have more
 * errors than before, so a rename never breaks the diagram).
 */
export function rename(text: string, from: string, to: string): RenameResult {
  if (!ID.test(to)) return { error: `"${to}" is not an id (letters, digits and _, not starting with a digit)` };
  if (to === from) return { edits: [], count: 0 };
  const ids = knownIds(text);
  if (!ids.has(from)) return { error: `"${from}" is not a node id or edge name` };
  if (ids.has(to)) return { error: `"${to}" is already used` };
  const at = occurrences(text, from);
  const edits = at.map((r) => ({ start: r.start, end: r.end, text: to }));
  let out = text;
  for (const e of [...edits].sort((a, b) => b.start - a.start)) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  if (errorCount(out) > errorCount(text)) return { error: `"${to}" can't be used here (a keyword or reserved word?)` };
  return { edits, count: at.length };
}
