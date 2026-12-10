import { error, warning, type Diagnostic } from "../../diagnostics.js";
import { kindHome, sequenceError, type Model, type ModelNode } from "../../model.js";
import type { Box, TableLayout } from "../../layout/grid.js";
import { DEFAULTS, figure, labelBlock, labelPlacement, placeLabel, storageRadius } from "../../layout/grid.js";
import type { Point, RoutedEdge } from "../../layout/route.js";
import type { Style } from "../../render/theme.js";
import { attrs, loopsD, n, pathD, shapeAttrs, textBlock } from "../../render/svg.js";
import { lineWidth, wrapRich, type RichLine } from "../../render/rich.js";
import type { MeasureText } from "../../render/text.js";
import type { DiagramType, RenderContext } from "../registry.js";

const ACCESS = new Set(["->", "<-", "<->"]);
const ARROW_LEN = 11;
const ARROW_HALF = 5;
/** Depth of the concave notch in the arrowhead's back edge, relative to its length. */
const ARROW_NOTCH = 0.15;
/** How far the line is pulled back from the tip: it ends inside the filled part. */
const LINE_INSET = ARROW_LEN * (1 - ARROW_NOTCH) - 1;
const CHANNEL_R = 8;

/** FMC block diagram: agents, storages, access edges and channels. */
export const fmcBlock: DiagramType = {
  name: "fmc-block",

  validate(model: Model): Diagnostic[] {
    const out: Diagnostic[] = [];
    for (const node of model.nodes.values()) {
      if (node.kind !== "agent" && node.kind !== "storage") {
        out.push(error(`"${node.kind}" belongs to ${kindHome(node.kind)}; block diagrams have agent and storage`, node.loc));
        continue;
      }
      for (const a of node.attrs) {
        if (a.key === "shape" || a.key === "start") out.push(warning(`"${a.key}" only applies to state diagram nodes`, a.loc));
      }
      if (node.attributes.length) out.push(error(`Attributes belong to entity sets of ER diagrams (diagram fmc-er)`, node.loc));
      const seq = sequenceError(node);
      if (seq) out.push(error(seq, node.loc));
      for (const f of node.flags) {
        if (f === "marked" || f === "stack" || f === "return") out.push(error(`"${f}" belongs to Petri nets (diagram fmc-petri)`, node.idLoc));
        if (f === "reified" || f === "structure") out.push(error(`"${f}" belongs to ER diagrams (diagram fmc-er)`, node.idLoc));
      }
      if (node.kind === "storage" && node.flags.includes("human")) {
        out.push(error(`Only agents can be human ("${node.id}" is a storage)`, node.idLoc));
      }
      if (node.table && node.kind !== "storage") {
        out.push(error(`Only storages can have a table ("${node.id}" is an agent)`, node.table.loc));
      }
      if (node.kind === "agent") {
        for (const a of node.attrs) {
          if (a.key === "corner-radius") out.push(warning(`corner-radius has no effect on agents (FMC agents are angular)`, a.loc));
        }
      }
    }
    for (const p of model.partitions) out.push(error(`partition belongs to ER diagrams (diagram fmc-er)`, p.loc));
    for (const e of model.edges) {
      if (e.partition !== undefined) continue;
      if (e.op === "--") {
        out.push(error(`"--" belongs to ER diagrams; block diagrams use ->, <-, <->, -o- and -R>`, e.loc));
        continue;
      }
      const a = model.nodes.get(e.from.id);
      const b = model.nodes.get(e.to.id);
      if (!a || !b) continue; // reported by buildModel
      if (a === b) {
        out.push(error(`Edge connects "${a.id}" to itself`, e.loc));
        continue;
      }
      if (ACCESS.has(e.op)) {
        if (a.kind === b.kind) {
          out.push(
            error(
              `Access "${e.op}" must connect an agent and a storage, but "${a.id}" and "${b.id}" are both ${a.kind}s` +
                (a.kind === "agent" ? ` (use -o- or -R> for agent-to-agent channels)` : ""),
              e.loc,
            ),
          );
        }
      } else if (a.kind !== "agent" || b.kind !== "agent") {
        const bad = a.kind !== "agent" ? a : b;
        out.push(error(`Channel "${e.op}" must connect two agents, but "${bad.id}" is a ${bad.kind}`, e.loc));
      }
    }
    return out;
  },

  renderNode(ctx: RenderContext, node: ModelNode, box: Box): string {
    const s = ctx.layout.styles.get(node.id)!;
    const lines = ctx.layout.labels.get(node.id) ?? wrapRich(node.label, Infinity, s, ctx.measure);

    const stacked = node.flags.includes("stacked");
    const st = stacked ? DEFAULTS.stack : 0;
    const main = box;
    // FMC: storages are "rounded" (pill shape), agents angular.
    const rx = ctx.layout.radii.get(node.id) ?? (node.kind === "storage" ? storageRadius(main) : 0);
    const dash = node.flags.includes("variant") ? "6 4" : undefined;
    const shape = ctx.layout.shapes.get(node.id);
    const rect = (b: Box) => {
      if (shape) {
        // Non-rectangular span: outline of the cells, shifted like `b` (used for the stacked copy).
        const dx = b.x - main.x;
        const dy = b.y - main.y;
        const loops = shape.loops.map((l) => l.map((p) => ({ x: p.x + dx, y: p.y + dy })));
        // Storages: round every corner like a pill (half the thinnest cell).
        const d = loopsD(loops, node.kind === "storage" ? (s.cornerRadius ?? shape.radius) : 0);
        return `<path${attrs({ d, "fill-rule": "evenodd" })}${shapeAttrs(s, { "stroke-dasharray": dash })}/>`;
      }
      return `<rect${attrs({ x: b.x, y: b.y, width: b.w, height: b.h, rx: rx || undefined })}${shapeAttrs(s, {
        "stroke-dasharray": dash,
      })}/>`;
    };

    const parts: string[] = [];
    // Stacked copy sits behind, offset up-right into the gap, so the main box keeps its cell.
    if (stacked) parts.push(rect({ ...main, x: main.x + st, y: main.y - st }));
    parts.push(rect(main));

    parts.push(...label(ctx, node, shape?.labelBox ?? main, lines, s));
    const table = ctx.layout.tables.get(node.id);
    if (table) parts.push(drawTable(table, s));

    return `<g${attrs({ "data-id": node.id, class: `am-${node.kind}` })}>${parts.join("")}</g>`;
  },

  renderEdge(ctx: RenderContext, route: RoutedEdge): string {
    const s = ctx.edgeStyle(route);
    const { edge } = route;
    let pts = route.points;
    const parts: string[] = [];

    if (edge.op === "<->") return modifyAccess(ctx, route, s);

    const headEnd = edge.op === "->";
    const headStart = edge.op === "<-";
    if (headEnd) {
      parts.push(arrowHead(pts[pts.length - 2]!, pts[pts.length - 1]!, s));
      pts = shorten(pts, "end");
    }
    if (headStart) {
      parts.push(arrowHead(pts[1]!, pts[0]!, s));
      pts = shorten(pts, "start");
    }
    parts.unshift(
      `<path${attrs({ d: pathD(pts, s.cornerRadius ?? 0), fill: "none", stroke: s.stroke, "stroke-width": s.strokeWidth })}/>`,
    );

    const { p, dir } = route.anchor;
    const normal = canonicalNormal(dir);
    const channel = edge.op === "-o-" || edge.op === "-R>";
    if (channel) {
      parts.push(
        // A channel is a location (passive node), so it gets the heavy node outline.
        `<circle${attrs({
          cx: p.x,
          cy: p.y,
          r: CHANNEL_R,
          fill: ctx.theme.background,
          stroke: s.stroke,
          "stroke-width": ctx.theme.styles.storage.strokeWidth,
        })}/>`,
      );
    }
    const SIDE = { top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };
    const same = (u: Point | null, v: Point) => !!u && Math.abs(u.x - v.x) < 0.01 && Math.abs(u.y - v.y) < 0.01;
    const flip = (v: Point) => ({ x: -v.x, y: -v.y });
    // On a bend (channel-at: bend) two of the four sides hold the line itself.
    const path = route.points;
    const bend = path.findIndex((q, i) => i > 0 && i < path.length - 1 && same(q, p));
    const toward = (q: Point) => {
      const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
      return { x: (q.x - p.x) / len, y: (q.y - p.y) / len };
    };
    const occupied = bend > 0 ? [toward(path[bend - 1]!), toward(path[bend + 1]!)] : [];
    const free = (v: Point) => !occupied.some((o) => same(o, v));
    let labelSide = edgeLabelSide(normal, s);
    if (bend > 0) {
      if (s.labelSide && s.labelSide !== "center") labelSide = SIDE[s.labelSide];
      else if (!s.labelSide) labelSide = [flip(normal), normal, ...Object.values(SIDE)].find(free) ?? labelSide;
    }
    // The R marker goes on a side the label (and, on a bend, the line) does not use.
    const markerSide = s.rMarker
      ? SIDE[s.rMarker]
      : ([normal, flip(normal), ...Object.values(SIDE)].find((v) => free(v) && !same(labelSide, v)) ?? normal);
    // On a bend the marker sits beside one of the two segments (the one running across its
    // side); the arrow follows that segment in request direction.
    let markerDir = dir;
    if (bend > 0) {
      const out = toward(path[bend + 1]!);
      if (Math.abs(out.x * markerSide.x + out.y * markerSide.y) < 0.01) markerDir = out;
    }
    if (edge.op === "-R>") parts.push(requestMarker(ctx, p, markerDir, markerSide, s));
    if (edge.label) {
      const offset = channel ? CHANNEL_R + 6 : 6;
      parts.push(edgeLabel(ctx, edge.label, p, labelSide, offset, s));
    }

    return `<g${attrs({ class: "am-edge", "data-from": edge.from.id, "data-to": edge.to.id })}>${parts.join("")}</g>`;
  },
};

/**
 * Label text plus optional human figure (left/right/top/bottom of the text), placed in
 * the box by the node's label position (`label: top center`, default per node kind).
 */
export function label(ctx: RenderContext, node: ModelNode, box: Box, lines: RichLine[], s: Style): string[] {
  const pl = labelPlacement(node, s);
  const { bw, bh, tw, th } = labelBlock(node, lines, s, ctx.measure);
  const { x: x0, y: y0 } = placeLabel(box, pl, bw, bh);
  const f = figure(s);
  // Horizontal alignment of text and figure inside the block.
  const alignX = (w: number) => (pl.align === "start" ? x0 : pl.align === "end" ? x0 + bw - w : x0 + (bw - w) / 2);

  let tx = alignX(tw);
  let tcy = y0 + bh / 2;
  let fig: Point | null = null;
  switch (node.humanSide) {
    case "left":
      fig = { x: x0 + f.w / 2, y: y0 + bh / 2 };
      tx = x0 + f.besideW;
      break;
    case "right":
      fig = { x: x0 + bw - f.w / 2, y: y0 + bh / 2 };
      tx = x0;
      break;
    case "top":
      fig = { x: alignX(f.w) + f.w / 2, y: y0 + f.h / 2 };
      tcy = y0 + f.aboveH + th / 2;
      break;
    case "bottom":
      fig = { x: alignX(f.w) + f.w / 2, y: y0 + th + (f.aboveH - f.h) + f.h / 2 };
      tcy = y0 + th / 2;
      break;
  }

  // Lists are left-aligned inside the (positioned) label block.
  const list = lines.some((l) => l.list);
  const anchor = list || pl.align === "start" ? "start" : pl.align === "end" ? "end" : "middle";
  const textX = anchor === "start" ? tx : anchor === "end" ? tx + tw : tx + tw / 2;
  const out: string[] = [];
  if (fig) out.push(humanIcon(fig.x, fig.y, s));
  out.push(textBlock(lines, textX, tcy, s, anchor));
  return out;
}

/** FMC stick figure (arms raised), `s.humanSize` tall, centered on (`x`, `cy`). */
function humanIcon(x: number, cy: number, s: Style): string {
  // Drawn on a 22-unit-high grid, then scaled.
  const k = s.humanSize / 22;
  const top = cy - 11 * k;
  const X = (dx: number) => n(x + dx * k);
  const Y = (dy: number) => n(top + dy * k);
  const st = attrs({
    fill: "none",
    stroke: s.stroke,
    "stroke-width": Math.max(1.3, 1.1 * k),
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
  });
  return (
    `<g class="am-human">` +
    `<circle${attrs({ cx: x, cy: top + 3.5 * k, r: 3.5 * k })}${st}/>` +
    `<path${attrs({
      d:
        `M${X(0)} ${Y(7)} V${Y(15)} ` +
        `M${X(-6)} ${Y(6)} L${X(0)} ${Y(11)} L${X(6)} ${Y(6)} ` +
        `M${X(0)} ${Y(15)} L${X(-4.5)} ${Y(22)} M${X(0)} ${Y(15)} L${X(4.5)} ${Y(22)}`,
    })}${st}/>` +
    `</g>`
  );
}

/** Filled arrowhead with a concave back edge, tip at `tip`, pointing away from `from`. */
export function arrowHead(from: Point, tip: Point, s: Style, size = ARROW_LEN, half = ARROW_HALF): string {
  const len = Math.hypot(tip.x - from.x, tip.y - from.y) || 1;
  const d = { x: (tip.x - from.x) / len, y: (tip.y - from.y) / len };
  const base = { x: tip.x - d.x * size, y: tip.y - d.y * size };
  const l = { x: base.x - d.y * half, y: base.y + d.x * half };
  const r = { x: base.x + d.y * half, y: base.y - d.x * half };
  // Concave back edge: quadratic curve whose control point sits twice the notch depth inside.
  const c = { x: base.x + d.x * size * ARROW_NOTCH * 2, y: base.y + d.y * size * ARROW_NOTCH * 2 };
  const path = `M${n(tip.x)} ${n(tip.y)} L${n(l.x)} ${n(l.y)} Q${n(c.x)} ${n(c.y)} ${n(r.x)} ${n(r.y)} Z`;
  return `<path${attrs({ d: path, fill: s.stroke, stroke: "none" })}/>`;
}

/** Pull the first/last point back so the line ends at the arrowhead base. */
export function shorten(points: Point[], at: "start" | "end"): Point[] {
  const pts = points.map((p) => ({ ...p }));
  const [i, j] = at === "end" ? [pts.length - 1, pts.length - 2] : [0, 1];
  const a = pts[i]!;
  const b = pts[j]!;
  const len = Math.hypot(a.x - b.x, a.y - b.y);
  if (len > ARROW_LEN) {
    a.x -= ((a.x - b.x) / len) * LINE_INSET;
    a.y -= ((a.y - b.y) / len) * LINE_INSET;
  }
  return pts;
}

/**
 * FMC request/response abbreviation: a small "R" next to a small arrowhead pointing
 * in request direction, placed beside the channel circle (always laid out horizontally).
 */
function requestMarker(ctx: RenderContext, p: Point, dir: Point, normal: Point, s: Style): string {
  const fontSize = Math.round(s.fontSize);
  // "R" and the arrow line up along the line, the arrow ahead in request direction:
  // `R▶` beside a horizontal line, `▲` over `R` beside a vertical one.
  const vertical = Math.abs(dir.y) > 0.5;
  // Distance from the circle to the marker's middle: half the marker's extent across the line.
  const across = vertical ? 4 : fontSize * 0.5;
  const off = CHANNEL_R + 4 + across;
  const c = { x: p.x + normal.x * off, y: p.y + normal.y * off };
  const step = vertical ? fontSize * 0.45 : 5;
  const r = { x: c.x - dir.x * step, y: c.y - dir.y * step };
  const a = { x: c.x + dir.x * step, y: c.y + dir.y * step };
  const tip = { x: a.x + dir.x * 4, y: a.y + dir.y * 4 };
  const back = { x: a.x - dir.x * 4, y: a.y - dir.y * 4 };
  const [hw, hh] = vertical ? [6, fontSize + 4] : [11, fontSize * 0.7];
  ctx.extend({ x: c.x - hw, y: c.y - hh, w: hw * 2, h: hh * 2 });
  return (
    `<text${attrs({
      x: r.x,
      y: r.y + fontSize * 0.35,
      "font-family": s.fontFamily,
      "font-size": fontSize,
      fill: s.color,
      "text-anchor": "middle",
    })}>R</text>` + arrowHead(back, tip, s, 8, 4)
  );
}

/**
 * FMC modifying (read/write) access on a storage: two directed edges in opposite
 * directions. Straight connections become two arcs, bent ones two parallel lines.
 */
function modifyAccess(ctx: RenderContext, route: RoutedEdge, s: Style): string {
  const pts = route.points;
  const line = (d: string) =>
    `<path${attrs({ d, fill: "none", stroke: s.stroke, "stroke-width": s.strokeWidth, "stroke-linejoin": "round" })}/>`;
  const parts: string[] = [];
  let labelOffset = 14;

  // Lens only on straight routes (the router prefers them for <->): symmetric and axis-aligned.
  if (pts.length === 2) {
    const [a, b] = [pts[0]!, pts[1]!];
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const d = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
    const nrm = { x: -d.y, y: d.x };
    // Lens shape (FMC reference): each arc leaves its node a little off-center, bulges
    // outward and enters the other node at an angle; arrowheads follow the curve.
    const spread = Math.min(Math.max(len * 0.12, 5), 10);
    const bulge = Math.min(Math.max(len * 0.35, 12), 26);
    // Cubic midpoint sits at spread + 3/4 of the bulge; keep the label clear of it.
    labelOffset = spread + bulge * 0.75 + 8;
    for (const sign of [1, -1]) {
      const [from, to] = sign === 1 ? [a, b] : [b, a];
      const dir = { x: d.x * sign, y: d.y * sign };
      const off = (p: Point, k: number) => ({ x: p.x + nrm.x * k * sign, y: p.y + nrm.y * k * sign });
      const p0 = off(from, spread);
      const p3 = off(to, spread);
      const c1 = off({ x: p0.x + dir.x * len * 0.3, y: p0.y + dir.y * len * 0.3 }, bulge);
      const c2 = off({ x: p3.x - dir.x * len * 0.3, y: p3.y - dir.y * len * 0.3 }, bulge);
      parts.push(arrowHead(c2, p3, s));
      const [q0, q1, q2, q3] = trimCubicEnd(p0, c1, c2, p3, LINE_INSET);
      parts.unshift(line(`M${n(q0.x)} ${n(q0.y)} C${n(q1.x)} ${n(q1.y)} ${n(q2.x)} ${n(q2.y)} ${n(q3.x)} ${n(q3.y)}`));
    }
  } else {
    // Bent path: two parallel lines that bulge apart into a lens on the longest segment.
    const lens = longestSegment(pts);
    const segLen = Math.hypot(pts[lens + 1]!.x - pts[lens]!.x, pts[lens + 1]!.y - pts[lens]!.y);
    const bulge = Math.min(Math.max(segLen * 0.35, 12), 26);
    labelOffset = 3 + bulge * 0.75 + 8;
    for (const sign of [1, -1]) {
      let p = bulgeSegment(offsetPolyline(pts, 3 * sign), lens, bulge * sign);
      if (sign === -1) p = p.reverse();
      parts.push(arrowHead(p[p.length - 2]!, p[p.length - 1]!, s));
      parts.unshift(line(pathD(shorten(p, "end"), s.cornerRadius ?? 0)));
    }
  }

  const { edge } = route;
  if (edge.label) {
    const { p, dir } = route.anchor;
    parts.push(edgeLabel(ctx, edge.label, p, edgeLabelSide(canonicalNormal(dir), s), labelOffset, s));
  }
  return `<g${attrs({ class: "am-edge", "data-from": edge.from.id, "data-to": edge.to.id })}>${parts.join("")}</g>`;
}

function longestSegment(pts: Point[]): number {
  let best = 0;
  let max = -1;
  for (let i = 0; i + 1 < pts.length; i++) {
    const len = Math.hypot(pts[i + 1]!.x - pts[i]!.x, pts[i + 1]!.y - pts[i]!.y);
    if (len > max) [max, best] = [len, i];
  }
  return best;
}

/**
 * Replace segment `i` of a polyline by a sampled cubic that bulges sideways by `bulge`
 * (positive = to the left of the direction of travel), so the line keeps its corners elsewhere.
 */
function bulgeSegment(pts: Point[], i: number, bulge: number): Point[] {
  const a = pts[i]!;
  const b = pts[i + 1]!;
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const d = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
  const nrm = { x: -d.y, y: d.x };
  const c1 = { x: a.x + d.x * len * 0.3 + nrm.x * bulge, y: a.y + d.y * len * 0.3 + nrm.y * bulge };
  const c2 = { x: b.x - d.x * len * 0.3 + nrm.x * bulge, y: b.y - d.y * len * 0.3 + nrm.y * bulge };
  const steps = Math.max(8, Math.round(len / 12));
  const curve: Point[] = [];
  for (let k = 1; k < steps; k++) {
    const t = k / steps;
    const u = 1 - t;
    curve.push({
      x: u * u * u * a.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * b.x,
      y: u * u * u * a.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * b.y,
    });
  }
  return [...pts.slice(0, i + 1), ...curve, ...pts.slice(i + 1)];
}

/** Cut a cubic Bézier so it ends `dist` px (straight-line) before its end point. */
function trimCubicEnd(p0: Point, p1: Point, p2: Point, p3: Point, dist: number): [Point, Point, Point, Point] {
  const at = (t: number) => {
    const u = 1 - t;
    return {
      x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
      y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
    };
  };
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 30; i++) {
    const m = (lo + hi) / 2;
    const q = at(m);
    if (Math.hypot(p3.x - q.x, p3.y - q.y) > dist) lo = m;
    else hi = m;
  }
  // De Casteljau split at t: the first half's control points.
  const t = lo;
  const mix = (a: Point, b: Point) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  const a1 = mix(p0, p1);
  const b1 = mix(p1, p2);
  const c1 = mix(p2, p3);
  const a2 = mix(a1, b1);
  const b2 = mix(b1, c1);
  return [p0, a1, a2, mix(a2, b2)];
}

/** Offset an orthogonal polyline sideways by `d` (mitred corners). */
function offsetPolyline(pts: Point[], d: number): Point[] {
  const normals = pts.slice(1).map((b, i) => {
    const a = pts[i]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return { x: -(b.y - a.y) / len, y: (b.x - a.x) / len };
  });
  return pts.map((p, i) => {
    const n1 = normals[i - 1];
    const n2 = normals[i];
    const o = n1 && n2 ? { x: n1.x + n2.x, y: n1.y + n2.y } : (n1 ?? n2)!;
    return { x: p.x + o.x * d, y: p.y + o.y * d };
  });
}

/** Normal pointing up for horizontal lines and right for vertical ones. */
export function canonicalNormal(dir: Point): Point {
  const nrm = { x: -dir.y, y: dir.x };
  if (Math.abs(nrm.y) > Math.abs(nrm.x)) return nrm.y > 0 ? { x: -nrm.x, y: -nrm.y } : nrm;
  return nrm.x < 0 ? { x: -nrm.x, y: -nrm.y } : nrm;
}

/**
 * Side of the edge the label goes on, as a unit vector; null = on the line itself.
 * `label: top|bottom` applies to horizontal lines, `left|right` to vertical ones; other
 * sides fall back to the default: below horizontal lines, left of vertical ones
 * (opposite the R marker, which sits on `normal`).
 */
export function edgeLabelSide(normal: Point, s: Style): Point | null {
  const horizontalLine = Math.abs(normal.y) > Math.abs(normal.x);
  const fallback = { x: -normal.x, y: -normal.y };
  switch (s.labelSide) {
    case "center":
      return null;
    case "top":
    case "bottom":
      return horizontalLine ? { x: 0, y: s.labelSide === "top" ? -1 : 1 } : fallback;
    case "left":
    case "right":
      return horizontalLine ? fallback : { x: s.labelSide === "left" ? -1 : 1, y: 0 };
    default:
      return fallback;
  }
}

export function edgeLabel(ctx: RenderContext, text: string, p: Point, side: Point | null, offset: number, s: Style): string {
  const { measure } = ctx;
  const lines = wrapRich(text, Infinity, s, measure);
  const blockH = lines.length * s.fontSize * 1.25;
  if (!side) {
    // On the line: knock out the line behind the text.
    const w = Math.max(...lines.map((l) => lineWidth(l, s, measure))) + 6;
    const h = lines.length * s.fontSize * 1.25 + 2;
    ctx.extend({ x: p.x - w / 2, y: p.y - h / 2, w: w, h: h });
    const bg = `<rect${attrs({ x: p.x - w / 2, y: p.y - h / 2, width: w, height: h, fill: ctx.theme.background })}/>`;
    return bg + textBlock(lines, p.x, p.y, s, "middle");
  }
  const x = p.x + side.x * offset;
  const y = p.y + side.y * offset;
  // The label block sits beside the line; `align` aligns the lines inside the block.
  const bw = Math.max(...lines.map((l) => lineWidth(l, s, measure)));
  const left = side.x < 0 ? x - bw : side.x > 0 ? x : x - bw / 2;
  const align = s.labelAlign ?? (side.x < 0 ? "end" : side.x > 0 ? "start" : "center");
  const [tx, anchor] =
    align === "start" ? [left, "start" as const] : align === "end" ? [left + bw, "end" as const] : [left + bw / 2, "middle" as const];
  // Line runs horizontally: put the label above or below it (half the block height, approx.).
  const h = s.fontSize * 0.6 + ((lines.length - 1) * s.fontSize * 1.25) / 2;
  const cy = side.y < 0 ? y - h : side.y > 0 ? y + h : y;
  ctx.extend({ x: left, y: cy - blockH / 2, w: bw, h: blockH });
  return textBlock(lines, tx, cy, s, anchor);
}

/** Table inside a storage: grid lines, a tinted bold header, cells aligned per column. */
function drawTable(t: TableLayout, s: Style): string {
  const { box } = t;
  const line = (x1: number, y1: number, x2: number, y2: number, w = 1) =>
    `<line${attrs({ x1, y1, x2, y2, stroke: s.stroke, "stroke-width": w })}/>`;
  const parts: string[] = [];
  const rows = [...(t.header ? [t.header] : []), ...t.rows];
  if (t.header) {
    parts.push(`<rect${attrs({ x: box.x, y: box.y, width: box.w, height: t.rowH[0]!, fill: s.stroke, "fill-opacity": 0.08 })}/>`);
  }
  let y = box.y;
  rows.forEach((cells, ri) => {
    const h = t.rowH[ri]!;
    let x = box.x;
    cells.forEach((lines, ci) => {
      const w = t.colW[ci]!;
      const a = t.align[ci] ?? "left";
      const pad = 6;
      const tx = a === "left" ? x + pad : a === "right" ? x + w - pad : x + w / 2;
      const anchor = a === "left" ? "start" : a === "right" ? "end" : "middle";
      parts.push(textBlock(lines, tx, y + h / 2, t.style, anchor));
      x += w;
    });
    if (ri > 0) parts.push(line(box.x, y, box.x + box.w, y, ri === 1 && t.header ? 1.5 : 1));
    y += h;
  });
  let x = box.x;
  for (const w of t.colW.slice(0, -1)) parts.push(line((x += w), box.y, x, box.y + box.h));
  parts.push(`<rect${attrs({ x: box.x, y: box.y, width: box.w, height: box.h, fill: "none", stroke: s.stroke, "stroke-width": 1 })}/>`);
  return `<g class="am-table">${parts.join("")}</g>`;
}
