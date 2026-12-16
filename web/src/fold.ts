/**
 * Code folding and comment toggling for the editor (a plain textarea), as pure text functions.
 *
 * A textarea cannot hide lines, so a folded block is taken out of the textarea's text: its
 * body (from the end of the header line to the closing `}`) is replaced by one marker
 * character, `layout {…}`. The editor keeps the hidden bodies beside the textarea:
 * - the "view" is the textarea's text (with markers);
 * - the "document" is the real source: the view with every marker replaced by its body.
 * Folds are tracked by the marker's position in the view, so a `…` typed by the user is
 * just text.
 */

/** Stands for a folded body in the view; one character wide in a monospace font. */
export const MARK = "…";

/** A folded block: its marker's offset in the view and the body it hides. */
export type Fold = { at: number; hidden: string };

/** A foldable block: the body runs from `start` (the end of the header line) to `end` (the closing `}`). */
export type Block = { start: number; end: number; line: number };

/** A range of the document. */
export type Range = { start: number; end: number };

/** A pair of braces: offsets of `{` and its `}`, and their (0-based) lines. */
export type Pair = { open: number; close: number; openLine: number; closeLine: number };

/**
 * Every pair of braces, ordered by `open`. Braces in strings and comments do not count;
 * table rows are taken verbatim up to the line starting with `}`.
 */
export function bracePairs(text: string): Pair[] {
  const out: Pair[] = [];
  const open: { at: number; line: number }[] = [];
  let line = 0;
  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    if (c === "\n") {
      line++;
      i++;
    } else if (c === '"') {
      // A string, up to its end or the end of the line.
      i++;
      while (i < text.length && text[i] !== '"' && text[i] !== "\n") i += text[i] === "\\" ? 2 : 1;
      if (text[i] === '"') i++;
    } else if (c === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
    } else if (c === "{") {
      const lineStart = text.lastIndexOf("\n", i - 1) + 1;
      if (/^\s*table\b/.test(text.slice(lineStart, i))) {
        // Table rows are verbatim: the block ends at the first line starting with `}`.
        const m = /\n([ \t]*)\}/.exec(text.slice(i));
        if (!m) break;
        const close = i + m.index + 1 + m[1]!.length;
        const closeLine = line + text.slice(i, close).split("\n").length - 1;
        out.push({ open: i, close, openLine: line, closeLine });
        line = closeLine;
        i = close + 1;
        continue;
      }
      open.push({ at: i, line });
      i++;
    } else if (c === "}") {
      const o = open.pop();
      if (o) out.push({ open: o.at, close: i, openLine: o.line, closeLine: line });
      i++;
    } else i++;
  }
  return out.sort((a, b) => a.open - b.open);
}

/** Blocks spanning more than one line, in document order (outer before inner). */
export function blocks(text: string): Block[] {
  return bracePairs(text)
    .filter((p) => p.openLine < p.closeLine)
    .map((p) => ({ start: headerEnd(text, p.open), end: p.close, line: p.openLine }))
    .sort((a, b) => a.start - b.start || b.end - a.end);
}

/**
 * The braces to highlight for the cursor at `pos`: the pair of a brace right at or before
 * it (`direct`), else the innermost pair around it.
 */
export function braceMatch(pairs: readonly Pair[], pos: number): { pair: Pair; direct: boolean } | null {
  for (const at of [pos, pos - 1]) {
    const pair = pairs.find((p) => p.open === at || p.close === at);
    if (pair) return { pair, direct: true };
  }
  let best: Pair | null = null;
  for (const p of pairs) if (p.open < pos && pos <= p.close && (!best || p.open > best.open)) best = p;
  return best ? { pair: best, direct: false } : null;
}

const headerEnd = (text: string, brace: number) => text.indexOf("\n", brace);

/** The document behind a view. */
export function expand(view: string, folds: readonly Fold[]): string {
  let out = "";
  let from = 0;
  for (const f of folds) {
    out += view.slice(from, f.at) + f.hidden;
    from = f.at + 1;
  }
  return out + view.slice(from);
}

/** The folded ranges of the document. */
export function foldedRanges(folds: readonly Fold[]): Range[] {
  let shift = 0;
  return folds.map((f) => {
    const start = f.at + shift;
    shift += f.hidden.length - 1;
    return { start, end: start + f.hidden.length };
  });
}

/** Document offset of view offset `pos` (after a marker: after its body). */
export function toDoc(pos: number, folds: readonly Fold[]): number {
  let out = pos;
  for (const f of folds) if (f.at < pos) out += f.hidden.length - 1;
  return out;
}

/**
 * View offset of document offset `pos`. Inside a folded body there is none: `fold` is that
 * fold and `pos` its marker.
 */
export function toView(pos: number, folds: readonly Fold[]): { pos: number; fold: Fold | null } {
  let shift = 0;
  for (const f of folds) {
    const start = f.at + shift;
    if (pos <= start) break;
    if (pos < start + f.hidden.length) return { pos: f.at, fold: f };
    shift += f.hidden.length - 1;
  }
  return { pos: pos - shift, fold: null };
}

/** The view of `doc` with `ranges` folded (a range inside another one is left out). */
export function buildView(doc: string, ranges: readonly Range[]): { view: string; folds: Fold[] } {
  const folds: Fold[] = [];
  let view = "";
  let from = 0;
  for (const r of [...ranges].sort((a, b) => a.start - b.start)) {
    if (r.start < from) continue;
    view += doc.slice(from, r.start);
    folds.push({ at: view.length, hidden: doc.slice(r.start, r.end) });
    view += MARK;
    from = r.end;
  }
  return { view: view + doc.slice(from), folds };
}

/** The changed part between two texts: `before.slice(start, endBefore)` became `after.slice(start, endAfter)`. */
export function diff(before: string, after: string): { start: number; endBefore: number; endAfter: number } {
  let p = 0;
  while (p < before.length && p < after.length && before[p] === after[p]) p++;
  let s = 0;
  while (s < before.length - p && s < after.length - p && before[before.length - 1 - s] === after[after.length - 1 - s]) s++;
  return { start: p, endBefore: before.length - s, endAfter: after.length - s };
}

/**
 * The folds after the user changed the view from `before` to `after`: folds before and after
 * the change move with it; a fold whose marker was replaced is gone (with its body).
 */
export function shiftFolds(before: string, after: string, folds: readonly Fold[]): Fold[] {
  const d = diff(before, after);
  const delta = d.endAfter - d.endBefore;
  const out: Fold[] = [];
  for (const f of folds) {
    if (f.at < d.start) out.push(f);
    else if (f.at >= d.endBefore) out.push({ at: f.at + delta, hidden: f.hidden });
  }
  return out.filter((f) => after[f.at] === MARK);
}

/**
 * The folded ranges once the document changed from `before` to `after`, as far as they are
 * still blocks. `map` gives where an offset of `before` is in `after` (null: in the changed
 * part); by default, from the changed part. A folded body that changed is unfolded unless
 * `keepChanged` (formatting: only its whitespace changed).
 */
export function remapRanges(before: string, after: string, ranges: readonly Range[], map?: (pos: number) => number | null, keepChanged = false): Range[] {
  const d = diff(before, after);
  const delta = d.endAfter - d.endBefore;
  const shift = map ?? ((pos: number) => (pos <= d.start ? pos : pos >= d.endBefore ? pos + delta : null));
  const valid = new Map(blocks(after).map((b) => [b.start, b.end]));
  const out: Range[] = [];
  for (const r of ranges) {
    // The change reaches into the body (an insertion at its edges does not).
    const touched = r.start < d.endBefore && r.end > d.start && !(d.start === d.endBefore && (d.start === r.start || d.start === r.end));
    if (touched && !keepChanged) continue;
    const start = shift(r.start);
    if (start === null) continue;
    const end = valid.get(start);
    if (end === undefined) continue;
    if (!keepChanged && after.slice(start, end) !== before.slice(r.start, r.end)) continue;
    out.push({ start, end });
  }
  return out;
}

/**
 * Comment out the lines from `from` to `to` with `// `, or, when all of them (blank ones
 * aside) are comments already, comment them in. `map` gives where an offset ends up.
 */
export function toggleComment(text: string, from: number, to: number): { text: string; map: (pos: number) => number } {
  const lineStart = text.lastIndexOf("\n", from - 1) + 1;
  // A selection ending at the start of a line leaves that line alone.
  const last = to > from && text[to - 1] === "\n" ? to - 1 : to;
  let lineEnd = text.indexOf("\n", last);
  if (lineEnd < 0) lineEnd = text.length;
  const lines = text.slice(lineStart, lineEnd).split("\n");
  const filled = lines.filter((l) => l.trim());
  const targets = filled.length ? filled : lines;
  const uncomment = filled.length > 0 && filled.every((l) => /^\s*\/\//.test(l));
  const indent = Math.min(...targets.map((l) => /^[ \t]*/.exec(l)![0].length));
  // Edits as [offset, removed, inserted].
  const edits: [number, number, string][] = [];
  let at = lineStart;
  for (const l of lines) {
    if (uncomment) {
      const m = /^([ \t]*)\/\/ ?/.exec(l);
      if (m) edits.push([at + m[1]!.length, m[0].length - m[1]!.length, ""]);
    } else if (l.trim() || !filled.length) edits.push([at + indent, 0, "// "]);
    at += l.length + 1;
  }
  let out = text;
  for (const [pos, del, ins] of [...edits].reverse()) out = out.slice(0, pos) + ins + out.slice(pos + del);
  const map = (pos: number) => {
    let shift = 0;
    for (const [p, del, ins] of edits) {
      if (pos >= p + del) shift += ins.length - del;
      else if (pos > p) shift += p - pos; // inside a removed `// `: to where it was
    }
    return pos + shift;
  };
  return { text: out, map };
}
