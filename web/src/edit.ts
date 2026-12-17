import type { SourceAttr, SourceMap } from "./sourcemap.js";

/**
 * Source edits behind the diagram's context menu: label, attributes, the layout matrix,
 * duplicating and deleting. Pure functions of the text and its source map; the page applies
 * the edits as one undo step.
 */

export interface Edit {
  start: number;
  end: number;
  text: string;
}

export type MapNode = SourceMap["nodes"][number];
export type MapEdge = SourceMap["edges"][number];
export type MapLayout = SourceMap["layouts"][number];

/** Apply non-overlapping edits; a deletion swallows the edits inside it. */
export function applyEdits(text: string, edits: Edit[]): string {
  const sorted = [...edits].sort((a, b) => a.start - b.start || b.end - a.end);
  const kept: Edit[] = [];
  for (const e of sorted) {
    const last = kept[kept.length - 1];
    if (last && e.start < last.end) {
      if (last.text === "" && e.end <= last.end) continue; // inside a deleted range
      throw new Error("overlapping edits");
    }
    kept.push(e);
  }
  let out = text;
  for (const e of kept.reverse()) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return out;
}

// ------------------------------------------------------------------ scanning

/** The string literal at `pos` (after spaces): its range and raw content (escapes kept). */
export function stringAt(text: string, pos: number): { start: number; end: number; raw: string } | null {
  let i = pos;
  while (text[i] === " " || text[i] === "\t") i++;
  if (text[i] !== '"') return null;
  for (let j = i + 1; j < text.length; j++) {
    if (text[j] === "\\") j++;
    else if (text[j] === '"') return { start: i, end: j + 1, raw: text.slice(i + 1, j) };
    else if (text[j] === "\n") return null;
  }
  return null;
}

/** Escape the quotes of label text typed by hand (`\n`, `\\` and `\"` stay as they are). */
export const quote = (raw: string) => `"${raw.replace(/\\(.)|\\$|"/g, (m, c: string | undefined) => (c !== undefined ? m : m === '"' ? '\\"' : "\\\\"))}"`;

/** Index of the first `{` in [from, to), outside strings and comments; -1 if none. */
function openBrace(text: string, from: number, to: number): number {
  for (let i = from; i < to; i++) {
    const c = text[i];
    if (c === '"') {
      const s = stringAt(text, i);
      if (s) i = s.end - 1;
    } else if (c === "/" && text[i + 1] === "/") {
      while (i < to && text[i] !== "\n") i++;
    } else if (c === "{") return i;
  }
  return -1;
}

/**
 * The label strings of a declaration after its id (`from`) up to its end: each string's range
 * and its own `{ … }` block in a compact sequence (`"T1" { icon: x } () "T2"`). A block after
 * the last label that ends the declaration is the node's own block, not the label's.
 */
export function labelParts(text: string, from: number, end: number): { start: number; end: number; raw: string; block: { open: number; close: number } | null }[] {
  const out: { start: number; end: number; raw: string; block: { open: number; close: number } | null }[] = [];
  const skip = (i: number) => {
    while (i < end && /\s/.test(text[i]!)) i++;
    return i;
  };
  /** Index of the bracket closing the one at `i` (strings skipped), or -1. */
  const closing = (i: number, open: string, close: string) => {
    let depth = 0;
    for (let j = i; j < end; j++) {
      if (text[j] === '"') {
        const s = stringAt(text, j);
        if (s) j = s.end - 1;
      } else if (text[j] === open) depth++;
      else if (text[j] === close && --depth === 0) return j;
    }
    return -1;
  };
  let i = skip(from);
  while (i < end) {
    if (text[i] === '"') {
      const s = stringAt(text, i);
      if (!s) break;
      let block: { open: number; close: number } | null = null;
      const b = skip(s.end);
      if (text[b] === "{") {
        const c = closing(b, "{", "}");
        if (c < 0) break;
        block = { open: b, close: c };
        i = skip(c + 1);
      } else i = b;
      out.push({ ...s, block });
    } else if (text[i] === "(") {
      const c = closing(i, "(", ")");
      if (c < 0) break;
      i = skip(c + 1);
    } else break;
  }
  // The last label's block ends the declaration: it is the node's own.
  const last = out[out.length - 1];
  if (last?.block && !text.slice(last.block.close + 1, end).trim()) last.block = null;
  return out;
}

/** The `{ … }` block of a declaration whose head ends at `from` and that ends at `end`. */
export function blockOf(text: string, from: number, end: number): { open: number; close: number } | null {
  const open = openBrace(text, from, end);
  return open >= 0 && text[end - 1] === "}" ? { open, close: end - 1 } : null;
}

const lineStart = (text: string, pos: number) => text.lastIndexOf("\n", pos - 1) + 1;
const lineEnd = (text: string, pos: number) => {
  const i = text.indexOf("\n", pos);
  return i < 0 ? text.length : i;
};
const indentAt = (text: string, pos: number) => /^[ \t]*/.exec(text.slice(lineStart(text, pos)))![0];

/** Grow [start, end) to whole lines when nothing but whitespace (and a comment) shares them. */
export function wholeLines(text: string, start: number, end: number): [number, number] {
  const ls = lineStart(text, start);
  const le = lineEnd(text, end);
  if (!/^[ \t]*$/.test(text.slice(ls, start)) || !/^[ \t]*(\/\/.*)?$/.test(text.slice(end, le))) return [start, end];
  return [ls, Math.min(text.length, le + 1)];
}

// ------------------------------------------------------------------ label

/** Range of the label string after a node's id or an edge's endpoints; null if there is none. */
export const labelAt = (text: string, after: number) => stringAt(text, after);

/**
 * Set the label string that follows `after`; `null` removes it (a node then shows its id).
 * An empty value writes `""`: no text at all.
 */
export function setLabel(text: string, after: number, value: string | null): Edit[] {
  const cur = labelAt(text, after);
  if (value === null) return cur ? [{ start: after, end: cur.end, text: "" }] : [];
  // Right after `(` (an anonymous place): no space, `("label")`.
  const space = text[after - 1] === "(" ? "" : " ";
  return [cur ? { start: cur.start, end: cur.end, text: quote(value) } : { start: after, end: after, text: `${space}${quote(value)}` }];
}

// ------------------------------------------------------------------ attributes

/** The value text of `key: value` (as written). */
export const attrValue = (text: string, a: SourceAttr) =>
  text
    .slice(a.start, a.end)
    .replace(/^[^:]*:\s*/, "")
    // The range may include the `;` that separates it from the next attribute.
    .replace(/\s*;\s*$/, "")
    .trim();

/**
 * Set attribute `key` of a declaration (head ending at `from`, declaration ending at `end`), or
 * remove it with `value` null. Adds a `{ … }` block when there is none, and drops it again when
 * the last attribute goes and nothing else is in it.
 */
export function setAttr(text: string, decl: { from: number; end: number; attrs: SourceAttr[] }, key: string, value: string | null): Edit[] {
  // The parser's range may run on over the spaces before `}`.
  const own = decl.attrs
    .filter((a) => a.key === key && a.start >= decl.from && a.end <= decl.end)
    .map((a) => ({
      ...a,
      end: a.start + text.slice(a.start, a.end).trimEnd().length,
    }));
  const block = blockOf(text, decl.from, decl.end);
  if (value === null) {
    if (!own.length) return [];
    if (block) {
      const inner = text.slice(block.open + 1, block.close);
      const rest = own.reduce((s, a) => s.replace(text.slice(a.start, a.end), ""), inner);
      if (/^[\s;]*$/.test(rest.replace(/\/\/.*$/gm, ""))) {
        let s = block.open;
        while (s > decl.from && (text[s - 1] === " " || text[s - 1] === "\t")) s--;
        return [{ start: s, end: block.close + 1, text: "" }];
      }
    }
    return own.map((a) => {
      const [s, e] = wholeLines(text, a.start, a.end);
      if (s !== a.start || e !== a.end) return { start: s, end: e, text: "" };
      // Inline: take a separating `;` (after, else before) with it.
      // The range may already end with its `;`: then only the spaces after it.
      if (text.slice(a.start, a.end).endsWith(";")) return { start: a.start, end: a.end + /^[ \t]*/.exec(text.slice(a.end))![0].length, text: "" };
      const after = /^\s*;[ \t]*/.exec(text.slice(a.end));
      if (after) return { start: a.start, end: a.end + after[0].length, text: "" };
      const before = /[ \t]*;\s*$/.exec(text.slice(0, a.start));
      return before ? { start: a.start - before[0].length, end: a.end, text: "" } : { start: a.start, end: a.end, text: "" };
    });
  }
  const line = `${key}: ${value}`;
  if (own.length) return [{ start: own[0]!.start, end: own[0]!.end, text: line }];
  if (!block) return [{ start: decl.end, end: decl.end, text: ` { ${line} }` }];
  const inner = text.slice(block.open + 1, block.close);
  if (inner.includes("\n")) {
    const at = lineStart(text, block.close);
    if (/^[ \t]*$/.test(text.slice(at, block.close))) {
      return [
        {
          start: at,
          end: at,
          text: `${indentAt(text, block.close)}  ${line}\n`,
        },
      ];
    }
    return [
      {
        start: block.close,
        end: block.close,
        text: `\n${indentAt(text, block.open)}  ${line}\n${indentAt(text, block.open)}`,
      },
    ];
  }
  if (!inner.trim()) return [{ start: block.open + 1, end: block.close, text: ` ${line} ` }];
  const end = block.open + 1 + inner.trimEnd().length;
  return [{ start: end, end, text: `; ${line}` }];
}

// ------------------------------------------------------------------ layout matrix

export type Grid = string[][];

/** The layout matrix a node sits in; else the one of its scope (it can be placed there). */
export function layoutOf(map: SourceMap, node: MapNode): { layout: MapLayout; placed: boolean } | null {
  const placed = map.layouts.find((l) => l.rows.some((r) => r.cells.some((c) => c.id === node.id)));
  if (placed) return { layout: placed, placed: true };
  const scope = map.layouts.find((l) => l.owner === node.layoutOwner);
  return scope ? { layout: scope, placed: false } : null;
}

/** The cells as written, rows padded to the same length with `.`. */
export function readGrid(text: string, layout: MapLayout): Grid {
  const rows = layout.rows.map((r) => r.cells.map((c) => text.slice(c.start, c.end)));
  const n = Math.max(...rows.map((r) => r.length));
  return rows.map((r) => [...r, ...Array<string>(n - r.length).fill(".")]);
}

/** Positions of `node`'s cells (by the model's ids, so template instances work too). */
export function cellsOf(layout: MapLayout, id: string): [number, number][] {
  return layout.rows.flatMap((r, i) => r.cells.flatMap((c, j): [number, number][] => (c.id === id ? [[i, j]] : [])));
}

/** Edits that write `grid` over the layout's rows (aligned columns; extra rows appended). */
export function writeGrid(text: string, layout: MapLayout, grid: Grid): Edit[] {
  const n = Math.max(...grid.map((r) => r.length));
  const w = Array.from({ length: n }, (_, c) => Math.max(...grid.map((r) => (r[c] ?? ".").length)));
  const line = (r: string[]) =>
    Array.from({ length: n }, (_, c) => (r[c] ?? ".").padEnd(w[c]!))
      .join("  ")
      .trimEnd();
  const edits: Edit[] = layout.rows.map((r, i) => ({
    start: r.start,
    end: r.end,
    text: grid[i] ? line(grid[i]!) : "",
  }));
  const last = layout.rows[layout.rows.length - 1]!;
  const indent = indentAt(text, layout.rows[0]!.start);
  const extra = grid.slice(layout.rows.length).map((r) => `\n${indent}${line(r)}`);
  if (extra.length)
    edits.push({
      start: lineEnd(text, last.end),
      end: lineEnd(text, last.end),
      text: extra.join(""),
    });
  // Rows dropped from the grid: remove their lines.
  return edits.map((e, i) => (i < layout.rows.length && !grid[i] ? { ...e, ...rangeOf(wholeLines(text, e.start, e.end)) } : e));
}

const rangeOf = ([start, end]: [number, number]) => ({ start, end });

/** Drop trailing rows and columns that are all `.` (but keep at least one cell). */
export function trimGrid(grid: Grid, keepRows: number, keepCols: number): Grid {
  const g = grid.map((r) => [...r]);
  while (g.length > Math.max(1, keepRows) && g[g.length - 1]!.every((c) => c === ".")) g.pop();
  const width = () => Math.max(...g.map((r) => r.length));
  while (width() > Math.max(1, keepCols) && g.every((r) => (r[width() - 1] ?? ".") === ".")) {
    const w = width();
    for (const r of g) r.length = Math.min(r.length, w - 1);
  }
  return g;
}

/** Empty rows / columns added around a grid in the Move panel ("+"), not yet in the source. */
export interface GridPad {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

/** The grid with the added empty rows and columns around it. */
export function padGrid(grid: Grid, pad: GridPad): Grid {
  const width = Math.max(...grid.map((r) => r.length)) + pad.left + pad.right;
  const row = (r: string[]) => [...Array(pad.left).fill("."), ...r, ...Array(width - pad.left - r.length).fill(".")];
  const empty = () => Array(width).fill(".");
  return [...Array.from({ length: pad.top }, empty), ...grid.map(row), ...Array.from({ length: pad.bottom }, empty)];
}

/**
 * After an edit of a padded grid: drop the added rows and columns that stayed empty (leading
 * ones up to the number added; trailing ones beyond the original size, see trimGrid).
 */
export function unpadGrid(grid: Grid, pad: GridPad, rows: number, cols: number): Grid {
  let g = grid.map((r) => [...r]);
  for (let i = 0; i < pad.top && g.length > 1 && g[0]!.every((c) => c === "."); i++) g.shift();
  for (let i = 0; i < pad.left && g.every((r) => (r[0] ?? ".") === ".") && Math.max(...g.map((r) => r.length)) > 1; i++) g = g.map((r) => r.slice(1));
  return trimGrid(g, rows, cols);
}

/**
 * Move a node (its cells `from`, written as `token`) so its top-left cell lands on `dest`.
 * The grid grows when the shape runs past it. A single cell swaps with a single-cell node.
 * Returns an error message when the destination is taken.
 */
export function moveInGrid(grid: Grid, from: [number, number][], token: string, dest: [number, number]): Grid | string {
  const g = grid.map((r) => [...r]);
  const at = (r: number, c: number) => g[r]?.[c] ?? ".";
  const put = (r: number, c: number, v: string) => {
    while (g.length <= r) g.push([]);
    while (g[r]!.length <= c) g[r]!.push(".");
    g[r]![c] = v;
  };
  const shape = from.length ? from : [dest];
  const r0 = Math.min(...shape.map(([r]) => r));
  const c0 = Math.min(...shape.filter(([r]) => r === r0).map(([, c]) => c));
  const [dr, dc] = [dest[0] - r0, dest[1] - c0];
  if (!from.length || dr || dc) {
    const own = new Set(from.map(([r, c]) => `${r},${c}`));
    const target = shape.map(([r, c]): [number, number] => [r + dr, c + dc]);
    if (target.some(([r, c]) => r < 0 || c < 0)) return "The node does not fit there";
    const taken = target.filter(([r, c]) => at(r, c) !== "." && !own.has(`${r},${c}`));
    if (taken.length) {
      const other = at(...taken[0]!);
      const otherCells = g.flatMap((row, r) => row.flatMap((v, c): [number, number][] => (v === other ? [[r, c]] : [])));
      // Swap two single cells.
      if (from.length === 1 && taken.length === 1 && otherCells.length === 1) {
        const [[fr, fc]] = from as [[number, number]];
        put(fr, fc, other);
        put(dest[0], dest[1], token);
        return g;
      }
      return `The cell is taken by ${other === "..." ? "an ellipsis" : `"${other}"`}`;
    }
    for (const [r, c] of from) put(r, c, ".");
    for (const [r, c] of target) put(r, c, token);
  }
  return g;
}

/**
 * Give a node (its cells `from`, written as `token`) the rectangular area between the cells
 * `a` and `b` (any two opposite corners): it grows over empty cells and gives up the rest.
 * The grid grows when the area runs past it. Returns an error message when a cell is taken.
 */
export function resizeInGrid(grid: Grid, from: [number, number][], token: string, a: [number, number], b: [number, number]): Grid | string {
  const [r0, r1] = [Math.min(a[0], b[0]), Math.max(a[0], b[0])];
  const [c0, c1] = [Math.min(a[1], b[1]), Math.max(a[1], b[1])];
  if (r0 < 0 || c0 < 0) return "The area does not fit there";
  const own = new Set(from.map(([r, c]) => `${r},${c}`));
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const v = grid[r]?.[c] ?? ".";
      if (v !== "." && !own.has(`${r},${c}`)) return `The cell is taken by ${v === "..." ? "an ellipsis" : `"${v}"`}`;
    }
  }
  const g = grid.map((row) => [...row]);
  for (const [r, c] of from) g[r]![c] = ".";
  const width = Math.max(c1 + 1, ...g.map((row) => row.length));
  while (g.length <= r1) g.push([]);
  for (const row of g) while (row.length < width) row.push(".");
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) g[r]![c] = token;
  return g;
}

/** The first free cell to the right of `[r, c]` in its row, else the first free cell, else a new column. */
export function freeCellNear(grid: Grid, r: number, c: number): [number, number] {
  const row = grid[r] ?? [];
  for (let j = c + 1; j < row.length; j++) if (row[j] === ".") return [r, j];
  for (let i = 0; i < grid.length; i++) for (let j = 0; j < grid[i]!.length; j++) if (grid[i]![j] === ".") return [i, j];
  return [r, Math.max(...grid.map((x) => x.length))];
}

// ------------------------------------------------------------------ delete, duplicate

/** The node and every node nested in it (model ids). */
export function subtree(map: SourceMap, id: string): Set<string> {
  const ids = new Set([id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const n of map.nodes) if (n.parent && ids.has(n.parent) && !ids.has(n.id)) (ids.add(n.id), (grew = true));
  }
  return ids;
}

/** `style id { … }` rules for `token`. */
function styleRules(text: string, token: string): [number, number][] {
  const out: [number, number][] = [];
  const re = new RegExp(String.raw`^[ \t]*style[ \t]+${token}(?![\w])[^{\n]*\{`, "gm");
  for (let m; (m = re.exec(text));) {
    let depth = 0;
    for (let i = m.index + m[0].length - 1; i < text.length; i++) {
      if (text[i] === '"') i = (stringAt(text, i)?.end ?? i + 1) - 1;
      else if (text[i] === "{") depth++;
      else if (text[i] === "}" && --depth === 0) {
        out.push(wholeLines(text, m.index, i + 1));
        break;
      }
    }
  }
  return out;
}

/** Delete a node: its declaration, the edges and partitions that touch it, its layout cells, its style rule. */
export function deleteNode(text: string, map: SourceMap, id: string): Edit[] {
  const node = map.nodes.find((n) => n.id === id);
  if (!node) return [];
  const ids = subtree(map, id);
  const ranges: [number, number][] = [wholeLines(text, node.start, node.end)];
  for (const e of map.edges) if (ids.has(e.from) || ids.has(e.to)) ranges.push(wholeLines(text, e.start, e.end));
  ranges.push(...styleRules(text, text.slice(node.idStart, node.idEnd)));
  const edits: Edit[] = uniqueRanges(ranges).map(([start, end]) => ({
    start,
    end,
    text: "",
  }));
  const where = layoutOf(map, node);
  if (where?.placed) {
    const grid = readGrid(text, where.layout);
    for (const [r, c] of cellsOf(where.layout, id)) grid[r]![c] = ".";
    edits.push(...writeGrid(text, where.layout, grid));
  }
  return dropContained(edits);
}

/** Delete an edge (a partition arc deletes its partition statement). */
export function deleteEdge(text: string, edge: MapEdge): Edit[] {
  const [start, end] = wholeLines(text, edge.start, edge.end);
  return [{ start, end, text: "" }];
}

function uniqueRanges(ranges: [number, number][]): [number, number][] {
  const seen = new Set<string>();
  return ranges.filter(([s, e]) => !seen.has(`${s},${e}`) && seen.add(`${s},${e}`));
}

/** Drop edits that lie inside a deletion (a deleted node's own layout, nested edges). */
function dropContained(edits: Edit[]): Edit[] {
  const dels = edits.filter((e) => e.text === "");
  return edits.filter((e) => !dels.some((d) => d !== e && d.start <= e.start && e.end <= d.end && !(d.start === e.start && d.end === e.end)));
}

/** A free id like `token`: a trailing number counts up (s1 → s2), else `_2`, `_3`, … */
export function freshId(taken: (id: string) => boolean, token: string): string {
  const m = /^(.*?)(\d+)$/.exec(token);
  for (let k = m ? Number(m[2]) + 1 : 2; ; k++) {
    const id = m ? `${m[1]}${k}` : `${token}_${k}`;
    if (!taken(id)) return id;
  }
}

/**
 * Duplicate a node: a copy of its declaration below it with a fresh id (nested nodes and named
 * edges inside renamed too), placed in a free cell of its layout matrix.
 */
export function duplicateNode(text: string, map: SourceMap, id: string): { edits: Edit[]; id: string } | null {
  const node = map.nodes.find((n) => n.id === id);
  if (!node) return null;
  const used = new Set<string>();
  const taken = (x: string) => used.has(x) || map.nodes.some((n) => n.id === x || n.id.endsWith(`.${x}`)) || new RegExp(String.raw`#${x}(?!\w)`).test(text);
  const rename = new Map<string, string>();
  const add = (token: string) => {
    const fresh = freshId(taken, token);
    used.add(fresh);
    rename.set(token, fresh);
    return fresh;
  };
  const token = text.slice(node.idStart, node.idEnd);
  const newToken = add(token);
  for (const n of map.nodes) if (n.id !== id && subtree(map, id).has(n.id)) add(text.slice(n.idStart, n.idEnd));
  const decl = text.slice(node.start, node.end);
  // Edge names (`#name`); not colors (`fill: #eee`, which follow a colon).
  for (const m of decl.matchAll(/(?<!:[ \t]*)#([A-Za-z_]\w*)/g)) if (!rename.has(m[1]!)) add(m[1]!);
  const copy = renameIds(decl, rename);
  const at = lineEnd(text, node.end);
  const edits: Edit[] = [{ start: at, end: at, text: `\n${indentAt(text, node.start)}${copy}` }];
  const where = layoutOf(map, node);
  if (where?.placed) {
    const grid = readGrid(text, where.layout);
    const [[r, c]] = cellsOf(where.layout, id) as [[number, number]];
    const [fr, fc] = freeCellNear(grid, r, c);
    while (grid[fr]!.length <= fc) for (const row of grid) row.push(".");
    grid[fr]![fc] = newToken;
    edits.push(...writeGrid(text, where.layout, grid));
  }
  return {
    edits,
    id: node.id.slice(0, node.id.length - token.length) + newToken,
  };
}

/** Rename identifiers (not inside strings or comments, not after `.`) per `names`. */
function renameIds(code: string, names: Map<string, string>): string {
  let out = "";
  for (let i = 0; i < code.length;) {
    const c = code[i]!;
    if (c === '"') {
      const s = stringAt(code, i);
      const end = s ? s.end : i + 1;
      out += code.slice(i, end);
      i = end;
    } else if (c === "/" && code[i + 1] === "/") {
      const end = lineEnd(code, i);
      out += code.slice(i, end);
      i = end;
    } else if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_]\w*/.exec(code.slice(i))![0];
      out += code[i - 1] !== "." && names.has(m) ? names.get(m)! : m;
      i += m.length;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/**
 * `text` without whitespace at the ends of its lines; `keep` (an offset) keeps the whitespace
 * before it on its line (just typed: more probably follows). `map` gives where an offset ends up.
 */
export function stripTrailing(text: string, keep = -1): { text: string; map: (pos: number) => number } {
  const cuts: [number, number][] = []; // [offset, length] removed
  const out = text.replace(/[ \t]+$/gm, (ws: string, at: number) => {
    const kept = keep >= at && keep <= at + ws.length ? keep - at : 0;
    if (kept < ws.length) cuts.push([at + kept, ws.length - kept]);
    return ws.slice(0, kept);
  });
  const map = (pos: number) => {
    let shift = 0;
    for (const [at, len] of cuts) {
      if (pos >= at + len) shift += len;
      else if (pos > at) shift += pos - at;
    }
    return pos - shift;
  };
  return { text: out, map };
}

// ------------------------------------------------------------------ classes

/** The last top-level `{ … }` of a declaration, if it closes the declaration (its own block). */
function ownBlock(text: string, from: number, end: number): { open: number; close: number } | null {
  let depth = 0;
  let open = -1;
  let last: { open: number; close: number } | null = null;
  for (let i = from; i < end; i++) {
    const c = text[i];
    if (c === '"') {
      const s = stringAt(text, i);
      if (s) i = s.end - 1;
    } else if (c === "/" && text[i + 1] === "/") {
      while (i < end && text[i] !== "\n") i++;
    } else if (c === "{") {
      if (depth++ === 0) open = i;
    } else if (c === "}" && depth > 0 && --depth === 0) last = { open, close: i };
  }
  return last && /^\s*$/.test(text.slice(last.close + 1, end)) ? last : null;
}

export const CLASS_NAME = /^[a-zA-Z_][a-zA-Z0-9_-]*$/;

/**
 * Add class `.name` to a declaration (head ends at `from`, declaration at `end`): after its last
 * class, else before its own block, else at its end. Nothing if it already has it.
 */
export function addClass(text: string, decl: { from: number; end: number; classes: { name: string; start: number; end: number }[] }, name: string): Edit[] {
  if (!CLASS_NAME.test(name) || decl.classes.some((c) => c.name === name)) return [];
  const last = decl.classes[decl.classes.length - 1];
  if (last) return [{ start: last.end, end: last.end, text: ` .${name}` }];
  const block = ownBlock(text, decl.from, decl.end);
  if (block) {
    const space = /\s/.test(text[block.open - 1] ?? "") ? "" : " ";
    return [{ start: block.open, end: block.open, text: `${space}.${name} ` }];
  }
  let at = decl.end;
  while (at > decl.from && /\s/.test(text[at - 1]!)) at--;
  return [{ start: at, end: at, text: ` .${name}` }];
}

/** Remove a class (`.name` as written) and the space before it. */
export function removeClass(text: string, cls: { start: number; end: number }): Edit[] {
  let start = cls.start;
  while (start > 0 && (text[start - 1] === " " || text[start - 1] === "\t")) start--;
  return [{ start, end: cls.end, text: "" }];
}

// ------------------------------------------------------------------ flags

const FLAG_WORDS = new Set(["human", "stacked", "variant", "reified", "structure", "marked", "stack", "return"]);
const SIDE_WORDS = new Set(["left", "right", "top", "bottom"]);

/**
 * The flags written in a declaration's head (after its id, among and after its labels, before
 * its classes and its own block), and where a new flag goes: after the last label or flag.
 */
export function flagsAt(text: string, from: number, end: number): { flags: { flag: string; start: number; end: number }[]; insertAt: number } {
  const flags: { flag: string; start: number; end: number }[] = [];
  let insertAt = from;
  const block = ownBlock(text, from, end);
  const stop = block ? block.open : end;
  let i = from;
  const word = (at: number) => /^[A-Za-z_][\w-]*/.exec(text.slice(at, stop))?.[0] ?? "";
  while (i < stop) {
    const c = text[i]!;
    if (/\s/.test(c)) i++;
    else if (c === "/" && text[i + 1] === "/") while (i < stop && text[i] !== "\n") i++;
    else if (c === '"') {
      const s = stringAt(text, i);
      i = s ? s.end : i + 1;
      insertAt = Math.max(insertAt, i);
    } else if (c === "{" || c === "(") {
      // A row's block or a place of a compact sequence: skip to its close.
      const close = c === "{" ? "}" : ")";
      let depth = 0;
      for (; i < stop; i++) {
        if (text[i] === '"') {
          const s = stringAt(text, i);
          if (s) i = s.end - 1;
        } else if (text[i] === c) depth++;
        else if (text[i] === close && --depth === 0) break;
      }
      i++;
    } else if (c === ".") break;
    else {
      const w = word(i);
      if (!w) {
        i++;
        continue;
      }
      let e = i + w.length;
      if (FLAG_WORDS.has(w)) {
        // `human left`: the side belongs to the flag.
        if (w === "human") {
          const m = /^[ \t]+([a-z]+)/.exec(text.slice(e, stop));
          if (m && SIDE_WORDS.has(m[1]!)) e += m[0].length;
        }
        flags.push({ flag: w, start: i, end: e });
        insertAt = Math.max(insertAt, e);
      }
      i = e;
    }
  }
  return { flags, insertAt };
}

/** Switch flag `flag` on or off in a declaration; `stack` and `return` exclude each other. */
export function setFlag(text: string, decl: { from: number; end: number }, flag: string, on: boolean): Edit[] {
  const { flags, insertAt } = flagsAt(text, decl.from, decl.end);
  const has = flags.find((f) => f.flag === flag);
  const cut = (f: { start: number; end: number }) => {
    let s = f.start;
    while (s > 0 && (text[s - 1] === " " || text[s - 1] === "\t")) s--;
    return { start: s, end: f.end, text: "" };
  };
  if (!on) return has ? [cut(has)] : [];
  if (has) return [];
  const other = flag === "stack" ? "return" : flag === "return" ? "stack" : null;
  const drop = flags.filter((f) => f.flag === other).map(cut);
  return [...drop, { start: insertAt, end: insertAt, text: ` ${flag}` }];
}

/**
 * A top-level `theme <name> [: <parent>] [{ … }]` line: where its name (and the built-in theme an
 * own theme starts from) is, and whether it has a block.
 */
export function themeLine(text: string): {
  name: string;
  parent: string | null;
  start: number;
  end: number;
  nameStart: number;
  nameEnd: number;
  parentStart: number;
  parentEnd: number;
  block: boolean;
} | null {
  const m = /^theme[ \t]+([A-Za-z_]\w*)(?:([ \t]*:[ \t]*)([A-Za-z_]\w*))?([^\n]*)$/m.exec(text);
  if (!m) return null;
  const nameStart = m.index + m[0].indexOf(m[1]!, 5);
  const nameEnd = nameStart + m[1]!.length;
  const parentStart = m[3] ? nameEnd + m[2]!.length : -1;
  return {
    name: m[1]!,
    parent: m[3] ?? null,
    start: m.index,
    end: m.index + m[0].length,
    nameStart,
    nameEnd,
    parentStart,
    parentEnd: m[3] ? parentStart + m[3].length : -1,
    block: /\{/.test(m[4]!),
  };
}

/**
 * Switch the diagram to the built-in theme `name`. An own theme (`theme corp: dark`) keeps its
 * name and block and starts from `name` instead; otherwise the theme in the `theme` line is
 * renamed (its block stays), the line is added under the header, or (for `default` without a
 * block) removed.
 */
export function setTheme(text: string, name: string): Edit[] {
  const line = themeLine(text);
  if (line?.parent) return line.parent === name ? [] : [{ start: line.parentStart, end: line.parentEnd, text: name }];
  if (line) {
    if (name === "default" && !line.block) {
      const end = text[line.end] === "\n" ? line.end + 1 : line.end;
      return [{ start: line.start, end, text: "" }];
    }
    return line.name === name ? [] : [{ start: line.nameStart, end: line.nameEnd, text: name }];
  }
  if (name === "default") return [];
  const header = /^[ \t]*diagram\b[^\n]*(\n|$)/m.exec(text);
  const at = header ? header.index + header[0].length : 0;
  const nl = header && !header[1] ? "\n" : "";
  return [{ start: at, end: at, text: `${nl}theme ${name}\n` }];
}
