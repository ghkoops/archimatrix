import { error, warning, type Diagnostic } from "../../diagnostics.js";
import { kindHome, relationParticipants, sequenceError, type Model, type ModelNode } from "../../model.js";
import type { Box } from "../../layout/grid.js";
import { DEFAULTS, RELATION, centeredText, isCircle, relationLabelAt, relationLabelSide, storageRadius } from "../../layout/grid.js";
import type { Point, RoutedEdge } from "../../layout/route.js";
import type { Style } from "../../render/theme.js";
import { attrs, n, pathD, shapeAttrs, textBlock } from "../../render/svg.js";
import { lineWidth, wrapRich } from "../../render/rich.js";
import type { DiagramType, RenderContext } from "../registry.js";
import { arrowHead, canonicalNormal, edgeLabel, edgeLabelSide, label } from "../fmc-block/index.js";

/**
 * FMC entity relationship diagram (value range structures): entity sets (rounded boxes or
 * circles, attributes listed under the name, nesting = partitioning), relations as small
 * squares on the arc between two entity sets (empty: n:m, arrow: 1:n, double arrow: 1:1)
 * or as nodes of their own (n-ary, `reified` inside a circle), cardinality ranges and roles
 * at the arc ends, and orthogonal partitioning (triangle) with `partition e: a b`.
 */
export const fmcEr: DiagramType = {
  name: "fmc-er",

  validate(model: Model): Diagnostic[] {
    const out: Diagnostic[] = [];
    const kindOf = (id: string) => model.nodes.get(id)?.kind;
    for (const node of model.nodes.values()) {
      if (node.kind !== "entity" && node.kind !== "relation") {
        out.push(error(`"${node.kind}" belongs to ${kindHome(node.kind)}; ER diagrams have entity and relation`, node.loc));
        continue;
      }
      if (node.table) out.push(error(`Only storages in block diagrams can have a table`, node.table.loc));
      const seq = sequenceError(node);
      if (seq) out.push(error(seq, node.loc));
      for (const f of node.flags) {
        const ok = (f === "structure" && node.kind === "entity") || (f === "reified" && node.kind === "relation");
        if (!ok) out.push(error(f === "variant" ? `"variant" (dashed outline: structure variance) only exists in block diagrams (diagram fmc-block)` : `"${f}" is not available on ${node.kind === "entity" ? "entity sets" : "relations"}`, node.idLoc));
      }
      if (node.kind === "relation") {
        if (node.children.length) out.push(error(`Relations cannot contain other nodes ("${node.id}")`, node.loc));
        if (node.attributes.length) out.push(error(`Attributes belong to entity sets, not to relation "${node.id}"`, node.loc));
      }
      // arrow: <participant> | both, on relation nodes only.
      const arrow = [...node.attrs].reverse().find((a) => a.key === "arrow");
      if (arrow && node.kind !== "relation") out.push(warning(`"arrow" only applies to relations`, arrow.loc));
      if (arrow && node.kind === "relation") {
        const target = String(arrow.values[0]);
        const others = relationParticipants(model, node.id);
        if (target === "both") {
          if (others.length !== 2) out.push(warning(`arrow: both (1:1) needs exactly two participants; "${node.id}" has ${others.length}`, arrow.loc));
        } else if (!others.includes(target)) {
          out.push(error(`arrow: "${target}" is not connected to relation "${node.id}" (expected one of: ${[...others, "both"].join(", ")})`, arrow.loc));
        }
      }
      for (const a of node.attrs) {
        if (a.key === "start") out.push(warning(`"start" only applies to state diagrams`, a.loc));
        if (a.key === "shape" && node.kind === "relation") out.push(warning(`"shape" has no effect on relations`, a.loc));
      }
    }
    for (const e of model.edges) {
      if (e.partition !== undefined) continue;
      const a = kindOf(e.from.id);
      const b = kindOf(e.to.id);
      if (!a || !b) continue; // reported by buildModel
      if (e.op === "-o-" || e.op === "-R>") {
        out.push(error(`"${e.op}" belongs to block diagrams; ER diagrams use -- (n:m), -> / <- (1:n) and <-> (1:1)`, e.loc));
        continue;
      }
      const relA = a === "relation";
      const relB = b === "relation";
      const reified = (id: string) => !!model.nodes.get(id)?.flags.includes("reified");
      // A reified relation is an entity set, so another relation may connect to it.
      if (relA && relB && !reified(e.from.id) && !reified(e.to.id)) {
        out.push(error(`An arc connects a relation with an entity set, not two relations`, e.loc));
      }
      else if ((relA || relB) && e.op !== "--") {
        const rel = relA ? e.from.id : e.to.id;
        const reified = model.nodes.get(rel)!.flags.includes("reified");
        // A reified relation is an entity set too: it can take part in other (binary) relations.
        if (!reified) out.push(error(`Arcs to relation "${rel}" are written with --; "${e.op}" makes a relation between two entity sets`, e.loc));
      }
    }
    for (const p of model.partitions) {
      const e = model.nodes.get(p.of.id);
      if (e && e.kind !== "entity") out.push(error(`Only entity sets can be partitioned ("${e.id}" is a ${e.kind})`, p.of.loc));
      for (const part of p.parts) {
        const q = model.nodes.get(part.id);
        if (!q || !e) continue;
        if (q.kind !== "entity") out.push(error(`Partitions are entity sets ("${q.id}" is a ${q.kind})`, part.loc));
        let inside = false;
        for (let x = q.parent; x; x = x.parent) if (x === e) inside = true;
        if (inside || q === e) {
          out.push(error(`"${q.id}" is nested in "${e.id}": nesting already is a partitioning; partition takes sets outside it`, part.loc));
        }
      }
    }
    return out;
  },

  renderNode(ctx: RenderContext, node: ModelNode, box: Box): string {
    const s = ctx.layout.styles.get(node.id)!;
    const lines = ctx.layout.labels.get(node.id) ?? wrapRich(node.label, Infinity, s, ctx.measure);
    const dash = node.flags.includes("structure") ? "6 4" : undefined;
    const parts: string[] = [];

    if (node.kind === "relation" && !node.flags.includes("reified")) {
      const sym = ctx.layout.symbols.get(node.id)!;
      parts.push(square(box.x + box.w / 2, box.y + box.h / 2, s, ctx.theme.background, s.stroke, sym.op, sym.dir));
      if (node.label) {
        const bw = Math.max(0, ...lines.map((l) => lineWidth(l, s, ctx.measure)));
        const bh = lines.length * s.fontSize * DEFAULTS.lineHeight;
        const side = relationLabelSide(s);
        const at = relationLabelAt(box, side, bw, bh);
        const anchor = side === "left" ? "end" : side === "right" ? "start" : "middle";
        const tx = anchor === "end" ? at.x + bw : anchor === "start" ? at.x : at.x + bw / 2;
        parts.push(textBlock(lines, tx, at.y + bh / 2, s, anchor));
      }
    } else if (isCircle(node, s)) {
      const r = box.w / 2;
      const cx = box.x + r;
      const cy = box.y + r;
      parts.push(`<circle${attrs({ cx, cy, r })}${shapeAttrs(s, { "stroke-dasharray": dash })}/>`);
      if (node.kind === "relation") {
        // Reified relation: its qualifier, and the relation symbol below it (placed by the layout).
        const sym = ctx.layout.symbols.get(node.id)!;
        if (node.label) parts.push(textBlock(lines, cx, sym.labelY, s, "middle"));
        const c = { x: sym.box.x + sym.box.w / 2, y: sym.box.y + sym.box.h / 2 };
        parts.push(square(c.x, c.y, s, ctx.theme.background, s.stroke, sym.op, sym.dir));
      } else {
        const t = centeredText(node, lines, s, box, ctx.measure);
        parts.push(textBlock(lines, t.x, t.y, s, "middle"));
      }
    } else {
      const rx = ctx.layout.radii.get(node.id) ?? storageRadius(box);
      parts.push(
        `<rect${attrs({ x: box.x, y: box.y, width: box.w, height: box.h, rx: rx || undefined })}${shapeAttrs(s, {
          "stroke-dasharray": dash,
        })}/>`,
      );
      parts.push(...label(ctx, node, box, lines, s));
    }
    return `<g${attrs({ "data-id": node.id, class: `am-${node.kind}` })}>${parts.join("")}</g>`;
  },

  renderEdge(ctx: RenderContext, route: RoutedEdge): string {
    const s = ctx.edgeStyle(route);
    const { edge } = route;
    const pts = route.points;
    const parts = [
      `<path${attrs({ d: pathD(pts, s.cornerRadius ?? 0), fill: "none", stroke: s.stroke, "stroke-width": s.strokeWidth })}/>`,
    ];
    const cls = edge.partition !== undefined ? "am-partition" : "am-edge";

    if (edge.partition !== undefined) {
      // The triangle once per partition (with its first arc), the criterion beside it.
      const p = ctx.layout.partitions.find((x) => x.index === edge.partition);
      const first = ctx.model.edges.find((x) => x.partition === edge.partition) === edge;
      if (p && first) parts.push(triangle(ctx, p.box, p.side, p.stem, s, ctx.model.partitions[p.index]!.label));
      return `<g${attrs({ class: cls, "data-to": edge.to.id })}>${parts.join("")}</g>`;
    }

    // Cardinality range and role, close to the entity set at each end.
    const ends: [Point, Point, string][] = [
      [pts[0]!, pts[1]!, [s.cardFrom, s.roleFrom].filter(Boolean).join(" ")],
      [pts[pts.length - 1]!, pts[pts.length - 2]!, [s.cardTo, s.roleTo].filter(Boolean).join(" ")],
    ];
    for (const [end, next, text] of ends) if (text) parts.push(endLabel(ctx, end, next, text, s));

    const kind = (id: string) => ctx.model.nodes.get(id);
    const arc = kind(edge.from.id)?.kind === "relation" || kind(edge.to.id)?.kind === "relation";
    // `--` to a relation node is a plain arc; everything else is a binary relation with its square.
    if (!(arc && edge.op === "--")) {
      const { p, dir } = route.anchor;
      parts.push(square(p.x, p.y, s, ctx.theme.background, s.stroke, edge.op, dir));
      if (edge.label) {
        const normal = canonicalNormal(dir);
        // Default: above horizontal lines, right of vertical ones (beside the square).
        const side = s.labelSide ? edgeLabelSide(normal, s) : (route.labelSide ?? normal);
        // Beside the rectangle: across it, its short half-side; along the line, its long one.
        const along = !!side && Math.abs(side.x * dir.x + side.y * dir.y) > 0.5;
        parts.push(edgeLabel(ctx, edge.label, p, side, (along ? RELATION.along : RELATION.across) / 2 + 5, s));
      }
    } else if (edge.label) {
      const { p, dir } = route.anchor;
      parts.push(edgeLabel(ctx, edge.label, p, s.labelSide ? edgeLabelSide(canonicalNormal(dir), s) : canonicalNormal(dir), 6, s));
    }
    return `<g${attrs({ class: cls, "data-from": edge.from.id, "data-to": edge.to.id })}>${parts.join("")}</g>`;
  },
};

/**
 * Relation symbol centered on (`x`, `y`), its long side along `dir`: empty (n:m), with an
 * arrow in direction `dir` for `->` (against it for `<-`), or a double arrow for `<->` (1:1).
 */
function square(
  x: number,
  y: number,
  s: Style,
  bg: string,
  stroke = s.stroke,
  op = "--",
  dir: Point = { x: 1, y: 0 },
  along = RELATION.along,
  across = RELATION.across,
): string {
  const horizontal = Math.abs(dir.x) > 0.5;
  const [w, h] = horizontal ? [along, across] : [across, along];
  const out = [
    `<rect${attrs({ x: x - w / 2, y: y - h / 2, width: w, height: h, fill: bg, stroke, "stroke-width": 1.5 })}/>`,
  ];
  const d = op === "<-" ? { x: -dir.x, y: -dir.y } : dir;
  const len = along / 2 - 5;
  const a = { x: x - d.x * len, y: y - d.y * len };
  const b = { x: x + d.x * len, y: y + d.y * len };
  const line = (p: Point, q: Point) =>
    `<path${attrs({ d: `M${n(p.x)} ${n(p.y)} L${n(q.x)} ${n(q.y)}`, stroke, "stroke-width": 1.2, fill: "none" })}/>`;
  const head = (from: Point, tip: Point) => arrowHead(from, tip, { ...s, stroke }, 6, 3.2);
  if (op === "->" || op === "<-") {
    out.push(line(a, { x: b.x - d.x * 3, y: b.y - d.y * 3 }), head(a, b));
  } else if (op === "<->") {
    out.push(line({ x: a.x + d.x * 3, y: a.y + d.y * 3 }, { x: b.x - d.x * 3, y: b.y - d.y * 3 }), head(a, b), head(b, a));
  }
  return out.join("");
}

/** Cardinality range / role next to the arc, just outside the entity set at `end`. */
function endLabel(ctx: RenderContext, end: Point, next: Point, text: string, s: Style): string {
  const len = Math.hypot(next.x - end.x, next.y - end.y) || 1;
  const d = { x: (next.x - end.x) / len, y: (next.y - end.y) / len };
  const lines = wrapRich(text, Infinity, s, ctx.measure);
  const w = Math.max(...lines.map((l) => lineWidth(l, s, ctx.measure)));
  const h = lines.length * s.fontSize * DEFAULTS.lineHeight;
  let x: number;
  let cy: number;
  let anchor: "start" | "end";
  if (Math.abs(d.y) > 0.5) {
    // Vertical arc: right of it (clear of a relation symbol), starting just off the entity set.
    x = end.x + RELATION.across / 2 + 3;
    anchor = "start";
    cy = d.y > 0 ? end.y + 4 + h / 2 : end.y - 4 - h / 2;
  } else {
    // Horizontal arc: above it, starting just off the entity set.
    cy = end.y - RELATION.across / 2 - 1 - h / 2;
    anchor = d.x > 0 ? "start" : "end";
    x = d.x > 0 ? end.x + 5 : end.x - 5;
  }
  ctx.extend({ x: anchor === "start" ? x : x - w, y: cy - h / 2, w, h });
  return textBlock(lines, x, cy, s, anchor);
}

/** Partition triangle: tip on the entity set (inner side of `box`), flat side facing out. */
function triangle(ctx: RenderContext, box: Box, side: "top" | "bottom" | "left" | "right", stem: number, s: Style, text: string | null): string {
  const [x0, y0, x1, y1] = [box.x, box.y, box.x + box.w, box.y + box.h];
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const pts =
    side === "right" ? [[x0, cy], [x1, y0], [x1, y1]] :
    side === "left" ? [[x1, cy], [x0, y0], [x0, y1]] :
    side === "bottom" ? [[cx, y0], [x0, y1], [x1, y1]] :
    [[cx, y1], [x0, y0], [x1, y0]];
  const d = `M${pts.map(([x, y]) => `${n(x!)} ${n(y!)}`).join(" L")} Z`;
  const node = ctx.theme.styles.entity ?? ctx.theme.styles.storage;
  // The line from the tip back to the entity set (as on the FMC reference sheet).
  const [tx, ty] = pts[0]!;
  const back = { right: [-stem, 0], left: [stem, 0], bottom: [0, -stem], top: [0, stem] }[side];
  let out = `<path${attrs({ d: `M${n(tx!)} ${n(ty!)} L${n(tx! + back[0]!)} ${n(ty! + back[1]!)}`, fill: "none", stroke: s.stroke, "stroke-width": s.strokeWidth })}/>`;
  out += `<path${attrs({ d, fill: ctx.theme.background, stroke: s.stroke, "stroke-width": node.strokeWidth * 0.75, "stroke-linejoin": "round" })}/>`;
  if (text) {
    // Criterion at the first corner of the flat side, outward (where the arcs don't start).
    const corner =
      side === "right" ? { x: x1, y: y0 } : side === "left" ? { x: x0, y: y0 } : side === "bottom" ? { x: x1, y: y1 } : { x: x1, y: y0 };
    const out_ = side === "left" ? { x: -1, y: 0 } : { x: 1, y: 0 };
    out += edgeLabel(ctx, text, corner, out_, 4, s);
  }
  return out;
}
