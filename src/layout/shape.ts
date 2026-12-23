import type { Box } from "./grid.js";
import type { Point } from "./route.js";
import type { Side } from "../syntax/ast.js";

/** A matrix cell, 0-based. */
export interface Cell {
  row: number;
  col: number;
}

/** Track geometry of one scope in px. */
export interface TrackGeometry {
  colX: number[];
  colW: number[];
  rowY: number[];
  rowH: number[];
}

/** Outline of a non-rectangular node: one or more closed rectilinear loops (clockwise). */
export interface Shape {
  loops: Point[][];
  /** Largest rectangle fully inside the shape; the label goes here. */
  labelBox: Box;
  /** Corner radius for rounded (storage) outlines: half the thinnest cell, like a pill. */
  radius: number;
}

const key = (r: number, c: number) => `${r},${c}`;

/** True when all cells are connected through shared edges (no diagonal-only contact). */
export function isConnected(cells: Cell[]): boolean {
  if (cells.length === 0) return true;
  const set = new Set(cells.map((c) => key(c.row, c.col)));
  const seen = new Set<string>([key(cells[0]!.row, cells[0]!.col)]);
  const queue = [cells[0]!];
  while (queue.length) {
    const { row, col } = queue.pop()!;
    for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const k = key(row + dr, col + dc);
      if (set.has(k) && !seen.has(k)) {
        seen.add(k);
        queue.push({ row: row + dr, col: col + dc });
      }
    }
  }
  return seen.size === set.size;
}

/** Build the outline of a set of cells, gaps between neighbouring cells included. */
export function buildShape(cells: Cell[], g: TrackGeometry): Shape {
  const set = new Set(cells.map((c) => key(c.row, c.col)));
  const has = (r: number, c: number) => set.has(key(r, c));
  const cellRight = (c: number) => g.colX[c]! + g.colW[c]!;
  const cellBottom = (r: number) => g.rowY[r]! + g.rowH[r]!;

  // Union of rectangles: every cell plus the gaps it shares with neighbours of the same node.
  const rects: Box[] = [];
  for (const { row: r, col: c } of cells) {
    const x0 = g.colX[c]!;
    const y0 = g.rowY[r]!;
    const x1 = has(r, c + 1) ? g.colX[c + 1]! : cellRight(c);
    const y1 = has(r + 1, c) ? g.rowY[r + 1]! : cellBottom(r);
    rects.push({ x: x0, y: y0, w: x1 - x0, h: cellBottom(r) - y0 });
    rects.push({ x: x0, y: y0, w: cellRight(c) - x0, h: y1 - y0 });
    if (has(r, c + 1) && has(r + 1, c) && has(r + 1, c + 1)) rects.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
  }

  const radius = Math.min(...cells.map((c) => Math.min(g.colW[c.col]!, g.rowH[c.row]!) / 2));
  return { loops: outline(rects), labelBox: largestRect(cells, has, g), radius };
}

/** Trace the boundary of a union of axis-aligned rectangles as clockwise loops (y down). */
function outline(rects: Box[]): Point[][] {
  const xs = [...new Set(rects.flatMap((r) => [r.x, r.x + r.w]))].sort((a, b) => a - b);
  const ys = [...new Set(rects.flatMap((r) => [r.y, r.y + r.h]))].sort((a, b) => a - b);
  const inside = (i: number, j: number) => {
    if (i < 0 || j < 0 || i >= xs.length - 1 || j >= ys.length - 1) return false;
    const cx = (xs[i]! + xs[i + 1]!) / 2;
    const cy = (ys[j]! + ys[j + 1]!) / 2;
    return rects.some((r) => cx > r.x && cx < r.x + r.w && cy > r.y && cy < r.y + r.h);
  };

  // Directed boundary edges, keyed by start point.
  const edges = new Map<string, Point[]>();
  const add = (a: Point, b: Point) => {
    const k = `${a.x},${a.y}`;
    edges.set(k, [...(edges.get(k) ?? []), b]);
  };
  for (let i = 0; i < xs.length - 1; i++) {
    for (let j = 0; j < ys.length - 1; j++) {
      if (!inside(i, j)) continue;
      const [x0, x1, y0, y1] = [xs[i]!, xs[i + 1]!, ys[j]!, ys[j + 1]!];
      if (!inside(i, j - 1)) add({ x: x0, y: y0 }, { x: x1, y: y0 });
      if (!inside(i + 1, j)) add({ x: x1, y: y0 }, { x: x1, y: y1 });
      if (!inside(i, j + 1)) add({ x: x1, y: y1 }, { x: x0, y: y1 });
      if (!inside(i - 1, j)) add({ x: x0, y: y1 }, { x: x0, y: y0 });
    }
  }

  const loops: Point[][] = [];
  for (;;) {
    const startKey = [...edges.keys()].find((k) => edges.get(k)!.length > 0);
    if (!startKey) break;
    const [sx, sy] = startKey.split(",").map(Number) as [number, number];
    const loop: Point[] = [{ x: sx, y: sy }];
    let k = startKey;
    for (;;) {
      const next = edges.get(k)!.shift()!;
      const nk = `${next.x},${next.y}`;
      if (nk === startKey) break;
      loop.push(next);
      k = nk;
    }
    loops.push(dropCollinear(loop));
  }
  return loops;
}

function dropCollinear(loop: Point[]): Point[] {
  return loop.filter((p, i) => {
    const a = loop[(i - 1 + loop.length) % loop.length]!;
    const b = loop[(i + 1) % loop.length]!;
    return !((a.x === p.x && p.x === b.x) || (a.y === p.y && p.y === b.y));
  });
}

/** Largest (by px area) rectangle of cells fully inside the set. */
function largestRect(cells: Cell[], has: (r: number, c: number) => boolean, g: TrackGeometry): Box {
  const rows = cells.map((c) => c.row);
  const cols = cells.map((c) => c.col);
  const [r0, r1, c0, c1] = [Math.min(...rows), Math.max(...rows), Math.min(...cols), Math.max(...cols)];
  let best: Box = { x: 0, y: 0, w: 0, h: 0 };
  for (let a = r0; a <= r1; a++)
    for (let b = a; b <= r1; b++)
      for (let c = c0; c <= c1; c++)
        for (let d = c; d <= c1; d++) {
          let full = true;
          for (let r = a; r <= b && full; r++) for (let q = c; q <= d && full; q++) full = has(r, q);
          if (!full) continue;
          const box = {
            x: g.colX[c]!,
            y: g.rowY[a]!,
            w: g.colX[d]! + g.colW[d]! - g.colX[c]!,
            h: g.rowY[b]! + g.rowH[b]! - g.rowY[a]!,
          };
          if (box.w * box.h > best.w * best.h) best = box;
        }
  return best;
}

/** Center of the longest outline segment lying on the given side of the bounding box. */
export function shapePort(shape: Shape, box: Box, side: Side): Point | null {
  let best: { len: number; p: Point } | null = null;
  for (const loop of shape.loops) {
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i]!;
      const b = loop[(i + 1) % loop.length]!;
      const onSide =
        side === "top" ? a.y === box.y && b.y === box.y :
        side === "bottom" ? a.y === box.y + box.h && b.y === box.y + box.h :
        side === "left" ? a.x === box.x && b.x === box.x :
        a.x === box.x + box.w && b.x === box.x + box.w;
      if (!onSide) continue;
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (!best || len > best.len) best = { len, p: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
    }
  }
  return best?.p ?? null;
}

/**
 * Where a line crosses the shape: its ranges inside the outline, in order. `vertical`: the line
 * x = `at` (ranges of y), else the line y = `at` (ranges of x).
 */
export function shapeSpans(shape: Shape, box: Box, vertical: boolean, at: number): [number, number][] {
  const [across, along] = vertical ? (["x", "y"] as const) : (["y", "x"] as const);
  // On the bounding box's own border the line would only touch the outline: look just inside.
  const [lo, size] = vertical ? [box.x, box.w] : [box.y, box.h];
  const v = Math.min(Math.max(at, lo + 0.01), lo + size - 0.01);
  const cuts: number[] = [];
  for (const loop of shape.loops) {
    loop.forEach((a, i) => {
      const b = loop[(i + 1) % loop.length]!;
      if (a[across] <= v !== b[across] <= v) cuts.push(a[along]);
    });
  }
  cuts.sort((a, b) => a - b);
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < cuts.length; i += 2) out.push([cuts[i]!, cuts[i + 1]!]);
  return out;
}

/** Point `offset` percent along a side of the bounding box, moved inward onto the outline. */
export function shapePortAt(shape: Shape, box: Box, side: Side, offset: number): Point | null {
  const vertical = side === "top" || side === "bottom";
  const at = vertical ? box.x + (box.w * offset) / 100 : box.y + (box.h * offset) / 100;
  const spans = shapeSpans(shape, box, vertical, at);
  if (!spans.length) return null;
  const v = side === "top" || side === "left" ? spans[0]![0] : spans[spans.length - 1]![1];
  return vertical ? { x: at, y: v } : { x: v, y: at };
}

/**
 * Rectangles covering exactly the shape: its horizontal and its vertical slabs. Both, so that a
 * line along the seam between two slabs of one kind still runs through one of the other.
 */
export function shapeRects(shape: Shape, box: Box): Box[] {
  const slabs = (vertical: boolean) => {
    const at = [...new Set(shape.loops.flat().map((p) => (vertical ? p.x : p.y)))].sort((a, b) => a - b);
    return at.slice(1).flatMap((to, i) => {
      const from = at[i]!;
      return shapeSpans(shape, box, vertical, (from + to) / 2).map(([a, b]) =>
        vertical ? { x: from, y: a, w: to - from, h: b - a } : { x: a, y: from, w: b - a, h: to - from },
      );
    });
  };
  return [...slabs(false), ...slabs(true)];
}
