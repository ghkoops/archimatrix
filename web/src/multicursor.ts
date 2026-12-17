/**
 * Several cursors (and selections) in the editor at once: a box (column) selection over a
 * block of lines. Pure text functions; offsets are into the
 * text shown in the editor. Each selection stays within one line.
 */

import { MARK } from "./fold.js";

/** A selection: `anchor` is where it started, `head` where the cursor is. */
export type Sel = { anchor: number; head: number };
export type LineCol = { line: number; col: number };

export const selFrom = (s: Sel) => Math.min(s.anchor, s.head);
export const selTo = (s: Sel) => Math.max(s.anchor, s.head);

/** Start offset of every line. */
export function lineStarts(text: string): number[] {
  const out = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === "\n") out.push(i + 1);
  return out;
}

export function lineCol(text: string, pos: number): LineCol {
  const starts = lineStarts(text);
  let line = 0;
  while (line + 1 < starts.length && starts[line + 1]! <= pos) line++;
  return { line, col: pos - starts[line]! };
}

/** Offset of a line and column, the column clamped to the line's end. */
export function posOf(text: string, line: number, col: number): number {
  const starts = lineStarts(text);
  const l = Math.max(0, Math.min(line, starts.length - 1));
  const end = l + 1 < starts.length ? starts[l + 1]! - 1 : text.length;
  return Math.min(starts[l]! + Math.max(0, col), end);
}

const lineBounds = (text: string, pos: number): [number, number] => {
  const start = text.lastIndexOf("\n", pos - 1) + 1;
  const end = text.indexOf("\n", pos);
  return [start, end < 0 ? text.length : end];
};

/** Box selection from `a` to `b`: one selection per line between them, over the same columns. */
export function box(text: string, a: LineCol, b: LineCol): Sel[] {
  const out: Sel[] = [];
  const step = b.line >= a.line ? 1 : -1;
  for (let line = a.line; ; line += step) {
    out.push({ anchor: posOf(text, line, a.col), head: posOf(text, line, b.col) });
    if (line === b.line) break;
  }
  return normalize(out);
}

/** In text order, without duplicates or overlaps (overlapping ones merge). */
export function normalize(sels: Sel[]): Sel[] {
  const sorted = [...sels].sort((x, y) => selFrom(x) - selFrom(y) || selTo(x) - selTo(y));
  const out: Sel[] = [];
  for (const s of sorted) {
    const last = out[out.length - 1];
    if (last && (selFrom(s) < selTo(last) || (selFrom(s) === selFrom(last) && selTo(s) === selTo(last)))) {
      const lo = Math.min(selFrom(last), selFrom(s));
      const hi = Math.max(selTo(last), selTo(s));
      out[out.length - 1] = last.head >= last.anchor ? { anchor: lo, head: hi } : { anchor: hi, head: lo };
    } else out.push(s);
  }
  return out;
}

export type Op = { kind: "insert"; text: string | string[] } | { kind: "backspace" } | { kind: "delete" };
export type TextEdit = { start: number; end: number; text: string };

/**
 * Apply `op` at every selection: typing replaces each selection (`text` as a list: one entry
 * per selection, e.g. pasting one line into each), Backspace / Delete remove the selection or
 * the character before / after the cursor, but never a line break (each cursor stays on its
 * line). A fold marker is never removed. Returns the new text, the cursors and the edits.
 */
export function edit(text: string, sels: Sel[], op: Op): { text: string; sels: Sel[]; edits: TextEdit[] } {
  const list = normalize(sels);
  const edits: (TextEdit | null)[] = list.map((s, i) => {
    let [a, b] = [selFrom(s), selTo(s)];
    if (op.kind === "insert") return { start: a, end: b, text: typeof op.text === "string" ? op.text : (op.text[i] ?? "") };
    if (a === b) {
      const [ls, le] = lineBounds(text, a);
      if (op.kind === "backspace") {
        if (a === ls) return null;
        a -= 1;
      } else {
        if (b === le) return null;
        b += 1;
      }
    }
    return { start: a, end: b, text: "" };
  });
  let out = "";
  let last = 0;
  let shift = 0;
  const done: TextEdit[] = [];
  const next: Sel[] = [];
  list.forEach((s, i) => {
    const e = edits[i];
    if (!e || text.slice(e.start, e.end).includes(MARK)) {
      // Nothing to do here (or a fold marker in the way): the cursor stays.
      next.push({ anchor: s.anchor + shift, head: s.head + shift });
      return;
    }
    out += text.slice(last, e.start) + e.text;
    last = e.end;
    done.push(e);
    const caret = e.start + shift + e.text.length;
    next.push({ anchor: caret, head: caret });
    shift += e.text.length - (e.end - e.start);
  });
  out += text.slice(last);
  return { text: out, sels: normalize(next), edits: done };
}

export type Move = "left" | "right" | "up" | "down" | "home" | "end";

/** Move every cursor (with `extend`: move the heads, keeping the anchors; within the line). */
export function move(text: string, sels: Sel[], dir: Move, extend: boolean): Sel[] {
  return normalize(
    sels.map((s) => {
      const [ls, le] = lineBounds(text, s.head);
      let head = s.head;
      if (!extend && s.anchor !== s.head && (dir === "left" || dir === "right")) head = dir === "left" ? selFrom(s) : selTo(s);
      else if (dir === "left") head = Math.max(ls, head - 1);
      else if (dir === "right") head = Math.min(le, head + 1);
      else if (dir === "home") {
        // First non-blank character, or the line start when already there.
        const indent = ls + /^[ \t]*/.exec(text.slice(ls, le))![0].length;
        head = head === indent ? ls : indent;
      } else if (dir === "end") head = le;
      else {
        const { line, col } = lineCol(text, head);
        const to = line + (dir === "up" ? -1 : 1);
        head = to < 0 || to >= lineStarts(text).length ? head : posOf(text, to, col);
        return { anchor: head, head };
      }
      return { anchor: extend ? s.anchor : head, head };
    }),
  );
}

/** The selected text: one line per selection. */
export function copyText(text: string, sels: Sel[]): string {
  return normalize(sels)
    .map((s) => text.slice(selFrom(s), selTo(s)))
    .join("\n");
}

/** What pasting `clip` inserts: one line per selection when the line counts match, else all of it at each. */
export function pasteOp(clip: string, sels: Sel[]): Op {
  const lines = clip.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n");
  return { kind: "insert", text: lines.length === sels.length && lines.length > 1 ? lines : clip.replace(/\r\n?/g, "\n") };
}

/**
 * Paste a block (the rows of a box selection) at one cursor, as in a column editor: row i goes
 * into line i below the cursor, at the cursor's column (short lines are padded with spaces;
 * lines are added only past the end of the text). Returns the edits and where the cursor ends:
 * after the last row.
 */
export function blockPaste(text: string, pos: number, rows: string[]): { edits: TextEdit[]; caret: number } {
  const starts = lineStarts(text);
  const { line, col } = lineCol(text, pos);
  const edits: TextEdit[] = [];
  let caret = pos;
  let shift = 0;
  rows.forEach((row, i) => {
    const l = line + i;
    if (l < starts.length) {
      const ls = starts[l]!;
      const le = l + 1 < starts.length ? starts[l + 1]! - 1 : text.length;
      const at = Math.min(ls + col, le);
      const pad = " ".repeat(ls + col - at);
      edits.push({ start: at, end: at, text: pad + row });
      caret = at + shift + pad.length + row.length;
      shift += pad.length + row.length;
    } else {
      const add = `\n${" ".repeat(col)}${row}`;
      edits.push({ start: text.length, end: text.length, text: add });
      caret = text.length + shift + add.length;
      shift += add.length;
    }
  });
  // Edits at the end of the text go in order.
  const tailEdits = edits.filter((e) => e.start === text.length && e.text.startsWith("\n"));
  const merged = edits.filter((e) => !tailEdits.includes(e));
  if (tailEdits.length) merged.push({ start: text.length, end: text.length, text: tailEdits.map((e) => e.text).join("") });
  return { edits: merged, caret };
}
