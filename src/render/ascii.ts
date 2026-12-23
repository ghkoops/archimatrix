import { styleScopes } from "../model.js";
import type { Model, ModelNode } from "../model.js";
import { isAngular, isSmall, relationLabelSide, sequenceRows, type Box, type LayoutResult, type TableLayout } from "../layout/grid.js";
import type { Point, RoutedEdge } from "../layout/route.js";
import { resolveStyle, type Style, type Theme } from "./theme.js";
import type { RichLine } from "./rich.js";

/**
 * ASCII art output. The layout and routing are the ones of the SVG (computed with a
 * monospace measure, see `ASCII_MEASURE`), mapped onto a character grid:
 * one column = `SX` px, one row = `SY` px.
 */

export const SX = 7;
export const SY = 14;

/** Text width for the layout: one column per character, whatever the font size. */
export const ASCII_MEASURE = (text: string) => [...text].length * SX;

const LINE = new Set(["-", "|", "+"]);

class Grid {
  private cells = new Map<number, Map<number, string>>();
  /** Cells owned by node outlines: edges and labels don't overwrite them. */
  private fixed = new Set<string>();

  get(r: number, c: number): string {
    return this.cells.get(r)?.get(c) ?? " ";
  }
  set(r: number, c: number, ch: string, fixed = false) {
    let row = this.cells.get(r);
    if (!row) this.cells.set(r, (row = new Map()));
    row.set(c, ch);
    if (fixed) this.fixed.add(`${r},${c}`);
  }
  isFixed(r: number, c: number) {
    return this.fixed.has(`${r},${c}`);
  }
  text(r: number, c: number, s: string) {
    [...s].forEach((ch, i) => this.set(r, c + i, ch));
  }
  /** Text that leaves node outlines alone (edge labels, markers). */
  softText(r: number, c: number, s: string) {
    [...s].forEach((ch, i) => {
      if (!this.isFixed(r, c + i)) this.set(r, c + i, ch);
    });
  }
  toString(): string {
    if (!this.cells.size) return "";
    // Loops, not Math.min(...all cells): spreading a large diagram's cells overflows the
    // stack (Web Workers have a small one).
    let r0 = Infinity, r1 = -Infinity, c0 = Infinity;
    for (const [r, row] of this.cells) {
      r0 = Math.min(r0, r);
      r1 = Math.max(r1, r);
      for (const c of row.keys()) c0 = Math.min(c0, c);
    }
    const out: string[] = [];
    for (let r = r0; r <= r1; r++) {
      const row = this.cells.get(r);
      if (!row) {
        out.push("");
        continue;
      }
      let c1 = -Infinity;
      for (const c of row.keys()) c1 = Math.max(c1, c);
      let line = "";
      for (let c = c0; c <= c1; c++) line += row.get(c) ?? " ";
      out.push(line.trimEnd());
    }
    return out.join("\n") + "\n";
  }
}

const col = (x: number) => Math.round(x / SX);
const row = (y: number) => Math.round(y / SY);

/** Plain text of rich lines (Markdown markers dropped, bullets as "-"). */
function plain(lines: RichLine[]): string[] {
  return lines.map((l) => " ".repeat(Math.round(l.indent / SX)) + l.runs.map((r) => r.text).join("").replace(/^• /, "- "));
}

export function asciiArt(model: Model, layout: LayoutResult, routes: RoutedEdge[], theme: Theme): string {
  const g = new Grid();

  if (layout.title) g.text(row(layout.title.y) - 1, col(layout.title.x), layout.title.text.replace(/[*_`]/g, ""));

  // Outer nodes first, so nested ones draw over their parents' insides.
  const nodes = [...model.nodes.values()].sort((a, b) => a.depth - b.depth);
  for (const n of nodes) drawNode(g, n, layout, model);
  for (const e of layout.ellipses) {
    const [r, c] = [row(e.y), col(e.x)];
    const step = { horizontal: [0, 1], vertical: [1, 0], down: [1, 1], up: [-1, 1] }[e.dir];
    if (e.dir === "horizontal") g.text(r, c - 1, "...");
    else for (const k of [-1, 0, 1]) g.set(r + k * step[0]!, c + k * step[1]!, e.dir === "vertical" ? ":" : ".");
  }
  const er = model.type === "fmc-er";
  for (const r of routes) {
    const target = r.edge.partition !== undefined ? "partition" : "edge";
    const s = resolveStyle(theme, model.styles, target, r.edge.id, r.edge.classes, r.edge.attrs, styleScopes(model, r.edge.scope));
    if (er) drawErEdge(g, r, s, model, layout);
    else drawEdge(g, r, s);
  }
  return g.toString();
}

function drawNode(g: Grid, n: ModelNode, layout: LayoutResult, model: Model) {
  const b = layout.boxes.get(n.id);
  if (!b) return;
  if (isSmall(n)) return drawRelation(g, n, b, layout);
  if (n.kind === "lane") return drawLane(g, n, b, layout, model);
  // Storages, states, entity sets and places are rounded; agents and transitions angular.
  const storage = !isAngular(n);
  const dash = layout.styles.get(n.id)?.strokeDasharray ?? null;
  const dashed = dash === null ? n.flags.includes("variant") || n.flags.includes("structure") : dash !== "none";
  if (n.flags.includes("stacked")) outline(g, { ...b, x: b.x + SX, y: b.y - SY }, storage, dashed, true);
  // Start states (state diagrams): double line `=` for the inner outline.
  outline(g, b, storage, dashed, false, layout.styles.get(n.id)?.start === true);

  const [r0, c0, r1, c1] = [row(b.y), col(b.x), row(b.y + b.h), col(b.x + b.w)];
  const lines = plain(layout.labels.get(n.id) ?? []).filter((l, i, all) => l || all.length > 1);
  const human = n.humanSide !== null ? ["\\o/", " | ", "/ \\"] : [];
  const block = n.humanSide === "left" || n.humanSide === "right" ? lines : [...(n.humanSide === "bottom" ? [] : human), ...lines, ...(n.humanSide === "bottom" ? human : [])];
  const table = layout.tables.get(n.id);
  if (n.sequence && !n.children.length) return drawSequence(g, n, b, layout);

  // Label: compound nodes and tables put it at the top (or their label side), leaves in the middle.
  const inner = { r0: r0 + 1, r1: r1 - 1, c0: c0 + 2, c1: c1 - 2 };
  const s = layout.styles.get(n.id)!;
  const side = s.labelSide ?? (n.children.length || table ? "top" : "center");
  const align = s.labelAlign ?? (n.children.length && n.kind === "agent" ? "start" : "center");
  const width = Math.max(...block.map((l) => l.length), 0) + (n.humanSide === "left" || n.humanSide === "right" ? 4 : 0);
  const top =
    side === "top" ? inner.r0 :
    side === "bottom" ? inner.r1 - block.length + 1 :
    Math.round((inner.r0 + inner.r1 - block.length + 1) / 2);
  const leftOf = (w: number) =>
    side === "left" || (side !== "right" && align === "start") ? inner.c0 :
    side === "right" || align === "end" ? inner.c1 - w + 1 :
    Math.round((inner.c0 + inner.c1 - w + 1) / 2);
  const x = leftOf(width);
  if (n.humanSide === "left" || n.humanSide === "right") {
    const fx = n.humanSide === "left" ? x : x + width - 3;
    const tx = n.humanSide === "left" ? x + 4 : x;
    human.forEach((h, i) => g.text(top - 1 + i, fx, h));
    lines.forEach((l, i) => g.text(top + i, tx, l));
  } else {
    const share = align === "center" || side === "center" ? 0.5 : 0;
    const textShare = s.textAlign ? { left: 0, center: 0.5, right: 1 }[s.textAlign] : share;
    // `text-align` moves lines inside the text's own block; the figure stays.
    const textW = Math.max(...lines.map((l) => l.length), 0);
    const textX = Math.round((width - textW) * share);
    block.forEach((l, i) => {
      const own = s.textAlign !== null && lines.includes(l);
      g.text(top + i, x + (own ? textX + Math.round((textW - l.length) * textShare) : Math.round((width - l.length) / 2) * (share ? 1 : 0)), l);
    });
  }
  if (table) drawTable(g, table);
}

/** Compact sequence: one box, one row per transition, `-` between them (positions as in the SVG). */
function drawSequence(g: Grid, n: ModelNode, b: Box, layout: LayoutResult) {
  const s = layout.styles.get(n.id)!;
  const [c0, c1] = [col(b.x), col(b.x + b.w)];
  const rows = sequenceRows(n, Infinity, s, ASCII_MEASURE);
  const k = b.h / (rows.reduce((a, r) => a + r.h, 0) || 1);
  let y = b.y;
  rows.forEach((r, i) => {
    const h = r.h * k;
    if (i > 0) for (let c = c0 + 1; c < c1; c++) g.set(row(y), c, "-", true);
    const text = r.dots ? [":"] : plain(r.lines);
    const top = Math.round((row(y) + row(y + h)) / 2 - (text.length - 1) / 2);
    text.forEach((t, j) => g.text(top + j, Math.round((c0 + c1 - t.length + 1) / 2), t));
    y += h;
  });
}

/** Petri net lane: its name, and `:` dividers to the next lane on the right and below. */
function drawLane(g: Grid, n: ModelNode, b: Box, layout: LayoutResult, model: Model) {
  g.text(row(b.y) + 1, col(b.x) + 2, (n.label || "").replace(/[*_`]/g, ""));
  const siblings = (n.parent?.children ?? model.children).filter((c) => c.kind === "lane" && c !== n);
  const boxes = siblings.map((c) => layout.boxes.get(c.id)).filter((x): x is Box => !!x);
  const right = boxes.filter((o) => o.x >= b.x + b.w && Math.min(b.y + b.h, o.y + o.h) > Math.max(b.y, o.y)).sort((p, q) => p.x - q.x)[0];
  if (right) {
    const c = col((b.x + b.w + right.x) / 2);
    for (let r = row(Math.min(b.y, right.y)); r <= row(Math.max(b.y + b.h, right.y + right.h)); r++) g.set(r, c, ":");
  }
  const below = boxes.filter((o) => o.y >= b.y + b.h && Math.min(b.x + b.w, o.x + o.w) > Math.max(b.x, o.x)).sort((p, q) => p.y - q.y)[0];
  if (below) {
    const r = row((b.y + b.h + below.y) / 2);
    for (let c = col(Math.min(b.x, below.x)); c <= col(Math.max(b.x + b.w, below.x + below.w)); c++) g.set(r, c, "-");
  }
}

/** Small nodes: relation `[ ]`, place `( )` / `(*)` / `(S)` / `(R)`, NOP `[=]`, shared channel `(O)`; label beside it. */
function drawRelation(g: Grid, n: ModelNode, b: Box, layout: LayoutResult) {
  const [r, c] = [row(b.y + b.h / 2), col(b.x + b.w / 2)];
  const glyph =
    n.kind === "nop" ? "[=]" :
    n.kind === "channel" ? "(O)" :
    n.kind === "place" ? (n.flags.includes("marked") ? "(*)" : n.flags.includes("stack") ? "(S)" : n.flags.includes("return") ? "(R)" : "( )") :
    "[ ]";
  [...glyph].forEach((ch, i) => g.set(r, c - 1 + i, ch, true));
  const lines = plain(layout.labels.get(n.id) ?? []).filter(Boolean);
  if (!lines.length) return;
  const side = relationLabelSide(layout.styles.get(n.id)!);
  const top = side === "top" ? r - lines.length : side === "bottom" ? r + 1 : r - Math.floor((lines.length - 1) / 2);
  lines.forEach((l, i) => {
    const x = side === "left" ? c - 3 - l.length : side === "right" ? c + 3 : c - Math.floor(l.length / 2);
    g.text(top + i, x, l);
  });
}

/** ER arcs: relation square `[ ]` / `[>]` / `[=]` on binary relations, `<` etc. for partition triangles. */
function drawErEdge(g: Grid, route: RoutedEdge, s: Style, model: Model, layout: LayoutResult) {
  const pts = route.points.map((p) => ({ r: row(p.y), c: col(p.x) }));
  const put = (r: number, c: number, ch: string) => {
    if (g.isFixed(r, c)) return;
    const cur = g.get(r, c);
    if (LINE.has(cur) && cur !== ch && ch !== "+") g.set(r, c, "+");
    else if (cur === " " || LINE.has(cur)) g.set(r, c, ch);
  };
  for (let i = 0; i + 1 < pts.length; i++) {
    const [a, b] = [pts[i]!, pts[i + 1]!];
    if (a.r === b.r) for (let c = Math.min(a.c, b.c); c <= Math.max(a.c, b.c); c++) put(a.r, c, "-");
    else for (let r = Math.min(a.r, b.r); r <= Math.max(a.r, b.r); r++) put(r, a.c, "|");
  }
  for (let i = 1; i + 1 < pts.length; i++) if (!g.isFixed(pts[i]!.r, pts[i]!.c)) g.set(pts[i]!.r, pts[i]!.c, "+");
  const { edge } = route;
  if (edge.partition !== undefined) {
    const p = layout.partitions.find((x) => x.index === edge.partition);
    if (p) {
      const tip = { right: "<", left: ">", bottom: "^", top: "v" }[p.side];
      const [tr, tc] = [row(p.box.y + p.box.h / 2), col(p.box.x + p.box.w / 2)];
      // The stem: from the triangle back to the entity set.
      const back = { right: [0, -1], left: [0, 1], bottom: [-1, 0], top: [1, 0] }[p.side];
      for (let r = tr + back[0]!, c = tc + back[1]!; ; r += back[0]!, c += back[1]!) {
        if (g.isFixed(r, c) || Math.abs(r - tr) > 20 || Math.abs(c - tc) > 40) break;
        g.set(r, c, back[0] ? "|" : "-", true);
      }
      g.set(tr, tc, tip, true);
    }
    return;
  }
  const relation = (id: string) => model.nodes.get(id)?.kind === "relation";
  const { p, dir } = route.anchor;
  const [ar, ac] = [row(p.y), col(p.x)];
  const horizontal = Math.abs(dir.x) > 0.5;
  if (!((relation(edge.from.id) || relation(edge.to.id)) && edge.op === "--")) {
    const fwd = horizontal ? (dir.x > 0 ? ">" : "<") : dir.y > 0 ? "v" : "^";
    const back = { ">": "<", "<": ">", v: "^", "^": "v" }[fwd]!;
    const mid = edge.op === "->" ? fwd : edge.op === "<-" ? back : edge.op === "<->" ? "=" : " ";
    g.softText(ar, ac - 1, `[${mid}]`);
  }
  if (edge.label) {
    const l = edge.label.replace(/[*_`]/g, "").replace(/\n/g, " ");
    if (horizontal) g.softText(ar - 1, ac - Math.floor(l.length / 2), l);
    else g.softText(ar, ac + 3, l);
  }
  // Cardinality / role at the ends.
  const end = (at: { r: number; c: number }, next: { r: number; c: number }, text: string) => {
    if (!text) return;
    if (at.c === next.c) g.softText(at.r + (next.r > at.r ? 1 : -1), at.c + 2, text);
    else g.softText(at.r - 1, next.c > at.c ? at.c + 2 : at.c - 1 - text.length, text);
  };
  end(pts[0]!, pts[1]!, [s.cardFrom, s.roleFrom].filter(Boolean).join(" "));
  end(pts[pts.length - 1]!, pts[pts.length - 2]!, [s.cardTo, s.roleTo].filter(Boolean).join(" "));
}

/** Box outline: agents `+-+ |`, storages `.-. ( ) '-'`; dashed for variants, `=` for start states. */
function outline(g: Grid, b: Box, storage: boolean, dashed: boolean, behind: boolean, double = false) {
  const [r0, c0, r1, c1] = [row(b.y), col(b.x), row(b.y + b.h), col(b.x + b.w)];
  const set = (r: number, c: number, ch: string) => {
    // The stacked copy only shows where the main box doesn't cover it.
    if (behind && g.get(r, c) !== " ") return;
    g.set(r, c, ch, true);
  };
  for (let c = c0 + 1; c < c1; c++) {
    const ch = dashed && (c - c0) % 2 === 0 ? " " : double ? "=" : "-";
    set(r0, c, ch);
    set(r1, c, ch);
  }
  for (let r = r0 + 1; r < r1; r++) {
    // Storages: rounded sides, "( )" when short, "/ | \" when tall.
    let [l, rt] = ["|", "|"];
    if (dashed) [l, rt] = [":", ":"];
    else if (storage && r1 - r0 <= 4) [l, rt] = ["(", ")"];
    else if (storage && r === r0 + 1) [l, rt] = ["/", "\\"];
    else if (storage && r === r1 - 1) [l, rt] = ["\\", "/"];
    set(r, c0, l);
    set(r, c1, rt);
  }
  set(r0, c0, storage ? "." : "+");
  set(r0, c1, storage ? "." : "+");
  set(r1, c0, storage ? "'" : "+");
  set(r1, c1, storage ? "'" : "+");
  if (!behind) {
    // Clear the inside of the main box (covers the stacked copy and parent lines).
    for (let r = r0 + 1; r < r1; r++) for (let c = c0 + 1; c < c1; c++) if (!g.isFixed(r, c)) g.set(r, c, " ");
  }
}

function drawTable(g: Grid, t: TableLayout) {
  const rows = [...(t.header ? [t.header] : []), ...t.rows].map((r) => r.map((cell) => plain(cell).join(" ")));
  const widths = t.colW.map((_, c) => Math.max(1, ...rows.map((r) => (r[c] ?? "").length)));
  const sep = "+" + widths.map((w) => "-".repeat(w + 2)).join("+") + "+";
  const line = (cells: string[]) =>
    "|" +
    widths
      .map((w, c) => {
        const v = cells[c] ?? "";
        const a = t.align[c];
        const pad = w - v.length;
        const left = a === "right" ? pad : a === "center" ? Math.floor(pad / 2) : 0;
        return " " + " ".repeat(left) + v + " ".repeat(pad - left) + " ";
      })
      .join("|") +
    "|";
  const out = [sep, ...(t.header ? [line(rows[0]!), sep] : []), ...rows.slice(t.header ? 1 : 0).map(line), sep];
  const r0 = row(t.box.y + t.box.h / 2) - Math.floor(out.length / 2);
  const c0 = col(t.box.x + t.box.w / 2) - Math.floor(sep.length / 2);
  out.forEach((l, i) => g.text(r0 + i, c0, l));
}

function drawEdge(g: Grid, route: RoutedEdge, s: Style) {
  const pts = route.points.map((p) => ({ r: row(p.y), c: col(p.x) }));
  const put = (r: number, c: number, ch: string) => {
    if (g.isFixed(r, c)) return;
    const cur = g.get(r, c);
    // Crossing lines meet in a "+".
    if (LINE.has(cur) && cur !== ch && ch !== "+") g.set(r, c, "+");
    else if (cur === " " || LINE.has(cur)) g.set(r, c, ch);
  };
  for (let i = 0; i + 1 < pts.length; i++) {
    const [a, b] = [pts[i]!, pts[i + 1]!];
    if (a.r === b.r) for (let c = Math.min(a.c, b.c); c <= Math.max(a.c, b.c); c++) put(a.r, c, "-");
    else for (let r = Math.min(a.r, b.r); r <= Math.max(a.r, b.r); r++) put(r, a.c, "|");
  }
  for (let i = 1; i + 1 < pts.length; i++) if (!g.isFixed(pts[i]!.r, pts[i]!.c)) g.set(pts[i]!.r, pts[i]!.c, "+");

  // Arrowheads on the cell next to the node outline.
  const head = (end: { r: number; c: number }, prev: { r: number; c: number }) => {
    const dr = Math.sign(end.r - prev.r);
    const dc = Math.sign(end.c - prev.c);
    let [r, c] = [end.r, end.c];
    while (g.isFixed(r, c) && (r !== prev.r || c !== prev.c)) [r, c] = [r - dr, c - dc];
    g.set(r, c, dr < 0 ? "^" : dr > 0 ? "v" : dc < 0 ? "<" : ">");
  };
  const op = route.edge.op;
  const n = pts.length;
  if (op === "->" || op === "<->") head(pts[n - 1]!, pts[n - 2]!);
  if (op === "<-" || op === "<->") head(pts[0]!, pts[1]!);

  const { p, dir } = route.anchor;
  const [ar, ac] = [row(p.y), col(p.x)];
  const horizontal = Math.abs(dir.x) > 0.5;
  if (op === "-o-" || op === "-R>") g.set(ar, ac, "O");
  if (op === "-R>") {
    const arrow = Math.abs(dir.x) > 0.5 ? (dir.x > 0 ? ">" : "<") : dir.y > 0 ? "v" : "^";
    if (horizontal) g.softText(ar - 1, ac - 1, "R" + arrow);
    else g.softText(ar, ac + 2, "R" + arrow);
  }
  const label = route.edge.label;
  if (!label) return;
  const lines = label.split("\n").map((l) => l.replace(/[*_`]/g, "").trim());
  // Default: below horizontal lines, left of vertical ones (outside loops and pairs); `label:` picks the side.
  const hint = route.labelSide;
  const hinted = hint ? (Math.abs(hint.y) > 0.5 ? (hint.y < 0 ? "top" : "bottom") : hint.x < 0 ? "left" : "right") : null;
  const side = s.labelSide ?? hinted ?? (horizontal ? "bottom" : "left");
  const w = Math.max(...lines.map((l) => l.length));
  const pad = op === "-o-" || op === "-R>" ? 2 : 1;
  lines.forEach((l, i) => {
    if (side === "top" || side === "bottom" || (side === "center" && horizontal)) {
      const r = side === "top" ? ar - (op === "-R>" ? 1 : 0) - lines.length + i : side === "center" ? ar + i : ar + 1 + i;
      g.softText(r, ac - Math.floor(l.length / 2), l);
    } else {
      const r = ar - Math.floor((lines.length - 1) / 2) + i;
      g.softText(r, side === "left" ? ac - pad - w + (w - l.length) : ac + pad + (op === "-R>" ? 2 : 0), l);
    }
  });
}

export type { Point };
