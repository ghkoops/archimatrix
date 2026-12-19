import type { SizingProp } from "../syntax/ast.js";
import { error, warning, type Diagnostic } from "../diagnostics.js";
import { layoutChildren, layoutScope, partitionId, relationParticipants, type Model, type ModelNode, type ModelTable, type Scope, styleScopes } from "../model.js";
import { resolveMatrix, type EllipsisDir, type Matrix } from "./matrix.js";
import { buildShape, type Shape } from "./shape.js";
import { estimateTextWidth, type MeasureText } from "../render/text.js";
import { lineWidth, wrapRich, type RichLine } from "../render/rich.js";
import {
  applyAttrs,
  defaultTheme,
  resolveStyle,
  type AlignSide,
  type IconPosition,
  type LabelAlign,
  type LabelSide,
  type Style,
  type Theme,
} from "../render/theme.js";

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LayoutOptions {
  theme?: Theme;
  measureText?: MeasureText;
}

export interface LayoutResult {
  width: number;
  height: number;
  boxes: Map<string, Box>;
  /** Resolved style per node id. */
  styles: Map<string, Style>;
  /** Wrapped label lines per node id. */
  labels: Map<string, RichLine[]>;
  /**
   * Effective corner radius per (rectangular) node: `corner-radius` if set (capped at a pill),
   * else storages are pills (compound ones: as round as the children allow), agents angular.
   */
  radii: Map<string, number>;
  /** Outlines of nodes spanning a non-rectangular set of cells (L, T, U, ...). */
  shapes: Map<string, Shape>;
  /** Centerlines of grid gaps and paddings; preferred routing lanes. */
  lanes: { x: number[]; y: number[] };
  /** Label areas of compound nodes; edges avoid them. */
  headers: Box[];
  /** Tables inside storages. */
  tables: Map<string, TableLayout>;
  /**
   * ER relation symbols (rectangle/square of relation nodes): where it sits, its kind (`--` n:m,
   * `->` 1:n, `<->` 1:1) and direction. Reified relations: also where their qualifier goes
   * (`labelY`, center); their own arcs attach to the symbol, not the circle.
   */
  symbols: Map<string, { box: Box; op: "--" | "->" | "<->"; dir: { x: number; y: number }; labelY: number }>;
  /**
   * ER partition triangles on the entity set's `side`, flat side facing away; the tip is `stem`
   * px away from the entity set, joined to it by a line.
   */
  partitions: { index: number; side: "top" | "bottom" | "left" | "right"; box: Box; stem: number }[];
  /** Centers of `...` cells. */
  ellipses: { x: number; y: number; dir: EllipsisDir }[];
  /** Null without a title or with `style title { display: none }`. */
  title: { text: string; x: number; y: number; fontSize: number; style: Style } | null;
  /**
   * Track geometry of every scope's matrix (key: the scope node's id, null for the diagram):
   * column left edges and widths, row top edges and heights, and the scope's gaps. For editors.
   */
  grids: Map<string | null, ScopeGrid>;
}

export interface ScopeGrid {
  x: number[];
  w: number[];
  y: number[];
  h: number[];
  gapX: number;
  gapY: number;
  /** The scope's content box (inside its padding). */
  box: Box;
}

interface Sizing {
  cellW: number;
  cellH: number;
  gapX: number;
  gapY: number;
  columns: number[];
  rows: number[];
  padding: number;
}

interface Tracks {
  matrix: Matrix;
  colW: number[];
  rowH: number[];
  /** Tracks of only `...` cells: they keep their size when the scope grows. */
  dotCols: boolean[];
  dotRows: boolean[];
  sizing: Sizing;
  /** Extra room before each row (beyond the gap or padding): group lane titles. */
  gapBefore: number[];
  /** Cell ranges (inclusive) of the group lanes in this scope. */
  laneCells: Map<string, { r0: number; r1: number; c0: number; c1: number }>;
  width: number;
  height: number;
}

export const DEFAULTS = {
  /** Space between a group lane's title and its first row. */
  laneTitleGap: 4,
  cellW: 140,
  cellH: 70,
  /** Default size of a column/row holding only `...` (and `.`) cells. */
  ellipsisTrack: 20,
  gapX: 60,
  gapY: 50,
  rootPadding: 24,
  nestedPadding: 16,
  /** Gap between the human figure and the label. */
  figureGapX: 8,
  figureGapY: 6,
  /** Offset of the stacked copy behind a stacked node (drawn into the gap, up-right). */
  stack: 6,
  labelPadX: 12,
  labelPadY: 10,
  lineHeight: 1.25,
  /** Corner radius of states with sub-states. */
  stateRadius: 16,
};

/** Drawn as a circle: states/entity sets with `shape: circle` (not with children), reified relations. */
export function isCircle(n: ModelNode, s: Style): boolean {
  if (n.kind === "relation") return n.flags.includes("reified");
  return (n.kind === "state" || n.kind === "entity") && s.shape === "circle" && !n.children.length;
}

/** List marker in labels: ER attributes are written `- A1`. */
export const bulletOf = (n: ModelNode) => (n.kind === "entity" ? "- " : "• ");

/**
 * ER relation symbol: a rectangle `along` × `across`, long side along the arc (on arcs), or
 * turned like its arrow (relation nodes, also inside reified relations). A relation node's
 * cell reserves `size` × `size`, room for either orientation.
 */
export const RELATION = { size: 28, along: 28, across: 16, gap: 6 };

/** A plain (not reified) relation node: just the square, its qualifier beside it. */
export const isRelationSquare = (n: ModelNode) => n.kind === "relation" && !n.flags.includes("reified");

/** Shared channels of block diagrams (`channel` nodes): a circle as big as an edge's channel. */
export const CHANNEL = { size: 16 };

/** A port as an empty box: the point `pct` percent along `side` of `b` (left→right, top→bottom). */
function portPoint(b: Box, side: "top" | "bottom" | "left" | "right", pct: number): Box {
  const f = Math.min(100, Math.max(0, pct)) / 100;
  if (side === "top" || side === "bottom") return { x: b.x + b.w * f, y: side === "top" ? b.y : b.y + b.h, w: 0, h: 0 };
  return { x: side === "left" ? b.x : b.x + b.w, y: b.y + b.h * f, w: 0, h: 0 };
}

/** Petri net places and NOPs. */
export const PETRI = { place: 16, bigPlace: 26, nopW: 28, nopH: 8, seqPad: 5, dotsRow: 14, minTransition: 60, seqArc: 14 };

/**
 * Small fixed-size nodes, centered in their cell, label beside them (right by default):
 * relation squares, Petri net places (not subnets), NOPs and shared channels.
 */
export function isSmall(n: ModelNode): boolean {
  return isRelationSquare(n) || n.kind === "nop" || n.kind === "channel" || (n.kind === "place" && !n.children.length);
}

/**
 * A NOP's bar stands upright (`shape: vertical`), or by default when more of its arcs name a
 * left / right side than a top / bottom one (the bar lies across the flow).
 */
export function nopVertical(n: ModelNode, s: Style, model: Model | null): boolean {
  if (s.nopShape) return s.nopShape === "vertical";
  let across = 0;
  let along = 0;
  for (const e of model?.edges ?? []) {
    for (const end of [e.from, e.to]) {
      if (end.id !== n.id || !end.side) continue;
      if (end.side === "left" || end.side === "right") across++;
      else along++;
    }
  }
  return across > along;
}

/** Size of a small node. */
export function smallSize(n: ModelNode, s: Style, model: Model | null = null): { w: number; h: number } {
  if (n.kind === "nop") return nopVertical(n, s, model) ? { w: PETRI.nopH, h: PETRI.nopW } : { w: PETRI.nopW, h: PETRI.nopH };
  if (n.kind === "channel") return { w: CHANNEL.size, h: CHANNEL.size };
  if (n.kind === "place") {
    const d = s.capacity !== null ? PETRI.bigPlace : PETRI.place;
    return { w: d, h: d };
  }
  return { w: RELATION.size, h: RELATION.size };
}

/** Angular nodes (corner radius 0): agents, transitions, NOPs, lanes. */
export const isAngular = (n: ModelNode) => n.kind === "agent" || n.kind === "transition" || n.kind === "nop" || n.kind === "lane";

/** A row of a compact sequence: a transition (wrapped text), a ⋮ row ("..."), or a place between two transitions. */
/** `icon`: the style of a row with an icon or picture (beside its text), null for the others. */
export type SequenceRow = { lines: RichLine[]; h: number; dots: boolean; place: { marked: boolean } | null; icon: Style | null };

/** Attributes a label's own block may set in a compact sequence (`"T1" { icon: download }`). */
export const LABEL_ATTRS = new Set(["icon", "image", "icon-position", "icon-size", "icon-color"]);

/**
 * Rows of a compact sequence (T1, T2, …): wrapped text and minimum height of each. A label's own
 * block (`"T1" { icon: download }`) gives its row an icon; the node's icon goes with the last
 * label (its block follows it). An icon adds its room to its row.
 */
export function sequenceRows(n: ModelNode, width: number, s: Style, measure: MeasureText): SequenceRow[] {
  const items = n.sequence ?? [];
  const labels = items.filter((l) => typeof l === "string").length;
  const plain = { ...s, icon: null, image: null };
  let li = -1;
  return items.map((l) => {
    // A place: an arc down to it, the circle, an arc down to the next transition.
    if (typeof l !== "string") return { lines: [], h: PETRI.place + PETRI.seqArc * 2, dots: false, place: { marked: l.marked }, icon: null };
    li++;
    if (l.trim() === "...") return { lines: [], h: PETRI.dotsRow, dots: true, place: null, icon: null };
    const own = n.labelAttrs?.[li] ?? null;
    const rs = li === labels - 1 ? (own ? applyAttrs(s, own) : s) : own ? applyAttrs(plain, own) : null;
    const ic = rs ? iconRoom(rs, true) : null;
    const across = ic && (ic.side === "left" || ic.side === "right") ? ic.extra : 0;
    const lines = wrapRich(l, width - across, s, measure);
    let h = lines.length * s.fontSize * DEFAULTS.lineHeight;
    if (ic) h = across ? Math.max(h, ic.size) : h + ic.extra;
    return { lines, h: h + PETRI.seqPad * 2, dots: false, place: null, icon: rs && nodeIcon(rs) ? rs : null };
  });
}

/** Rows of a compact sequence spread over its box (`box`: each row's part of it). */
export function sequenceLayout(n: ModelNode, box: Box, s: Style, measure: MeasureText): (SequenceRow & { box: Box })[] {
  const rows = sequenceRows(n, box.w - DEFAULTS.labelPadX * 2, s, measure);
  const k = box.h / (rows.reduce((a, r) => a + r.h, 0) || 1);
  let y = box.y;
  return rows.map((r) => {
    const b = { x: box.x, y, w: box.w, h: r.h * k };
    y += b.h;
    return { ...r, box: b };
  });
}

/** Side of a relation square its qualifier goes on (default: right). */
export function relationLabelSide(s: Style): "top" | "bottom" | "left" | "right" {
  return s.labelSide === null || s.labelSide === "center" ? "right" : s.labelSide;
}

/** Top-left corner of a `bw`×`bh` label block beside a relation square. */
export function relationLabelAt(box: Box, side: "top" | "bottom" | "left" | "right", bw: number, bh: number): { x: number; y: number } {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const g = RELATION.gap;
  switch (side) {
    case "top":
      return { x: cx - bw / 2, y: box.y - g - bh };
    case "bottom":
      return { x: cx - bw / 2, y: box.y + box.h + g };
    case "left":
      return { x: box.x - g - bw, y: cy - bh / 2 };
    case "right":
      return { x: box.x + box.w + g, y: cy - bh / 2 };
  }
}

/**
 * ER partition triangle (after the FMC reference sheet: a tall, flat triangle whose flat side
 * spans the parts, joined to the entity set by a short line, `stemRatio` of its depth): its flat side is at least `minScale` times the entity set's side and grows
 * to reach the parts (up to `maxScale` times); depth `depthRatio` of the width, within
 * `minDepth`..`maxDepth`.
 */
export const PARTITION = { minScale: 1.3, maxScale: 2, depthRatio: 0.18, minDepth: 14, maxDepth: 36, minWidth: 40, pad: 16, stemRatio: 1.1 };

/** Start states: distance of the inner outline from the outer one. */
export const START_INSET = 4;

/** Corner radius of a storage box: a pill (half the shorter side). */
export function storageRadius(box: Box): number {
  return Math.min(box.w, box.h) / 2;
}

/**
 * Largest corner radius (up to a pill) for which every child box stays inside the rounded
 * outline with some clearance. A child corner at distances dx, dy from a box corner stays
 * inside a corner arc of radius r when (r - dx)² + (r - dy)² ≤ r², i.e. r ≤ dx + dy + √(2·dx·dy).
 */
export function fittingRadius(box: Box, children: Box[]): number {
  const clearance = 6;
  let r = storageRadius(box);
  for (const c of children) {
    const insets = [
      [c.x - box.x, c.y - box.y],
      [box.x + box.w - (c.x + c.w), c.y - box.y],
      [c.x - box.x, box.y + box.h - (c.y + c.h)],
      [box.x + box.w - (c.x + c.w), box.y + box.h - (c.y + c.h)],
    ] as const;
    for (const [ix, iy] of insets) {
      const dx = Math.max(0, ix - clearance);
      const dy = Math.max(0, iy - clearance);
      r = Math.min(r, dx + dy + Math.sqrt(2 * dx * dy));
    }
  }
  return r;
}

/** A storage's table, positioned. Cells are rich text lines, ready to draw. */
export interface TableLayout {
  box: Box;
  colW: number[];
  /** Height of each row, header first (if any). */
  rowH: number[];
  header: RichLine[][] | null;
  rows: RichLine[][][];
  align: ("left" | "center" | "right" | null)[];
  /** Text style of the cells (node style, slightly smaller font). */
  style: Style;
}

const TABLE = { padX: 6, padY: 3, fontDelta: -2, minFont: 8, margin: 14 };

/** Size a table: columns as wide as their widest cell, rows as tall as their tallest. */
export function measureTable(t: ModelTable, s: Style, measure: MeasureText): Omit<TableLayout, "box"> & { w: number; h: number } {
  const style = { ...s, fontSize: Math.max(TABLE.minFont, s.fontSize + TABLE.fontDelta) };
  const cell = (text: string) => wrapRich(text, Infinity, style, measure);
  const header = t.header ? t.header.map((c) => cell(c).map((l) => ({ ...l, runs: l.runs.map((r) => ({ ...r, bold: true })) }))) : null;
  const rows = t.rows.map((r) => r.map(cell));
  const all = [...(header ? [header] : []), ...rows];
  const colW = Array.from(
    { length: t.columns },
    (_, c) => Math.max(0, ...all.map((r) => Math.max(0, ...(r[c] ?? []).map((l) => lineWidth(l, style, measure))))) + TABLE.padX * 2,
  );
  const rowH = all.map((r) => Math.max(1, ...r.map((c) => c.length)) * style.fontSize * DEFAULTS.lineHeight + TABLE.padY * 2);
  const w = colW.reduce((a, b) => a + b, 0);
  const h = rowH.reduce((a, b) => a + b, 0);
  return { colW, rowH, header, rows, align: t.align, style, w, h };
}

export interface LabelPlacement {
  side: LabelSide;
  align: LabelAlign;
}

/**
 * Effective label position: style, else compound agent `top start`, compound storage and
 * storage with a table `top center`, leaf `center`.
 */
export function labelPlacement(n: ModelNode, s: Style): LabelPlacement {
  // `center` makes no sense next to a table: it goes on top.
  if (s.labelSide && !(n.table && s.labelSide === "center")) return { side: s.labelSide, align: s.labelAlign ?? "center" };
  if (n.table) return { side: "top", align: s.labelAlign ?? "center" };
  if (!n.children.length) return { side: "center", align: "center" };
  // Rounded compounds (storages, states): centered between the rounded ends.
  // Agents, Petri subnets and lanes: top left; rounded compounds: top center.
  const left = n.kind === "agent" || n.kind === "transition" || n.kind === "place" || n.kind === "lane";
  return { side: "top", align: left ? "start" : "center" };
}

/** Icons and pictures in nodes: default sizes, gap to the label, inset from the outline. */
export const ICON = { size: 24, imageSize: 32, gap: 6, inset: 8 };

/** A node's icon or picture: its size and where it goes (null: the node has none). */
export function nodeIcon(s: Style): { size: number; pos: IconPosition } | null {
  if (!s.icon && !s.image) return null;
  return { size: s.iconSize ?? (s.icon ? ICON.size : ICON.imageSize), pos: s.iconPosition };
}

/**
 * Room an icon next to the label adds to the label block: `w` / `h` extra, and the minimum
 * size of the block on the other axis. No gap when there is no text.
 */
function iconRoom(s: Style, hasText: boolean): { side: "top" | "bottom" | "left" | "right"; size: number; extra: number } | null {
  const ic = nodeIcon(s);
  if (!ic || ic.pos.kind !== "beside") return null;
  return { side: ic.pos.side, size: ic.size, extra: ic.size + (hasText ? ICON.gap : 0) };
}

/** Size of the label block: text lines plus the human figure and an icon next to them. */
export function labelBlock(
  n: ModelNode,
  lines: RichLine[],
  s: Style,
  measure: MeasureText,
): { bw: number; bh: number; tw: number; th: number } {
  const th = lines.length * s.fontSize * DEFAULTS.lineHeight;
  const tw = Math.max(0, ...lines.map((l) => lineWidth(l, s, measure)));
  const f = figure(s);
  const beside = n.humanSide === "left" || n.humanSide === "right";
  let bw = beside ? tw + f.besideW : n.humanSide ? Math.max(tw, f.w) : tw;
  let bh = beside ? Math.max(th, f.h) : th + (n.humanSide ? f.aboveH : 0);
  const ic = iconRoom(s, lines.length > 0 || n.humanSide !== null);
  if (ic?.side === "top" || ic?.side === "bottom") [bw, bh] = [Math.max(bw, ic.size), bh + ic.extra];
  else if (ic) [bw, bh] = [bw + ic.extra, Math.max(bh, ic.size)];
  return { bw, bh, tw, th };
}

/**
 * The part of a label block (top-left `at`, `bw`×`bh`) left for the text (and human figure)
 * once an icon next to the label has taken its side.
 */
export function labelTextArea(n: ModelNode, lines: RichLine[], s: Style, at: { x: number; y: number }, bw: number, bh: number): Box {
  const ic = iconRoom(s, lines.length > 0 || n.humanSide !== null);
  const b = { x: at.x, y: at.y, w: bw, h: bh };
  if (!ic) return b;
  if (ic.side === "top") return { ...b, y: b.y + ic.extra, h: b.h - ic.extra };
  if (ic.side === "bottom") return { ...b, h: b.h - ic.extra };
  if (ic.side === "left") return { ...b, x: b.x + ic.extra, w: b.w - ic.extra };
  return { ...b, w: b.w - ic.extra };
}

/** Center of a node's label text when the label sits in the middle of `box` (circles, transitions). */
export function centeredText(n: ModelNode, lines: RichLine[], s: Style, box: Box, measure: MeasureText): { x: number; y: number } {
  const { bw, bh } = labelBlock(n, lines, s, measure);
  const a = labelTextArea(n, lines, s, placeLabel(box, { side: "center", align: "center" }, bw, bh), bw, bh);
  return { x: a.x + a.w / 2, y: a.y + a.h / 2 };
}

/**
 * Where a node's icon or picture goes: next to its label block (placed in `box` the way the
 * renderers place labels), or at a spot inside `box` (circles: inside the inscribed square).
 */
export function iconBox(n: ModelNode, s: Style, box: Box, lines: RichLine[], measure: MeasureText, circle: boolean): Box | null {
  const ic = nodeIcon(s);
  if (!ic) return null;
  const size = ic.size;
  if (ic.pos.kind === "inside") {
    const inner = circle ? { x: box.x + box.w * 0.1465, y: box.y + box.h * 0.1465, w: box.w * 0.707, h: box.h * 0.707 } : box;
    const pad = circle ? 0 : ICON.inset;
    const x = ic.pos.h === "left" ? inner.x + pad : ic.pos.h === "right" ? inner.x + inner.w - pad - size : inner.x + (inner.w - size) / 2;
    const y = ic.pos.v === "top" ? inner.y + pad : ic.pos.v === "bottom" ? inner.y + inner.h - pad - size : inner.y + (inner.h - size) / 2;
    return { x, y, w: size, h: size };
  }
  const pl = circle ? { side: "center" as const, align: "center" as const } : labelPlacement(n, s);
  const { bw, bh } = labelBlock(n, lines, s, measure);
  const at = placeLabel(box, pl, bw, bh);
  const alongX = pl.align === "start" ? at.x : pl.align === "end" ? at.x + bw - size : at.x + (bw - size) / 2;
  switch (ic.pos.side) {
    case "top":
      return { x: alongX, y: at.y, w: size, h: size };
    case "bottom":
      return { x: alongX, y: at.y + bh - size, w: size, h: size };
    case "left":
      return { x: at.x, y: at.y + (bh - size) / 2, w: size, h: size };
    case "right":
      return { x: at.x + bw - size, y: at.y + (bh - size) / 2, w: size, h: size };
  }
}

/** Top-left corner of a `bw`×`bh` label block placed in `box` (padding included). */
export function placeLabel(box: Box, p: LabelPlacement, bw: number, bh: number): { x: number; y: number } {
  const px = DEFAULTS.labelPadX;
  const py = DEFAULTS.labelPadY;
  const along = (start: number, size: number, block: number, pad: number) =>
    p.align === "start" ? start + pad : p.align === "end" ? start + size - pad - block : start + (size - block) / 2;
  switch (p.side) {
    case "top":
      return { x: along(box.x, box.w, bw, px), y: box.y + py };
    case "bottom":
      return { x: along(box.x, box.w, bw, px), y: box.y + box.h - py - bh };
    case "left":
      return { x: box.x + px, y: along(box.y, box.h, bh, py) };
    case "right":
      return { x: box.x + box.w - px - bw, y: along(box.y, box.h, bh, py) };
    case "center":
      return { x: box.x + (box.w - bw) / 2, y: box.y + (box.h - bh) / 2 };
  }
}

/** Size of the human stick figure for a style, plus the room it takes next to / above the label. */
export function figure(s: Style): { w: number; h: number; besideW: number; aboveH: number } {
  const h = s.humanSize;
  const w = (h * 12) / 22;
  return { w, h, besideW: w + DEFAULTS.figureGapX, aboveH: h + DEFAULTS.figureGapY };
}

/** Compute boxes for every node. Matrix errors are appended to `diagnostics`. */
export function layoutModel(model: Model, options: LayoutOptions = {}, diagnostics: Diagnostic[] = []): LayoutResult {
  const theme = options.theme ?? defaultTheme;
  const measure = options.measureText ?? estimateTextWidth;
  const tracksCache = new Map<Scope, Tracks>();
  const styles = new Map<string, Style>();
  const labels = new Map<string, RichLine[]>();
  const boxes = new Map<string, Box>();
  /**
   * Lanes, obstacles and dots per scope (root = ""), plus each compound's label header,
   * so a re-placed compound (node `align`) can replace what it contributed.
   */
  type Owned = { lanesX: number[]; lanesY: number[]; headers: Box[]; ellipses: LayoutResult["ellipses"] };
  const owned = new Map<string, Owned>();
  const grids: LayoutResult["grids"] = new Map();
  const own = (key: string): Owned => {
    let o = owned.get(key);
    if (!o) owned.set(key, (o = { lanesX: [], lanesY: [], headers: [], ellipses: [] }));
    return o;
  };
  /** Sizing of the scope each node sits in (nested scopes inherit cell and gap from it). */
  const parentSizing = new Map<string, Sizing>();
  const tables = new Map<string, TableLayout>();
  const shapes = new Map<string, Shape>();
  const radii = new Map<string, number>();
  /** Area each leaf was given (circles are smaller than it); `align` shrinks within it. */
  const areas = new Map<string, Box>();
  /**
   * How far a node may move for `align: … center|middle`: its cell area grown over the empty
   * cells (`.`) beside it, across its whole span ([x0, x1] for center, [y0, y1] for middle).
   */
  const freeArea = new Map<string, { x: [number, number]; y: [number, number] }>();
  /** Labels drawn outside their node (relation qualifiers); edges avoid them. */
  const outside = new Map<string, Box>();

  for (const n of model.nodes.values()) {
    styles.set(n.id, resolveStyle(theme, model.styles, n.kind, n.id, n.classes, n.attrs, styleScopes(model, n.parent?.id)));
  }

  const styleOf = (n: ModelNode) => styles.get(n.id)!;
  const lineH = (s: Style) => s.fontSize * DEFAULTS.lineHeight;
  /** Height of label text plus human figure, depending on where the figure sits. */
  const contentH = (n: ModelNode, lines: number) => {
    const s = styleOf(n);
    const th = lines * lineH(s);
    const f = figure(s);
    const h = n.humanSide === "left" || n.humanSide === "right" ? Math.max(th, f.h) : th + (n.humanSide ? f.aboveH : 0);
    const ic = iconRoom(s, h > 0);
    if (!ic) return Math.max(h, insideIconH(s));
    return ic.side === "top" || ic.side === "bottom" ? h + ic.extra : Math.max(h, ic.size);
  };
  /** An icon at a spot inside the node: the box is at least that tall (with its inset). */
  const insideIconH = (s: Style) => {
    const ic = nodeIcon(s);
    return ic?.pos.kind === "inside" ? ic.size + ICON.inset * 2 - DEFAULTS.labelPadY * 2 : 0;
  };
  /**
   * Space a compound node reserves for its label on each side. Storages reserve the
   * same space on the opposite side too, so children sit centered between the rounded ends.
   */
  const reserve = (n: ModelNode) => {
    const s = styleOf(n);
    const pl = labelPlacement(n, s);
    const { bw, bh } = labelBlock(n, wrap(n, Infinity), s, measure);
    const r = { top: 0, bottom: 0, left: 0, right: 0 };
    const side = pl.side === "center" ? "top" : pl.side;
    r[side] = side === "top" || side === "bottom" ? bh + DEFAULTS.labelPadY * 2 : bw + DEFAULTS.labelPadX * 2;
    if (n.kind === "storage" || n.kind === "state" || n.kind === "entity") {
      const opposite = { top: "bottom", bottom: "top", left: "right", right: "left" } as const;
      r[opposite[side]] = r[side];
    }
    return { ...r, bw, bh };
  };
  const extraW = (n: ModelNode) => {
    const ic = iconRoom(styleOf(n), true);
    return (n.humanSide === "left" || n.humanSide === "right" ? figure(styleOf(n)).besideW : 0) + (ic?.side === "left" || ic?.side === "right" ? ic.extra : 0);
  };
  const wrap = (n: ModelNode, width: number) => {
    const s = styleOf(n);
    return wrapRich(n.label, width, s, measure, bulletOf(n));
  };
  /** Widest unbreakable piece of the label (wrapping at width 0 puts every word on its own line). */
  const longestWord = (n: ModelNode) => {
    const s = styleOf(n);
    return Math.max(0, ...wrapRich(n.label, 0, s, measure, bulletOf(n)).map((l) => lineWidth(l, s, measure)));
  };

  /** Wrapping width of a circle's label: about the inner square, at least the longest word. */
  const circleTextW = (n: ModelNode, d: number) => Math.max(longestWord(n), d * 0.75);

  /** Sizing of the scope a node sits in (`sizing` of the diagram and every enclosing node). */
  const sizingOf = (n: ModelNode): Sizing => {
    const chain: ModelNode[] = [];
    for (let p = n.parent; p; p = p.parent) chain.unshift(p);
    return chain.reduce((acc, p) => resolveSizing(p.sizing, acc), resolveSizing(model.sizing, null));
  };

  /**
   * Minimum box size of a node: what its content needs, at least `min-width` / `min-height`
   * (px, or the minimum size of the named nodes; nodes naming each other share the largest).
   */
  const minSize = (n: ModelNode, sizing: Sizing, seen = new Set<string>()): { w: number; h: number } => {
    const need = contentSize(n, sizing);
    if (isSmall(n)) return need;
    const s = styleOf(n);
    seen.add(n.id);
    const of = (ids: string[], axis: "w" | "h") => {
      let v = 0;
      for (const id of ids) {
        const o = model.nodes.get(id);
        if (!o || seen.has(id) || isSmall(o)) continue;
        const size = minSize(o, parentSizing.get(id) ?? sizingOf(o), new Set(seen));
        // A transition is never narrower than PETRI.minTransition (see placeLeaf).
        v = Math.max(v, axis === "w" && o.kind === "transition" && !o.children.length ? Math.max(size.w, PETRI.minTransition) : size[axis]);
      }
      return v;
    };
    return { w: Math.max(need.w, s.minWidth, of(s.minWidthOf, "w")), h: Math.max(need.h, s.minHeight, of(s.minHeightOf, "h")) };
  };

  /** Box size a node's content needs. */
  const contentSize = (n: ModelNode, sizing: Sizing): { w: number; h: number } => {
    const padX = DEFAULTS.labelPadX * 2 + extraW(n);
    if (n.children.length) {
      const inner = tracks(n, sizing);
      const s = styleOf(n);
      const r = reserve(n);
      return {
        w: Math.max(inner.width + r.left + r.right, r.bw + DEFAULTS.labelPadX * 2),
        h: Math.max(inner.height + r.top + r.bottom, r.bh + DEFAULTS.labelPadY * 2),
      };
    }
    if (n.table) {
      // Label band on its side, table in the rest; margins keep the table off the rounded outline.
      const s = styleOf(n);
      const t = measureTable(n.table, s, measure);
      const { bw, bh } = labelBlock(n, wrap(n, Infinity), s, measure);
      const side = labelPlacement(n, s).side;
      const m = TABLE.margin;
      if (side === "left" || side === "right") {
        return { w: bw + DEFAULTS.labelPadX * 2 + t.w + m * 2, h: Math.max(bh + DEFAULTS.labelPadY * 2, t.h + m * 2) };
      }
      return { w: Math.max(bw + padX, t.w + m * 2) + m * 2, h: bh + DEFAULTS.labelPadY * 2 + t.h + m };
    }
    const s = styleOf(n);
    if (isSmall(n)) {
      // In the middle of its area; the label beside it, room kept on both sides.
      const { w: dw, h: dh } = smallSize(n, s, model);
      // A multi-token place shows its capacity below it.
      const capH = n.kind === "place" && s.capacity !== null ? 2 * (RELATION.gap + lineH(s)) : 0;
      if (!n.label) return { w: dw, h: dh + capH };
      const lines = wrap(n, Infinity);
      const tw = Math.max(0, ...lines.map((l) => lineWidth(l, s, measure)));
      const th = lines.length * lineH(s);
      const side = relationLabelSide(s);
      return side === "top" || side === "bottom"
        ? { w: Math.max(dw, tw), h: dh + 2 * (RELATION.gap + th) + capH }
        : { w: dw + 2 * (RELATION.gap + tw), h: Math.max(dh + capH, th) };
    }
    if (n.sequence) {
      // Compact sequence: one row per transition, as wide as the widest.
      const rows = sequenceRows(n, Infinity, s, measure);
      const room = (r: SequenceRow) => {
        const ic = r.icon && iconRoom(r.icon, true);
        return ic ? { size: ic.size, across: ic.side === "left" || ic.side === "right" ? ic.extra : 0 } : { size: 0, across: 0 };
      };
      const tw = Math.max(0, ...rows.map((r) => room(r).size), ...rows.flatMap((r) => r.lines.map((l) => lineWidth(l, s, measure) + room(r).across)));
      return { w: tw + DEFAULTS.labelPadX * 2, h: rows.reduce((a, r) => a + r.h, 0) };
    }
    if (isCircle(n, s)) {
      // The label's bounding box fits inside the circle (a reified relation also holds its square).
      const lines = wrap(n, circleTextW(n, sizing.cellH));
      const tw = Math.max(0, ...lines.map((l) => lineWidth(l, s, measure)));
      const square = n.kind === "relation" ? RELATION.across + RELATION.gap : 0;
      const symbolW = n.kind === "relation" ? RELATION.along : 0;
      const ic = iconRoom(s, lines.length > 0);
      const across = ic?.side === "left" || ic?.side === "right" ? ic.extra : 0;
      const along = ic?.side === "top" || ic?.side === "bottom" ? ic.extra : 0;
      const d =
        Math.hypot(Math.max(tw, symbolW) + across, lines.length * lineH(s) + square + along) + DEFAULTS.labelPadY * 2 + (s.start ? START_INSET * 2 : 0);
      return { w: d, h: d };
    }
    if (n.kind === "transition") {
      // Petri net transitions: as wide as their text (up to the cell width), wrapped beyond that.
      const full = Math.max(0, ...wrap(n, Infinity).map((l) => lineWidth(l, s, measure)));
      const tw = Math.max(longestWord(n), Math.min(full, sizing.cellW - padX));
      // +1: rounding must not push the last word to a new line (as in placeLeaf).
      return { w: tw + padX, h: contentH(n, wrap(n, tw + 1).length) + DEFAULTS.labelPadY * 2 };
    }
    const textW = Math.max(sizing.cellW - padX, longestWord(n));
    const lines = wrap(n, textW).length;
    // Storages (and states) have fully rounded ends; keep the label clear of them.
    const roundW = isAngular(n) ? 0 : DEFAULTS.labelPadX * 2;
    return { w: longestWord(n) + padX + roundW, h: contentH(n, lines) + DEFAULTS.labelPadY * 2 };
  };

  // Petri nets: small places and transitions, so smaller cells and gaps.
  const base = model.type === "fmc-petri" ? { cellW: 120, cellH: 28, gapX: 30, gapY: 22 } : DEFAULTS;
  const resolveSizing = (props: SizingProp[], parent: Sizing | null): Sizing => {
    const s: Sizing = {
      cellW: parent?.cellW ?? base.cellW,
      cellH: parent?.cellH ?? base.cellH,
      gapX: parent?.gapX ?? base.gapX,
      gapY: parent?.gapY ?? base.gapY,
      columns: [],
      rows: [],
      padding: parent ? DEFAULTS.nestedPadding : DEFAULTS.rootPadding,
    };
    for (const p of props) {
      if (p.name === "cell") [s.cellW, s.cellH] = [p.width, p.height];
      else if (p.name === "gap") [s.gapX, s.gapY] = [p.column, p.row];
      else if (p.name === "columns") s.columns = p.sizes;
      else if (p.name === "rows") s.rows = p.sizes;
      else if (p.name === "padding") s.padding = p.value;
    }
    return s;
  };

  /** Intrinsic track sizes of a scope (bottom-up). */
  const tracks = (scope: Scope, parentSizing: Sizing | null): Tracks => {
    const cached = tracksCache.get(scope);
    if (cached) return cached;
    const sizing = resolveSizing(scope.sizing, parentSizing);
    const owner = "id" in scope ? `"${(scope as ModelNode).id}"` : "diagram";
    // Petri nets flow top to bottom: without a layout, a scope stacks its nodes in one column
    // (lanes still go side by side).
    const column = model.type === "fmc-petri" && scope.children.some((c) => c.kind !== "lane");
    const { matrix, diagnostics: d } = resolveMatrix(scope, owner, column);
    diagnostics.push(...d);

    // Tracks with a `...` and otherwise only `.` cells or nodes that also span other tracks
    // are narrow by default and don't take extra space.
    const rowsOf = scope.layout?.rows ?? [];
    const dotTrack = (cells: ({ id: string | null; ellipsis?: true } | undefined)[], spansOthers: (id: string) => boolean) =>
      cells.some((c) => c?.ellipsis) && cells.every((c) => !c || c.id === null || spansOthers(c.id));
    const span = (id: string) => matrix.placements.get(id);
    const dotCols = Array.from({ length: matrix.cols }, (_, i) =>
      dotTrack(rowsOf.map((r) => r.cells[i]), (id) => (span(id)?.colSpan ?? 1) > 1),
    );
    const dotRows = Array.from({ length: matrix.rows }, (_, i) =>
      dotTrack(rowsOf[i]?.cells ?? [], (id) => (span(id)?.rowSpan ?? 1) > 1),
    );
    const colW = dotCols.map((d, i) => sizing.columns[i] ?? (d ? DEFAULTS.ellipsisTrack : sizing.cellW));
    const rowH = dotRows.map((d, i) => sizing.rows[i] ?? (d ? DEFAULTS.ellipsisTrack : sizing.cellH));

    const entries = layoutChildren(scope)
      .map((c) => ({ c, p: matrix.placements.get(c.id) }))
      .filter((e): e is { c: ModelNode; p: NonNullable<typeof e.p> } => !!e.p)
      .map((e) => ({ ...e, min: minSize(e.c, sizing) }));

    // Single-span items first, then grow spanned tracks evenly where needed.
    const grow = (sizes: number[], start: number, span: number, need: number, gap: number) => {
      const have = sizes.slice(start, start + span).reduce((a, b) => a + b, 0) + gap * (span - 1);
      if (need <= have) return;
      const add = (need - have) / span;
      for (let i = start; i < start + span; i++) sizes[i] = sizes[i]! + add;
    };
    for (const pass of [1, 2]) {
      for (const { p, min } of entries) {
        if ((p.colSpan === 1) === (pass === 1)) grow(colW, p.col, p.colSpan, min.w, sizing.gapX);
        if ((p.rowSpan === 1) === (pass === 1)) grow(rowH, p.row, p.rowSpan, min.h, sizing.gapY);
      }
    }

    // Group lanes: an area around their nodes' cells, the title at its top; the gap above
    // the lane's first row grows to fit the title.
    const gapBefore: number[] = rowH.map(() => 0);
    const laneCells: Tracks["laneCells"] = new Map();
    const groups = scope.children.filter((c) => c.group);
    for (const lane of groups) {
      const ps = lane.children.map((c) => matrix.placements.get(c.id)).filter((p) => !!p);
      if (!ps.length) continue;
      laneCells.set(lane.id, {
        r0: Math.min(...ps.map((p) => p.row)),
        r1: Math.max(...ps.map((p) => p.row + p.rowSpan - 1)),
        c0: Math.min(...ps.map((p) => p.col)),
        c1: Math.max(...ps.map((p) => p.col + p.colSpan - 1)),
      });
    }
    // `align-top: <lane|node>` (and the other sides) extends a lane's area to that lane's area,
    // or that node's cells, on that side: e.g. lanes side by side start in the same row.
    const extended = new Set<string>();
    const extend = (lane: ModelNode, path: Set<string>) => {
      const r = laneCells.get(lane.id);
      if (!r || extended.has(lane.id) || path.has(lane.id)) return;
      path.add(lane.id);
      const s = styleOf(lane);
      const attr = [...lane.attrs].reverse().find((a) => a.key.startsWith("align"));
      for (const [side, ref] of Object.entries(s.alignTo) as [AlignSide, string][]) {
        const other = model.nodes.get(ref);
        if (other?.group) extend(other, path);
        const p = matrix.placements.get(ref);
        const o = laneCells.get(ref) ?? (p ? { r0: p.row, r1: p.row + p.rowSpan - 1, c0: p.col, c1: p.col + p.colSpan - 1 } : null);
        if (!o) {
          diagnostics.push(warning(`Lane "${lane.id}" cannot align with "${ref}": it is not a lane or node in the layout of ${owner}`, attr?.loc ?? lane.idLoc));
          continue;
        }
        if (side === "top") r.r0 = Math.min(r.r0, o.r0);
        else if (side === "bottom") r.r1 = Math.max(r.r1, o.r1);
        else if (side === "left") r.c0 = Math.min(r.c0, o.c0);
        else if (side === "right") r.c1 = Math.max(r.c1, o.c1);
        else diagnostics.push(warning(`Lanes align only their sides (top, bottom, left, right), not "${side}"`, attr?.loc ?? lane.idLoc));
      }
      extended.add(lane.id);
    };
    for (const lane of groups) extend(lane, new Set());
    for (const lane of groups) {
      const r = laneCells.get(lane.id);
      if (!r) continue;
      const room = (r.r0 === 0 ? sizing.padding : sizing.gapY) / 2;
      const title = lane.label ? reserve(lane).top : 0;
      gapBefore[r.r0] = Math.max(gapBefore[r.r0]!, title + DEFAULTS.laneTitleGap - room);
    }
    checkLaneAreas(scope, owner, matrix, laneCells, diagnostics);

    const sum = (xs: number[], gap: number) => xs.reduce((a, b) => a + b, 0) + gap * Math.max(0, xs.length - 1);
    const t: Tracks = {
      matrix,
      colW,
      rowH,
      dotCols,
      dotRows,
      sizing,
      gapBefore,
      laneCells,
      width: sum(colW, sizing.gapX) + sizing.padding * 2,
      height: sum(rowH, sizing.gapY) + sizing.padding * 2 + gapBefore.reduce((a, b) => a + b, 0),
    };
    tracksCache.set(scope, t);
    return t;
  };

  /** Box, label, radius (and table) of a leaf node with a rectangular area. */
  /** Leaf nodes spanning several columns (Petri net transitions then stretch into bars). */
  const wide = new Set<string>();
  /** Height of the rows a leaf spans as sized (`cell`, `rows`, gaps), before stretching. */
  const nominalH = new Map<string, number>();
  /** `pin`: sides of `area` the box keeps (node `align`); a transition is centered otherwise. */
  const placeLeaf = (child: ModelNode, area: Box, pin: Partial<Record<"top" | "bottom" | "left" | "right", boolean>> = {}) => {
    areas.set(child.id, area);
    const s0 = styleOf(child);
    if (child.kind === "transition" && !wide.has(child.id)) {
      // Petri net transitions are as wide as their text, centered in the cell.
      const min = minSize(child, parentSizing.get(child.id) ?? resolveSizing([], null));
      const w = Math.min(area.w, Math.max(min.w, PETRI.minTransition));
      // They fill the height of the rows they span as sized; rows stretched further (to line up
      // with a longer lane) don't stretch them, they stay centered. In a scope without a layout
      // they keep their own height.
      const nominal = layoutScope(model, child).layout ? (nominalH.get(child.id) ?? area.h) : 0;
      const h = Math.min(area.h, Math.max(min.h, nominal));
      const along = (start: number, size: number, own: number, lo?: boolean, hi?: boolean) =>
        lo && !hi ? start : hi && !lo ? start + size - own : start + (size - own) / 2;
      const box = { x: along(area.x, area.w, w, pin.left, pin.right), y: along(area.y, area.h, h, pin.top, pin.bottom), w, h };
      boxes.set(child.id, box);
      radii.set(child.id, 0);
      // Wrap within the box (+1: rounding must not push the last word to a new line).
      labels.set(child.id, wrap(child, box.w - DEFAULTS.labelPadX * 2 + 1));
      return;
    }
    if (isSmall(child)) {
      const { w: dw, h: dh } = smallSize(child, s0, model);
      const box = { x: area.x + (area.w - dw) / 2, y: area.y + (area.h - dh) / 2, w: dw, h: dh };
      boxes.set(child.id, box);
      radii.set(child.id, child.kind === "place" || child.kind === "channel" ? dw / 2 : 0);
      labels.set(child.id, wrap(child, Infinity));
      if (child.label) {
        const lines = labels.get(child.id)!;
        const bw = Math.max(0, ...lines.map((l) => lineWidth(l, s0, measure)));
        const bh = lines.length * lineH(s0);
        const at = relationLabelAt(box, relationLabelSide(s0), bw, bh);
        outside.set(child.id, { x: at.x - 2, y: at.y - 2, w: bw + 4, h: bh + 4 });
      } else outside.delete(child.id);
      // Capacity of a multi-token place, below it.
      if (child.kind === "place" && s0.capacity !== null) {
        const t = s0.capacity === "inf" ? "cap. ∞" : `cap. ${s0.capacity}`;
        const w = measure(t, s0.fontSize, s0.fontFamily);
        outside.set(`${child.id}#cap`, { x: box.x + box.w / 2 - w / 2 - 2, y: box.y + box.h + RELATION.gap - 2, w: w + 4, h: lineH(s0) + 4 });
      } else outside.delete(`${child.id}#cap`);
      return;
    }
    if (isCircle(child, s0)) {
      // Circles sit in the middle of their area, as large as it allows.
      const d = Math.min(area.w, area.h);
      const box = { x: area.x + (area.w - d) / 2, y: area.y + (area.h - d) / 2, w: d, h: d };
      boxes.set(child.id, box);
      radii.set(child.id, d / 2);
      labels.set(child.id, wrap(child, circleTextW(child, d)));
      return;
    }
    const box = area;
    boxes.set(child.id, box);
    if (child.table) placeTable(child, box);
    else {
      const s = styleOf(child);
      const pill = storageRadius(box);
      labels.set(child.id, wrap(child, box.w - DEFAULTS.labelPadX * 2 - extraW(child)));
      // ER entity sets with several lines (attributes): as round as the text allows.
      let auto = pill;
      if (child.kind === "entity" && labels.get(child.id)!.length > 1) {
        const { bw, bh } = labelBlock(child, labels.get(child.id)!, s, measure);
        const at = placeLabel(box, labelPlacement(child, s), bw, bh);
        auto = fittingRadius(box, [{ x: at.x, y: at.y, w: bw, h: bh }]);
      }
      radii.set(child.id, isAngular(child) ? 0 : Math.min(s.cornerRadius ?? auto, pill));
    }
  };

  const placeTable = (child: ModelNode, box: Box) => {
    const s = styleOf(child);
    labels.set(child.id, wrap(child, Infinity));
    const t = measureTable(child.table!, s, measure);
    const lb = labelBlock(child, labels.get(child.id)!, s, measure);
    // The table is centered in what the label band leaves free.
    const side = labelPlacement(child, s).side;
    const area = { ...box };
    const bandV = lb.bh + DEFAULTS.labelPadY * 2;
    const bandH = lb.bw + DEFAULTS.labelPadX * 2;
    if (side === "top") [area.y, area.h] = [box.y + bandV, box.h - bandV];
    else if (side === "bottom") area.h = box.h - bandV;
    else if (side === "left") [area.x, area.w] = [box.x + bandH, box.w - bandH];
    else if (side === "right") area.w = box.w - bandH;
    // `table-align` places the table in the free area (margin from the outline); default:
    // centered, close under a top label.
    const m = TABLE.margin;
    const pos = (start: number, size: number, len: number, where: string | null, near: number, far: number) =>
      where === "left" || where === "top"
        ? start + near
        : where === "right" || where === "bottom"
          ? start + size - far - len
          : start + (size - len) / 2;
    // Next to the label band the label padding already separates them.
    const [nearX, farX] = [side === "left" ? 0 : m, side === "right" ? 0 : m];
    const [nearY, farY] = [side === "top" ? m / 2 : m, side === "bottom" ? m / 2 : m];
    const tb = {
      x: pos(area.x, area.w, t.w, s.tableX, nearX, farX),
      y: pos(area.y, area.h, t.h, s.tableY, nearY, farY),
      w: t.w,
      h: t.h,
    };
    if (s.tableY === null && side === "top") tb.y = Math.min(tb.y, area.y + nearY);
    tables.set(child.id, { ...t, box: tb });
    const fit = fittingRadius(box, [tb]);
    radii.set(child.id, Math.min(s.cornerRadius ?? fit, storageRadius(box)));
  };

  /**
   * `align: <node> <sides…>` on leaf nodes: move the named sides of the box onto the same
   * sides of the other node (e.g. `align: fleet_images top`). The box only shrinks within
   * its own cell area; referenced nodes that are aligned themselves are resolved first.
   */
  const alignNodes = () => {
    const done = new Set<string>();
    const resolve = (n: ModelNode, path: Set<string>) => {
      if (done.has(n.id)) return;
      done.add(n.id);
      // Group lanes align their cell areas instead (see tracks).
      if (n.group) return;
      const s = styleOf(n);
      const attr = [...n.attrs].reverse().find((a) => a.key.startsWith("align"));
      const loc = attr?.loc ?? n.idLoc;
      const sides = Object.entries(s.alignTo) as [AlignSide, string][];
      if (!sides.length) {
        if (s.align && s.alignNoSides) {
          diagnostics.push(error(`align on a node needs the sides to align: align: ${s.align} top|bottom|left|right|center|middle …`, loc));
        }
        return;
      }
      if (shapes.has(n.id)) {
        diagnostics.push(error(`align on nodes works only for nodes with a rectangular area ("${n.id}")`, loc));
        return;
      }
      // A moved parent lays its children out again: settle ancestors first.
      for (let a = n.parent; a; a = a.parent) resolve(a, new Set(path));
      path.add(n.id);
      const related = (a: ModelNode, b: ModelNode) => {
        for (let p = b.parent; p; p = p.parent) if (p === a) return true;
        return false;
      };
      const cell = areas.get(n.id) ?? boxes.get(n.id)!;
      let [x0, y0, x1, y1] = [cell.x, cell.y, cell.x + cell.w, cell.y + cell.h];
      // Where the box may go: its cell area; for center / middle also the empty cells beside it.
      const free = freeArea.get(n.id);
      const limits = () => {
        const [lx0, lx1] = s.alignTo.center && free ? free.x : [cell.x, cell.x + cell.w];
        const [ly0, ly1] = s.alignTo.middle && free ? free.y : [cell.y, cell.y + cell.h];
        return { x: lx0, y: ly0, w: lx1 - lx0, h: ly1 - ly0 };
      };
      let cx: number | null = null;
      let cy: number | null = null;
      const refs: Partial<Record<AlignSide, Box>> = {};
      for (const [side, target] of sides) {
        // A port (`agent.right_75`) aligns with that point on the node's outline.
        const port = model.nodes.has(target) ? null : /^(.+)\.(top|bottom|left|right)(?:_(\d+(?:\.\d+)?))?$/.exec(target);
        const id = port && model.nodes.has(port[1]!) ? port[1]! : target;
        const ref = model.nodes.get(id);
        if (!ref) {
          diagnostics.push(error(`Unknown node "${id}" in align`, loc));
          continue;
        }
        if (ref === n || path.has(ref.id)) {
          diagnostics.push(error(`Circular align: "${n.id}" and "${ref.id}"`, loc));
          continue;
        }
        if (related(n, ref) || related(ref, n)) {
          diagnostics.push(error(`"${n.id}" cannot align with its own ${related(n, ref) ? "child" : "parent"} "${ref.id}"`, loc));
          continue;
        }
        resolve(ref, new Set(path));
        const whole = boxes.get(ref.id)!;
        const r = port && id !== target ? portPoint(whole, port[2] as "top" | "bottom" | "left" | "right", port[3] === undefined ? 50 : Number(port[3])) : whole;
        refs[side] = r;
        if (side === "top") y0 = r.y;
        if (side === "bottom") y1 = r.y + r.h;
        if (side === "left") x0 = r.x;
        if (side === "right") x1 = r.x + r.w;
        if (side === "center") cx = r.x + r.w / 2;
        if (side === "middle") cy = r.y + r.h / 2;
      }
      // Small fixed-size nodes (channels, places, relation squares, NOPs) keep their size and move
      // instead: the named side onto the other node's side, center / middle onto its center.
      if (isSmall(n)) {
        const own = boxes.get(n.id)!;
        const along = (lo: Box | undefined, hi: Box | undefined, mid: number | null, start: number, size: number, pos: (b: Box) => [number, number]) => {
          if (lo && hi) return (pos(lo)[0] + pos(hi)[1] - size) / 2;
          if (lo) return pos(lo)[0];
          if (hi) return pos(hi)[1] - size;
          return mid !== null ? mid - size / 2 : start;
        };
        const x = along(refs.left, refs.right, cx, own.x, own.w, (b) => [b.x, b.x + b.w]);
        const y = along(refs.top, refs.bottom, cy, own.y, own.h, (b) => [b.y, b.y + b.h]);
        const lim = limits();
        const moved = {
          x: Math.min(Math.max(x, lim.x), lim.x + lim.w - own.w),
          y: Math.min(Math.max(y, lim.y), lim.y + lim.h - own.h),
          w: own.w,
          h: own.h,
        };
        if (Math.abs(moved.x - x) > 0.5 || Math.abs(moved.y - y) > 0.5) {
          const what = sides.map(([side, id]) => `${side}: ${id}`).join(", ");
          diagnostics.push(warning(`"${n.id}" can only move within its own cell area; align (${what}) reaches outside it`, loc));
        }
        placeLeaf(n, moved);
        areas.set(n.id, cell);
        return;
      }
      // center / middle: same center, own size; shrinks evenly to stay inside the cell area.
      const centered = (lo: number, hi: number, c: number, min: number, max: number): [number, number] | null => {
        const half = Math.min((hi - lo) / 2, c - min, max - c);
        return half < 5 ? null : [c - half, c + half];
      };
      const lim = limits();
      if (cx !== null) {
        const r = centered(x0, x1, cx, lim.x, lim.x + lim.w);
        if (r) [x0, x1] = r;
        else diagnostics.push(warning(`"${n.id}" cannot center on "${s.alignTo.center}": its center lies outside the cell area of "${n.id}" and the empty cells beside it`, loc));
      }
      if (cy !== null) {
        const r = centered(y0, y1, cy, lim.y, lim.y + lim.h);
        if (r) [y0, y1] = r;
        else diagnostics.push(warning(`"${n.id}" cannot center on "${s.alignTo.middle}": its middle lies outside the cell area of "${n.id}" and the empty cells beside it`, loc));
      }
      const clamped = [
        Math.max(x0, lim.x),
        Math.max(y0, lim.y),
        Math.min(x1, lim.x + lim.w),
        Math.min(y1, lim.y + lim.h),
      ] as const;
      const tooSmall = clamped[2] - clamped[0] < 10 || clamped[3] - clamped[1] < 10;
      if (tooSmall || clamped.some((v, i) => v !== [x0, y0, x1, y1][i])) {
        const what = sides.map(([side, id]) => `${side}: ${id}`).join(", ");
        diagnostics.push(warning(`"${n.id}" can only shrink within its own cell area; align (${what}) reaches outside it`, loc));
      }
      if (tooSmall) return;
      const box = { x: clamped[0], y: clamped[1], w: clamped[2] - clamped[0], h: clamped[3] - clamped[1] };
      if (n.children.length) {
        const min = minSize(n, parentSizing.get(n.id)!);
        if (box.w < min.w - 0.5 || box.h < min.h - 0.5) {
          diagnostics.push(warning(`"${n.id}" would be too small for its content after align; left unchanged`, loc));
          return;
        }
        placeCompound(n, box);
      } else placeLeaf(n, box, { top: !!refs.top, bottom: !!refs.bottom, left: !!refs.left, right: !!refs.right });
    };
    for (const n of model.nodes.values()) resolve(n, new Set());
  };

  /** Assign absolute boxes (top-down); extra space is spread over the tracks. */
  /** Compound node: label header, children laid out inside, corner radius. Replaces earlier results for it. */
  const placeCompound = (child: ModelNode, box: Box) => {
    const o: Owned = { lanesX: [], lanesY: [], headers: [], ellipses: [] };
    owned.set(child.id, o);
    boxes.set(child.id, box);
    labels.set(child.id, wrap(child, Infinity));
    const r = reserve(child);
    const at = placeLabel(box, labelPlacement(child, styleOf(child)), r.bw, r.bh);
    const [px, py] = [DEFAULTS.labelPadX, DEFAULTS.labelPadY];
    o.headers.push({ x: at.x - px, y: at.y - py, w: r.bw + px * 2, h: r.bh + py * 2 });
    const t = tracks(child, parentSizing.get(child.id)!);
    place(child, t, box.x + r.left, box.y + r.top, box.w - r.left - r.right, box.h - r.top - r.bottom);
    const fit = child.kind !== "agent" ? fittingRadius(box, child.children.map((c) => boxes.get(c.id)!).filter(Boolean)) : 0;
    // FMC: agents are always angular; corner-radius only shapes storages and states.
    // States with sub-states: a rounded rectangle (not as round as possible, which looks like an ellipse).
    // Entity sets: as round as children and label allow; states: a moderate rounded rectangle.
    const label = { x: at.x, y: at.y, w: r.bw, h: r.bh };
    const auto =
      child.kind === "entity"
        ? fittingRadius(box, [...child.children.map((c) => boxes.get(c.id)!).filter(Boolean), label])
        : child.kind === "state" || child.kind === "place"
          ? Math.min(DEFAULTS.stateRadius, fit)
          : fit;
    radii.set(child.id, isAngular(child) ? 0 : Math.min(styleOf(child).cornerRadius ?? auto, storageRadius(box)));
  };

  const place = (scope: Scope, t: Tracks, x: number, y: number, w: number, h: number) => {
    const colW = spread(t.colW, w - t.width, t.dotCols);
    const rowH = spread(t.rowH, h - t.height, t.dotRows);
    const colX = offsets(colW, x + t.sizing.padding, t.sizing.gapX);
    const rowY = offsets(rowH, y + t.sizing.padding, t.sizing.gapY, t.gapBefore);
    const p0 = t.sizing.padding;
    grids.set("id" in scope ? (scope as ModelNode).id : null, {
      x: colX,
      w: colW,
      y: rowY,
      h: rowH,
      gapX: t.sizing.gapX,
      gapY: t.sizing.gapY,
      box: { x: x + p0, y: y + p0, w: w - 2 * p0, h: h - 2 * p0 },
    });
    const o = own("id" in scope ? (scope as ModelNode).id : "");
    o.lanesX.push(x + t.sizing.padding / 2, x + w - t.sizing.padding / 2);
    o.lanesY.push(y + t.sizing.padding / 2, y + h - t.sizing.padding / 2);
    for (let i = 0; i + 1 < colW.length; i++) o.lanesX.push(colX[i]! + colW[i]! + t.sizing.gapX / 2);
    for (let i = 0; i + 1 < rowH.length; i++) o.lanesY.push(rowY[i]! + rowH[i]! + t.sizing.gapY / 2);
    for (const e of t.matrix.ellipses) {
      const dot = { x: colX[e.col]! + colW[e.col]! / 2, y: rowY[e.row]! + rowH[e.row]! / 2, dir: e.dir };
      o.ellipses.push(dot);
      // Edges avoid the dots like label areas.
      const [hw, hh] = e.dir === "horizontal" ? [11, 5] : e.dir === "vertical" ? [5, 11] : [9, 9];
      o.headers.push({ x: dot.x - hw, y: dot.y - hh, w: hw * 2, h: hh * 2 });
    }
    // Occupied cells: nodes (their bounding boxes, or their cells for L/T/U shapes) and `...`.
    const taken = new Set<string>();
    for (const p of t.matrix.placements.values()) {
      for (const c of p.cells ?? []) taken.add(`${c.row},${c.col}`);
      if (!p.cells) for (let r = p.row; r < p.row + p.rowSpan; r++) for (let c = p.col; c < p.col + p.colSpan; c++) taken.add(`${r},${c}`);
    }
    for (const e of t.matrix.ellipses) taken.add(`${e.row},${e.col}`);
    const freeRow = (r: number, c0: number, c1: number) => {
      for (let c = c0; c <= c1; c++) if (taken.has(`${r},${c}`)) return false;
      return true;
    };
    const freeCol = (c: number, r0: number, r1: number) => {
      for (let r = r0; r <= r1; r++) if (taken.has(`${r},${c}`)) return false;
      return true;
    };
    for (const child of layoutChildren(scope)) {
      const p = t.matrix.placements.get(child.id);
      if (!p) continue;
      {
        const [c0, c1, r0, r1] = [p.col, p.col + p.colSpan - 1, p.row, p.row + p.rowSpan - 1];
        let [top, bottom, left, right] = [r0, r1, c0, c1];
        while (top > 0 && freeRow(top - 1, c0, c1)) top--;
        while (bottom + 1 < t.matrix.rows && freeRow(bottom + 1, c0, c1)) bottom++;
        while (left > 0 && freeCol(left - 1, r0, r1)) left--;
        while (right + 1 < t.matrix.cols && freeCol(right + 1, r0, r1)) right++;
        freeArea.set(child.id, {
          x: [colX[left]!, colX[right]! + colW[right]!],
          y: [rowY[top]!, rowY[bottom]! + rowH[bottom]!],
        });
      }
      const bx = colX[p.col]!;
      const by = rowY[p.row]!;
      const bw = colX[p.col + p.colSpan - 1]! + colW[p.col + p.colSpan - 1]! - bx;
      const bh = rowY[p.row + p.rowSpan - 1]! + rowH[p.row + p.rowSpan - 1]! - by;
      parentSizing.set(child.id, t.sizing);
      if (child.children.length) {
        // Compound nodes fill their whole area.
        placeCompound(child, { x: bx, y: by, w: bw, h: bh });
      } else if (p.cells) {
        // Non-rectangular span: the outline follows the cells; the label sits in the largest inner rectangle.
        const shape = buildShape(
          p.cells.map((c) => ({ row: c.row, col: c.col })),
          { colX, colW, rowY, rowH },
        );
        shapes.set(child.id, shape);
        boxes.set(child.id, { x: bx, y: by, w: bw, h: bh });
        labels.set(child.id, wrap(child, shape.labelBox.w - DEFAULTS.labelPadX * 2 - extraW(child)));
      } else {
        if (p.colSpan > 1) wide.add(child.id);
        else wide.delete(child.id);
        let nh = (p.rowSpan - 1) * t.sizing.gapY;
        for (let r = p.row; r < p.row + p.rowSpan; r++) nh += t.sizing.rows[r] ?? t.sizing.cellH;
        nominalH.set(child.id, nh);
        // Leaf nodes fill their whole area, so everything in a row/column shares its size.
        placeLeaf(child, { x: bx, y: by, w: bw, h: bh });
      }
    }
    // Group lanes: the area around their nodes' cells, to the middle of the gaps around it
    // (at the scope's edge: the middle of the padding).
    const { gapX, gapY, padding } = t.sizing;
    for (const lane of scope.children) {
      const r = t.laneCells.get(lane.id);
      if (!r) continue;
      const x0 = r.c0 === 0 ? x + padding / 2 : colX[r.c0]! - gapX / 2;
      const x1 = r.c1 === colW.length - 1 ? x + w - padding / 2 : colX[r.c1]! + colW[r.c1]! + gapX / 2;
      const y0 = r.r0 === 0 ? y + padding / 2 : rowY[r.r0 - 1]! + rowH[r.r0 - 1]! + gapY / 2;
      const y1 = r.r1 === rowH.length - 1 ? y + h - padding / 2 : rowY[r.r1]! + rowH[r.r1]! + gapY / 2;
      const box = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
      boxes.set(lane.id, box);
      labels.set(lane.id, wrap(lane, Infinity));
      radii.set(lane.id, 0);
      parentSizing.set(lane.id, t.sizing);
      if (lane.label) {
        const rr = reserve(lane);
        const at = placeLabel(box, labelPlacement(lane, styleOf(lane)), rr.bw, rr.bh);
        o.headers.push({ x: at.x - DEFAULTS.labelPadX, y: at.y - DEFAULTS.labelPadY, w: rr.bw + DEFAULTS.labelPadX * 2, h: rr.bh + DEFAULTS.labelPadY * 2 });
      }
    }
  };

  const root = tracks(model, null);
  let titleH = 0;
  let title: LayoutResult["title"] = null;
  // Title: node text, 3px larger, then `style title { … }`.
  const titleBase = { ...theme.styles.agent, fontSize: theme.styles.agent.fontSize + 3 };
  const titleStyle = model.styles.filter((r) => r.selector === "title").reduce((s, r) => applyAttrs(s, r.attrs), titleBase);
  if (model.title && titleStyle.display !== "none") {
    const fontSize = titleStyle.fontSize;
    // Title gets its own band above the root padding, so routing lanes stay clear of it.
    titleH = root.sizing.padding + fontSize * 1.2;
    title = { text: model.title, x: root.sizing.padding, y: root.sizing.padding + fontSize, fontSize, style: titleStyle };
  }
  place(model, root, 0, titleH, root.width, root.height);
  alignNodes();
  const partitions = placePartitions(model, boxes);
  const symbols = placeSymbols(model, boxes, styles, labels);
  // Edges avoid the qualifier inside reified relations.
  const qualifiers: Box[] = [];
  for (const [id, sym] of symbols) {
    if (!model.nodes.get(id)?.flags.includes("reified")) continue;
    const lines = labels.get(id) ?? [];
    if (!lines.length || !model.nodes.get(id)!.label) continue;
    const s = styles.get(id)!;
    const tw = Math.max(0, ...lines.map((l) => lineWidth(l, s, measure)));
    const th = lines.length * s.fontSize * DEFAULTS.lineHeight;
    qualifiers.push({ x: sym.box.x + sym.box.w / 2 - tw / 2, y: sym.labelY - th / 2, w: tw, h: th });
  }
  // Only the current contributions of each scope (re-placed compounds replaced theirs).
  const live = (key: string) => key === "" || boxes.has(key);
  const lanes = { x: [] as number[], y: [] as number[] };
  const headers: Box[] = [];
  const ellipses: LayoutResult["ellipses"] = [];
  for (const [key, o] of owned) {
    if (!live(key)) continue;
    lanes.x.push(...o.lanesX);
    lanes.y.push(...o.lanesY);
    headers.push(...o.headers);
    ellipses.push(...o.ellipses);
  }
  headers.push(...outside.values(), ...qualifiers);

  // Grids of scopes that were laid out again inside a re-placed compound are already replaced.
  for (const key of grids.keys()) if (key !== null && !boxes.has(key)) grids.delete(key);
  return { width: root.width, height: root.height + titleH, boxes, styles, labels, radii, shapes, lanes, headers, ellipses, tables, title, partitions, symbols, grids };
}

/** Symbol box, kind and direction of every ER relation node (see `LayoutResult.symbols`). */
function placeSymbols(model: Model, boxes: Map<string, Box>, styles: Map<string, Style>, labels: Map<string, RichLine[]>): LayoutResult["symbols"] {
  const out: LayoutResult["symbols"] = new Map();
  for (const n of model.nodes.values()) {
    const box = boxes.get(n.id);
    if (n.kind !== "relation" || !box) continue;
    const s = styles.get(n.id)!;
    const center = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
    const toward = (id: string) => {
      const b = boxes.get(id);
      if (!b) return null;
      const dx = b.x + b.w / 2 - center.x;
      const dy = b.y + b.h / 2 - center.y;
      return Math.abs(dx) >= Math.abs(dy) ? { x: Math.sign(dx) || 1, y: 0 } : { x: 0, y: Math.sign(dy) || 1 };
    };
    let op: "--" | "->" | "<->" = "--";
    let dir = { x: 1, y: 0 };
    if (s.arrow === "both") {
      // Turned toward the second participant (the double arrow points both ways anyway).
      op = "<->";
      const [, second] = relationParticipants(model, n.id);
      dir = (second && toward(second)) || dir;
    } else if (s.arrow) {
      op = "->";
      dir = toward(s.arrow) ?? dir;
    }
    if (!n.flags.includes("reified")) {
      // The same rectangle as on arcs (long side along its arrow); its arcs attach to it.
      const [w, h] = dir.x === 0 ? [RELATION.across, RELATION.along] : [RELATION.along, RELATION.across];
      const rect = { x: center.x - w / 2, y: center.y - h / 2, w, h };
      boxes.set(n.id, rect);
      out.set(n.id, { box: rect, op, dir, labelY: center.y });
      continue;
    }
    // Reified: the qualifier, and below it the symbol (upright when its participant is above/below).
    const lines = n.label ? (labels.get(n.id) ?? []) : [];
    const th = lines.length * s.fontSize * DEFAULTS.lineHeight;
    const [w, h] = dir.x === 0 ? [RELATION.across, RELATION.along] : [RELATION.along, RELATION.across];
    const total = th + (th ? RELATION.gap : 0) + h;
    const top = center.y - total / 2;
    out.set(n.id, { box: { x: center.x - w / 2, y: top + total - h, w, h }, op, dir, labelY: top + th / 2 });
  }
  return out;
}

/**
 * Triangles of ER partitions (`partition e: a b`): on the side of `e` facing the parts (or
 * the port's side), several on one side spread along it. Adds a box per triangle to `boxes`
 * (so edges avoid it) and fixes where its arcs leave: spread over the flat side.
 */
function placePartitions(model: Model, boxes: Map<string, Box>): LayoutResult["partitions"] {
  type Side = "top" | "bottom" | "left" | "right";
  const out: LayoutResult["partitions"] = [];
  const sideOf = (i: number): Side | null => {
    const p = model.partitions[i]!;
    const e = boxes.get(p.of.id);
    if (!e) return null;
    if (p.of.side) return p.of.side;
    const parts = p.parts.map((q) => boxes.get(q.id)).filter((b): b is Box => !!b);
    if (!parts.length) return "right";
    const cx = parts.reduce((a, b) => a + b.x + b.w / 2, 0) / parts.length - (e.x + e.w / 2);
    const cy = parts.reduce((a, b) => a + b.y + b.h / 2, 0) / parts.length - (e.y + e.h / 2);
    return Math.abs(cx) >= Math.abs(cy) ? (cx >= 0 ? "right" : "left") : cy >= 0 ? "bottom" : "top";
  };
  const sides = model.partitions.map((_, i) => sideOf(i));
  model.partitions.forEach((p, i) => {
    const side = sides[i];
    const e = boxes.get(p.of.id);
    if (!side || !e) return;
    // Several triangles on the same side of the same entity set: spread along it.
    const same = model.partitions.map((q, j) => j).filter((j) => model.partitions[j]!.of.id === p.of.id && sides[j] === side);
    const f = p.of.offset !== null ? p.of.offset / 100 : (same.indexOf(i) + 1) / (same.length + 1);
    const across = side === "left" || side === "right"; // the flat side runs vertically
    const sideLength = across ? e.h : e.w;
    const tip = across ? e.y + e.h * f : e.x + e.w * f;
    // Where each arc ends, along the flat side's direction: the part's port, else its center.
    const arcs = model.edges.filter((x) => x.partition === i);
    const targets = arcs.map((x) => {
      const q = boxes.get(x.to.id);
      if (!q) return tip;
      const t = x.to.offset !== null ? x.to.offset / 100 : 0.5;
      const pt =
        x.to.side === "left" ? { x: q.x, y: q.y + q.h * t } :
        x.to.side === "right" ? { x: q.x + q.w, y: q.y + q.h * t } :
        x.to.side === "top" ? { x: q.x + q.w * t, y: q.y } :
        x.to.side === "bottom" ? { x: q.x + q.w * t, y: q.y + q.h } :
        { x: q.x + q.w / 2, y: q.y + q.h / 2 };
      return across ? pt.y : pt.x;
    });
    // Wide enough to reach the parts with straight arcs (symmetric around the tip), within limits;
    // several triangles on one side share it.
    const { minScale, maxScale, depthRatio, minDepth, maxDepth, minWidth, pad, stemRatio } = PARTITION;
    const reach = 2 * Math.max(0, ...targets.map((t) => Math.abs(t - tip))) + 2 * pad;
    const share = same.length > 1 ? sideLength / same.length : Infinity;
    // Within the drawing (the nodes' extent, plus 8 px), so it doesn't run into the title.
    const nodes = [...boxes.entries()].filter(([id]) => !id.startsWith("partition:")).map(([, b]) => b);
    const lo = Math.min(...nodes.map((b) => (across ? b.y : b.x))) - 8;
    const hi = Math.max(...nodes.map((b) => (across ? b.y + b.h : b.x + b.w))) + 8;
    const inside = 2 * Math.min(tip - lo, hi - tip);
    const width = Math.max(minWidth, Math.min(Math.max(sideLength * minScale, reach), sideLength * maxScale, share, inside));
    let depth = Math.max(minDepth, Math.min(maxDepth, width * depthRatio));
    let stem = Math.round(depth * stemRatio);
    // Room up to the nearest part in front of the side: stem and triangle shrink to fit, leaving
    // space for the arcs (at least 20 px).
    const room = Math.min(
      ...arcs.map((x) => {
        const q = boxes.get(x.to.id);
        if (!q) return Infinity;
        const d = side === "right" ? q.x - (e.x + e.w) : side === "left" ? e.x - (q.x + q.w) : side === "bottom" ? q.y - (e.y + e.h) : e.y - (q.y + q.h);
        return d > 0 ? d - 20 : Infinity;
      }),
    );
    if (stem + depth > room) {
      const k = Math.max(0.4, room / (stem + depth));
      depth *= k;
      stem = Math.round(stem * k);
    }
    const box: Box =
      side === "right" ? { x: e.x + e.w + stem, y: tip - width / 2, w: depth, h: width } :
      side === "left" ? { x: e.x - stem - depth, y: tip - width / 2, w: depth, h: width } :
      side === "bottom" ? { x: tip - width / 2, y: e.y + e.h + stem, w: width, h: depth } :
      { x: tip - width / 2, y: e.y - stem - depth, w: width, h: depth };
    boxes.set(partitionId(i), box);
    out.push({ index: i, side, box, stem });
    // Arcs leave the flat side, opposite their parts where possible (straight), in order, apart.
    const start = tip - width / 2;
    const order = arcs.map((_, k) => k).sort((a, b) => targets[a]! - targets[b]!);
    // At least `step` percent apart, within 8..92 %: a forward pass, then a backward one.
    const step = Math.min(12, 84 / Math.max(1, arcs.length - 1));
    const at = order.map((k) => Math.max(8, Math.min(92, ((targets[k]! - start) / width) * 100)));
    for (let j = 1; j < at.length; j++) at[j] = Math.max(at[j]!, at[j - 1]! + step);
    for (let j = at.length - 1; j >= 0; j--) at[j] = Math.min(at[j]!, j === at.length - 1 ? 92 : at[j + 1]! - step);
    order.forEach((k, j) => {
      arcs[k]!.from.side = side;
      arcs[k]!.from.offset = at[j]!;
    });
  });
  return out;
}

/** Spread extra space evenly over the tracks, skipping `fixed` ones unless all are fixed. */
function spread(sizes: number[], extra: number, fixed: boolean[] = []): number[] {
  if (extra <= 0 || sizes.length === 0) return sizes;
  const grows = sizes.map((_, i) => !fixed[i]);
  const n = grows.filter(Boolean).length;
  if (n === 0) return sizes.map((s) => s + extra / sizes.length);
  return sizes.map((s, i) => (grows[i] ? s + extra / n : s));
}

/** Start of each track; `before`: extra room before a track (beyond the gap). */
function offsets(sizes: number[], start: number, gap: number, before: number[] = []): number[] {
  const out: number[] = [];
  let pos = start;
  sizes.forEach((s, i) => {
    pos += before[i] ?? 0;
    out.push(pos);
    pos += s + gap;
  });
  return out;
}

/**
 * Group lane areas (the rectangles around their nodes' cells) may not overlap, and no other
 * node may sit inside one.
 */
function checkLaneAreas(scope: Scope, owner: string, matrix: Matrix, laneCells: Tracks["laneCells"], diagnostics: Diagnostic[]) {
  const lanes = scope.children.filter((c) => laneCells.has(c.id));
  const meets = (a: { r0: number; r1: number; c0: number; c1: number }, p: { row: number; col: number; rowSpan: number; colSpan: number }) =>
    p.row <= a.r1 && p.row + p.rowSpan - 1 >= a.r0 && p.col <= a.c1 && p.col + p.colSpan - 1 >= a.c0;
  lanes.forEach((lane, i) => {
    const area = laneCells.get(lane.id)!;
    for (const other of lanes.slice(i + 1)) {
      const b = laneCells.get(other.id)!;
      if (meets(area, { row: b.r0, col: b.c0, rowSpan: b.r1 - b.r0 + 1, colSpan: b.c1 - b.c0 + 1 })) {
        diagnostics.push(error(`Lanes "${lane.id}" and "${other.id}" overlap in the layout of ${owner}: a lane's area is the rectangle around its nodes' cells`, other.idLoc));
      }
    }
    for (const n of layoutChildren(scope)) {
      const p = matrix.placements.get(n.id);
      if (!p || n.parent === lane || lanes.some((l) => l === n.parent && l !== lane)) continue;
      if (meets(area, p)) diagnostics.push(error(`"${n.id}" sits in the area of lane "${lane.id}" (the rectangle around its nodes' cells) but is not declared in it`, n.idLoc));
    }
  });
}
