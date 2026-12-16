import { error, warning, type Diagnostic } from "../../diagnostics.js";
import { kindHome, type Model, type ModelNode } from "../../model.js";
import type { Box } from "../../layout/grid.js";
import { DEFAULTS, PETRI, RELATION, centeredText, labelBlock, labelTextArea, placeLabel, labelPlacement, relationLabelAt, relationLabelSide, sequenceLayout, LABEL_ATTRS } from "../../layout/grid.js";
import type { RoutedEdge } from "../../layout/route.js";
import { applyAttrs, defaultTheme, type Style } from "../../render/theme.js";
import { attrs, n, pathD, shapeAttrs, textBlock } from "../../render/svg.js";
import { lineWidth, wrapRich, type RichLine } from "../../render/rich.js";
import type { DiagramType, RenderContext } from "../registry.js";
import { arrowHead, canonicalNormal, edgeLabel, edgeLabelSide, shorten } from "../fmc-block/index.js";

/** Fill of subnets (transition- or place-bordered) when no `fill` is set. */
const SUBNET_FILL = "#e9ebee";
const STACK = DEFAULTS.stack;

/** Transition-like: transitions (also transition-bordered subnets) and NOPs. */
const isTransition = (node: ModelNode) => node.kind === "transition" || node.kind === "nop";

/**
 * FMC Petri nets (dynamic structures): transitions (rectangles; several labels = compact
 * sequence), places (circles: marked, multi-token, stack, return), NOPs, directed arcs between
 * places and transitions only, transition- and place-bordered subnets (`stacked` for n
 * instances) and swimlanes (`lane`) with dashed dividers.
 */
export const fmcPetri: DiagramType = {
  name: "fmc-petri",

  validate(model: Model): Diagnostic[] {
    const out: Diagnostic[] = [];
    for (const node of model.nodes.values()) {
      if (!["transition", "place", "nop", "lane"].includes(node.kind)) {
        out.push(error(`"${node.kind}" belongs to ${kindHome(node.kind)}; Petri nets have transition, place, nop and lane`, node.loc));
        continue;
      }
      if (node.table) out.push(error(`Only storages in block diagrams can have a table`, node.table.loc));
      if (node.attributes.length) out.push(error(`Attributes belong to entity sets of ER diagrams (diagram fmc-er)`, node.loc));
      const leafPlace = node.kind === "place" && !node.children.length;
      const subnet = (node.kind === "transition" || node.kind === "place") && node.children.length > 0;
      for (const f of node.flags) {
        const ok =
          ((f === "marked" || f === "stack" || f === "return") && leafPlace) ||
          (f === "stacked" && (subnet || node.kind === "lane"));
        if (!ok) out.push(error(f === "variant" ? `"variant" (dashed outline: structure variance) only exists in block diagrams (diagram fmc-block)` : `"${f}" is not available on ${describe(node)}`, node.idLoc));
      }
      if (node.flags.includes("stack") && node.flags.includes("return")) {
        out.push(error(`A place is either a stack place or a return place`, node.idLoc));
      }
      if (node.sequence && (node.kind !== "transition" || node.children.length)) {
        out.push(error(`Only transitions (without a subnet) take several labels (a compact sequence)`, node.loc));
      } else if (node.sequence) {
        // Places sit between two transitions of the sequence.
        const items = node.sequence;
        const between = items.every((x, i) => typeof x === "string" || (typeof items[i - 1] === "string" && typeof items[i + 1] === "string"));
        if (!between) out.push(error(`A place in a compact sequence goes between two labels ("T1" () "T2")`, node.loc));
        // A label's own block: only what its row draws (an icon or picture).
        for (const a of (node.labelAttrs ?? []).flat()) {
          if (!a) continue;
          if (!LABEL_ATTRS.has(a.key)) {
            out.push(error(`A label's block in a compact sequence takes only ${[...LABEL_ATTRS].join(", ")}; "${a.key}" goes into the transition's block`, a.loc));
          } else applyAttrs(defaultTheme.styles.transition!, [a], out);
        }
      }
      if (node.kind === "nop" && node.children.length) out.push(error(`A NOP cannot contain other nodes ("${node.id}")`, node.loc));
      // A lane that groups nodes of the layout around it holds nodes, not lanes.
      if (node.kind === "lane" && node.parent?.group) out.push(error(`Lane "${node.id}" is inside lane "${node.parent.id}", whose nodes are placed in the layout around it; lanes can't nest there`, node.idLoc));
      for (const a of node.attrs) {
        if (a.key === "capacity" && !leafPlace) out.push(warning(`"capacity" only applies to places`, a.loc));
        if (a.key === "weight") out.push(warning(`"weight" applies to arcs`, a.loc));
      }
    }

    const kindOf = (id: string) => model.nodes.get(id);
    const ancestors = (node: ModelNode) => {
      const list: ModelNode[] = [];
      for (let p = node.parent; p; p = p.parent) list.push(p);
      return list;
    };
    for (const e of model.edges) {
      const a = kindOf(e.from.id);
      const b = kindOf(e.to.id);
      if (!a || !b) continue; // reported by buildModel
      if (e.op !== "->") {
        const hint = e.op === "<-" ? ` (write ${e.to.id} -> ${e.from.id})` : "";
        out.push(error(`Arcs are directed: use "->", not "${e.op}"${hint}`, e.loc));
        continue;
      }
      if (a.kind === "lane" || b.kind === "lane") {
        out.push(error(`Lanes are areas, arcs connect places and transitions ("${a.kind === "lane" ? a.id : b.id}" is a lane)`, e.loc));
        continue;
      }
      // Bipartite: a place and a transition (or NOP, or subnet of that kind).
      if (isTransition(a) === isTransition(b)) {
        const both = isTransition(a) ? "transitions" : "places";
        const hint = isTransition(a) ? "; for transitions in a row without places use a compact sequence: transition t \"T1\" \"T2\"" : "";
        out.push(error(`Arcs connect a place and a transition, but "${a.id}" and "${b.id}" are both ${both}${hint}`, e.loc));
        continue;
      }
      // Arcs crossing a subnet's border must connect inside to the border's kind
      // (transition-bordered: transitions, place-bordered: places).
      for (const [inner, other] of [
        [a, b],
        [b, a],
      ] as const) {
        const outerOfOther = new Set(ancestors(other));
        for (const s of ancestors(inner)) {
          if (outerOfOther.has(s) || (s.kind !== "transition" && s.kind !== "place")) continue;
          if (isTransition(inner) !== isTransition(s)) {
            out.push(
              error(
                `"${s.id}" is ${s.kind}-bordered: arcs crossing its border must connect to a ${s.kind} inside, but "${inner.id}" is a ${inner.kind}`,
                e.loc,
              ),
            );
          }
        }
      }
      for (const at of e.attrs) {
        if (["card-from", "card-to", "role-from", "role-to", "arrow"].includes(at.key)) {
          out.push(warning(`"${at.key}" has no effect in Petri nets`, at.loc));
        }
      }
    }
    return out;
  },

  renderNode(ctx: RenderContext, node: ModelNode, box: Box): string {
    const s = ctx.layout.styles.get(node.id)!;
    const lines = ctx.layout.labels.get(node.id) ?? wrapRich(node.label, Infinity, s, ctx.measure);
    const parts: string[] = [];
    const cls = `am-${node.kind}`;

    if (node.kind === "lane") {
      parts.push(...laneParts(ctx, node, box, lines, s));
      return `<g${attrs({ "data-id": node.id, class: cls })}>${parts.join("")}</g>`;
    }

    if (node.children.length) {
      // Subnet: transition-bordered (angular) or place-bordered (rounded), grey, title top left.
      const rx = ctx.layout.radii.get(node.id) ?? 0;
      const fill = s.fill === ctx.theme.styles.transition?.fill || s.fill === "#ffffff" ? SUBNET_FILL : s.fill;
      const rect = (b: Box) =>
        `<rect${attrs({ x: b.x, y: b.y, width: b.w, height: b.h, rx: rx || undefined })}${shapeAttrs({ ...s, fill })}/>`;
      if (node.flags.includes("stacked")) parts.push(rect({ ...box, x: box.x + STACK, y: box.y - STACK }));
      parts.push(rect(box));
      const pl = labelPlacement(node, s);
      const { bw, bh } = labelBlock(node, lines, s, ctx.measure);
      const a = labelTextArea(node, lines, s, placeLabel(box, pl, bw, bh), bw, bh);
      const anchor = pl.align === "start" ? "start" : pl.align === "end" ? "end" : "middle";
      const tx = anchor === "start" ? a.x : anchor === "end" ? a.x + a.w : a.x + a.w / 2;
      parts.push(textBlock(lines, tx, a.y + a.h / 2, s, anchor));
      return `<g${attrs({ "data-id": node.id, class: cls })}>${parts.join("")}</g>`;
    }

    if (node.kind === "place") {
      const r = box.w / 2;
      const cx = box.x + r;
      const cy = box.y + r;
      parts.push(`<circle${attrs({ cx, cy, r })}${shapeAttrs(s)}/>`);
      // Infinite capacity: double circle.
      if (s.capacity === "inf") parts.push(`<circle${attrs({ cx, cy, r: r - 3.5, fill: "none", stroke: s.stroke, "stroke-width": s.strokeWidth })}/>`);
      // Token: a large dot with a thin white ring between it and the outline.
      if (node.flags.includes("marked")) parts.push(`<circle${attrs({ cx, cy, r: Math.max(2, r - s.strokeWidth / 2 - 2.2), fill: s.stroke })}/>`);
      const letter = node.flags.includes("stack") ? "S" : node.flags.includes("return") ? "R" : null;
      if (letter) {
        const fs = Math.max(8, Math.round(r * 1.05));
        parts.push(
          `<text${attrs({ x: cx, y: cy + fs * 0.36, "font-family": s.fontFamily, "font-size": fs, fill: s.color, "text-anchor": "middle" })}>${letter}</text>`,
        );
      }
      if (s.capacity !== null) {
        const t = s.capacity === "inf" ? "cap. ∞" : `cap. ${s.capacity}`;
        const fs = s.fontSize;
        parts.push(
          `<text${attrs({ x: cx, y: box.y + box.h + RELATION.gap + fs * 0.85, "font-family": s.fontFamily, "font-size": fs, fill: s.color, "text-anchor": "middle" })}>${t}</text>`,
        );
      }
      parts.push(...besideLabel(ctx, node, box, lines, s));
      return `<g${attrs({ "data-id": node.id, class: cls })}>${parts.join("")}</g>`;
    }

    if (node.kind === "nop") {
      parts.push(`<rect${attrs({ x: box.x, y: box.y, width: box.w, height: box.h })}${shapeAttrs(s)}/>`);
      parts.push(...besideLabel(ctx, node, box, lines, s));
      return `<g${attrs({ "data-id": node.id, class: cls })}>${parts.join("")}</g>`;
    }

    // Transition; several labels: a compact sequence of transitions directly on top of each other,
    // or with a place between two of them (`"T1" () "T2"`): then each run of transitions is a box.
    if (node.sequence) {
      const rows = sequenceLayout(node, box, s, ctx.measure);
      const cx = box.x + box.w / 2;
      const boxes: string[] = [];
      const content: string[] = [];
      let y = box.y;
      let runStart = box.y;
      let label = -1;
      rows.forEach((row) => {
        const h = row.box.h;
        if (row.place) {
          boxes.push(`<rect${attrs({ x: box.x, y: runStart, width: box.w, height: y - runStart })}${shapeAttrs(s)}/>`);
          const r = PETRI.place / 2;
          const cy = y + h / 2;
          // Arc from the transition above to the place, and from the place to the transition below.
          for (const [from, tip] of [
            [y, cy - r],
            [cy + r, y + h],
          ] as const) {
            const a = { x: cx, y: from };
            const b = { x: cx, y: tip };
            const line = shorten([a, b], "end");
            content.push(`<line${attrs({ x1: a.x, y1: a.y, x2: line[1]!.x, y2: line[1]!.y, stroke: s.stroke, "stroke-width": s.strokeWidth })}/>`, arrowHead(a, b, s));
          }
          content.push(`<circle${attrs({ cx, cy, r })}${shapeAttrs({ ...s, fill: "none" })}/>`);
          if (row.place.marked) content.push(`<circle${attrs({ cx, cy, r: Math.max(2, r - s.strokeWidth / 2 - 2.2), fill: s.stroke })}/>`);
          runStart = y + h;
        } else {
          if (y > runStart) content.push(`<line${attrs({ x1: box.x, y1: y, x2: box.x + box.w, y2: y, stroke: s.stroke, "stroke-width": s.strokeWidth })}/>`);
          // Each label's row is its own group (the editor selects a row by it).
          label++;
          const at = content.length;
          content.push(`<rect${attrs({ x: box.x, y, width: box.w, height: h, fill: "none", "pointer-events": "all" })}/>`);
          if (row.dots) content.push([-1, 0, 1].map((d) => `<circle${attrs({ cx, cy: y + h / 2 + d * 3.5, r: 1.2, fill: s.stroke })}/>`).join(""));
          else if (row.icon) {
            // Text beside the icon (drawn with the node, see iconBox).
            const t = centeredText(node, row.lines, row.icon, row.box, ctx.measure);
            content.push(textBlock(row.lines, t.x, t.y, s, "middle"));
          } else content.push(textBlock(row.lines, cx, y + h / 2, s, "middle"));
          content.splice(at, content.length - at, `<g${attrs({ "data-label": label })}>${content.slice(at).join("")}</g>`);
        }
        y += h;
      });
      boxes.push(`<rect${attrs({ x: box.x, y: runStart, width: box.w, height: box.y + box.h - runStart })}${shapeAttrs(s)}/>`);
      parts.push(...boxes, ...content);
    } else {
      parts.push(`<rect${attrs({ x: box.x, y: box.y, width: box.w, height: box.h })}${shapeAttrs(s)}/>`);
      const t = centeredText(node, lines, s, box, ctx.measure);
      parts.push(textBlock(lines, t.x, t.y, s, "middle"));
    }
    return `<g${attrs({ "data-id": node.id, class: cls })}>${parts.join("")}</g>`;
  },

  renderEdge(ctx: RenderContext, route: RoutedEdge): string {
    const s = ctx.edgeStyle(route);
    const { edge } = route;
    const pts = route.points;
    const parts = [
      `<path${attrs({ d: pathD(shorten(pts, "end"), s.cornerRadius ?? 0), fill: "none", stroke: s.stroke, "stroke-width": s.strokeWidth })}/>`,
      arrowHead(pts[pts.length - 2]!, pts[pts.length - 1]!, s),
    ];
    const { p, dir } = route.anchor;
    const normal = canonicalNormal(dir);
    const labelSide = edgeLabelSide(normal, s);
    if (edge.label) parts.push(edgeLabel(ctx, edge.label, p, labelSide, 6, s));
    if (s.weight !== null) {
      // Arc weight beside the arc, on the other side than the condition.
      const side = labelSide && edge.label ? { x: -labelSide.x, y: -labelSide.y } : normal;
      const mid = midpoint(pts);
      parts.push(edgeLabel(ctx, `[${s.weight}]`, mid, side, 6, s));
    }
    return `<g${attrs({ class: "am-edge", "data-from": edge.from.id, "data-to": edge.to.id })}>${parts.join("")}</g>`;
  },
};

function describe(node: ModelNode): string {
  if (node.kind === "place") return node.children.length ? "place-bordered subnets" : "places";
  if (node.kind === "transition") return node.children.length ? "transition-bordered subnets" : "transitions";
  return node.kind === "nop" ? "NOPs" : "lanes";
}

/** Middle of the longest segment of a path. */
function midpoint(pts: { x: number; y: number }[]) {
  let best = { x: pts[0]!.x, y: pts[0]!.y };
  let max = -1;
  for (let i = 0; i + 1 < pts.length; i++) {
    const [a, b] = [pts[i]!, pts[i + 1]!];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len > max) [max, best] = [len, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }];
  }
  return best;
}

/** Label (annotation) of a place or NOP, beside it: right by default. */
function besideLabel(ctx: RenderContext, node: ModelNode, box: Box, lines: RichLine[], s: Style): string[] {
  if (!node.label) return [];
  const bw = Math.max(0, ...lines.map((l) => lineWidth(l, s, ctx.measure)));
  const bh = lines.length * s.fontSize * DEFAULTS.lineHeight;
  const side = relationLabelSide(s);
  const at = relationLabelAt(box, side, bw, bh);
  const anchor = side === "left" ? "end" : side === "right" ? "start" : "middle";
  const tx = anchor === "end" ? at.x + bw : anchor === "start" ? at.x : at.x + bw / 2;
  return [textBlock(lines, tx, at.y + bh / 2, s, anchor)];
}

/**
 * Swimlane: no box, the responsible agent's name (bold italic; `font-style`, `font-weight`) top left, and a dashed divider
 * to the next lane on the right and below (in the middle of the gap).
 */
function laneParts(ctx: RenderContext, node: ModelNode, box: Box, lines: RichLine[], s: Style): string[] {
  const out: string[] = [];
  // Bold italic, unless `font-weight` / `font-style` say otherwise (markup in the title still applies).
  const bold = s.fontWeight !== "normal";
  const italic = s.fontStyle !== "normal";
  const styled = lines.map((l) => ({ ...l, runs: l.runs.map((r) => ({ ...r, bold: r.bold || bold, italic: r.italic || italic })) }));
  const pl = labelPlacement(node, s);
  const { bw, bh } = labelBlock(node, lines, s, ctx.measure);
  const a = labelTextArea(node, lines, s, placeLabel(box, pl, bw, bh), bw, bh);
  const anchor = pl.align === "start" ? "start" : pl.align === "end" ? "end" : "middle";
  const tx = anchor === "start" ? a.x : anchor === "end" ? a.x + a.w : a.x + a.w / 2;
  if (node.label) out.push(textBlock(styled, tx, a.y + a.h / 2, s, anchor));

  const siblings = (node.parent?.children ?? ctx.model.children).filter((c) => c.kind === "lane" && c !== node);
  const boxes = siblings.map((c) => ctx.layout.boxes.get(c.id)).filter((b): b is Box => !!b);
  const dash = s.strokeDasharray ?? "8 5";
  const line = (x1: number, y1: number, x2: number, y2: number) =>
    `<line${attrs({ x1: n(x1), y1: n(y1), x2: n(x2), y2: n(y2), stroke: s.stroke, "stroke-width": s.strokeWidth, "stroke-dasharray": dash === "none" ? undefined : dash })}/>`;
  const overlapY = (b: Box) => Math.min(box.y + box.h, b.y + b.h) - Math.max(box.y, b.y) > 1;
  const overlapX = (b: Box) => Math.min(box.x + box.w, b.x + b.w) - Math.max(box.x, b.x) > 1;
  // The nearest lane on each side (a divider goes in the middle of the gap to it).
  const facing = {
    right: boxes.filter((b) => b.x >= box.x + box.w - 0.5 && overlapY(b)).sort((a, b) => a.x - b.x)[0],
    bottom: boxes.filter((b) => b.y >= box.y + box.h - 0.5 && overlapX(b)).sort((a, b) => a.y - b.y)[0],
    left: boxes.filter((b) => b.x + b.w <= box.x + 0.5 && overlapY(b)).sort((a, b) => b.x + b.w - (a.x + a.w))[0],
    top: boxes.filter((b) => b.y + b.h <= box.y + 0.5 && overlapX(b)).sort((a, b) => b.y + b.h - (a.y + a.h))[0],
  };
  // Default: toward the lanes on the right and below (each divider drawn once); `border`: the sides named.
  const sides = s.border ?? (["right", "bottom"] as const).filter((side) => facing[side]);
  for (const side of sides) {
    const o = facing[side];
    if (side === "right" || side === "left") {
      const x = side === "right" ? (o ? (box.x + box.w + o.x) / 2 : box.x + box.w) : o ? (o.x + o.w + box.x) / 2 : box.x;
      out.push(line(x, o ? Math.min(box.y, o.y) : box.y, x, o ? Math.max(box.y + box.h, o.y + o.h) : box.y + box.h));
    } else {
      const y = side === "bottom" ? (o ? (box.y + box.h + o.y) / 2 : box.y + box.h) : o ? (o.y + o.h + box.y) / 2 : box.y;
      out.push(line(o ? Math.min(box.x, o.x) : box.x, y, o ? Math.max(box.x + box.w, o.x + o.w) : box.x + box.w, y));
    }
  }
  return out;
}
