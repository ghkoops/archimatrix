import { error, warning, type Diagnostic } from "../../diagnostics.js";
import { kindHome, sequenceError, type Model, type ModelNode, styleScopes } from "../../model.js";
import type { Box } from "../../layout/grid.js";
import { START_INSET, centeredText, isCircle, storageRadius } from "../../layout/grid.js";
import type { RoutedEdge } from "../../layout/route.js";
import { attrs, pathD, shapeAttrs, labelText } from "../../render/svg.js";
import { wrapRich } from "../../render/rich.js";
import type { DiagramType, RenderContext } from "../registry.js";
import { defaultTheme, resolveStyle } from "../../render/theme.js";
import { arrowHead, canonicalNormal, edgeLabel, edgeLabelSide, label, shorten } from "../fmc-block/index.js";

/**
 * FMC state diagram (simplified, not bipartite): states (rounded boxes or circles) joined by
 * directed, optionally labeled transitions. A start state (`start: true`) has a second,
 * thinner outline inside. States can contain sub-states with their own layout (drawn like
 * compound storages). Layout, routing and arrowheads are those of block diagrams.
 */
export const fmcState: DiagramType = {
  name: "fmc-state",

  validate(model: Model): Diagnostic[] {
    const out: Diagnostic[] = [];
    for (const node of model.nodes.values()) {
      if (node.kind !== "state") {
        out.push(error(`"${node.kind}" belongs to ${kindHome(node.kind)}; state diagrams have state`, node.loc));
        continue;
      }
      if (node.children.length) {
        for (const a of node.attrs) {
          if (a.key === "shape" && a.values[0] === "circle") {
            out.push(warning(`"${node.id}" has sub-states, so it is drawn as a rounded box, not a circle`, a.loc));
          }
        }
      }
      const seq = sequenceError(node);
      if (seq) out.push(error(seq, node.loc));
      if (node.attributes.length) out.push(error(`Attributes belong to entity sets of ER diagrams (diagram fmc-er)`, node.loc));
      if (node.table) out.push(error(`Only storages in block diagrams can have a table`, node.table.loc));
      for (const f of node.flags) {
        out.push(error(f === "variant" ? `"variant" (dashed outline: structure variance) only exists in block diagrams (diagram fmc-block)` : `"${f}" is not available in state diagrams`, node.idLoc));
      }
    }
    const starts = (n: ModelNode) => resolveStyle(defaultTheme, model.styles, "state", n.id, n.classes, n.attrs, styleScopes(model, n.parent?.id)).start;
    if (model.nodes.size && ![...model.nodes.values()].some(starts)) {
      out.push(warning(`No start state (mark one with { start: true })`));
    }
    for (const p of model.partitions) out.push(error(`partition belongs to ER diagrams (diagram fmc-er)`, p.loc));
    for (const e of model.edges) {
      if (e.partition !== undefined) continue;
      if (e.op !== "->") {
        const hint = e.op === "<-" ? ` (write ${e.to.id} -> ${e.from.id})` : "";
        out.push(error(`State transitions are directed: use "->", not "${e.op}"${hint}`, e.loc));
      }
      for (const a of e.attrs) {
        if (a.key === "r-marker") out.push(warning(`"r-marker" has no effect in state diagrams`, a.loc));
      }
    }
    return out;
  },

  renderNode(ctx: RenderContext, node: ModelNode, box: Box): string {
    const s = ctx.layout.styles.get(node.id)!;
    const lines = ctx.layout.labels.get(node.id) ?? wrapRich(node.label, Infinity, s, ctx.measure);
    const parts: string[] = [];

    const thin = Math.max(1, s.strokeWidth / 2);
    if (isCircle(node, s)) {
      const r = box.w / 2;
      const cx = box.x + r;
      const cy = box.y + r;
      parts.push(`<circle${attrs({ cx, cy, r })}${shapeAttrs(s)}/>`);
      // Start state: a second, thinner outline just inside.
      if (s.start) parts.push(`<circle${attrs({ cx, cy, r: r - START_INSET, fill: "none", stroke: s.stroke, "stroke-width": thin })}/>`);
      const t = centeredText(node, lines, s, box, ctx.measure);
      parts.push(labelText(lines, t.x, t.y, s, "middle", ctx.measure));
    } else {
      const rx = ctx.layout.radii.get(node.id) ?? storageRadius(box);
      parts.push(
        `<rect${attrs({ x: box.x, y: box.y, width: box.w, height: box.h, rx: rx || undefined })}${shapeAttrs(s)}/>`,
      );
      if (s.start) {
        const i = START_INSET;
        parts.push(
          `<rect${attrs({ x: box.x + i, y: box.y + i, width: box.w - 2 * i, height: box.h - 2 * i, rx: rx > i ? rx - i : undefined, fill: "none", stroke: s.stroke, "stroke-width": thin })}/>`,
        );
      }
      parts.push(...label(ctx, node, box, lines, s));
    }
    return `<g${attrs({ "data-id": node.id, class: `am-${node.kind}` })}>${parts.join("")}</g>`;
  },

  renderEdge(ctx: RenderContext, route: RoutedEdge): string {
    const s = ctx.edgeStyle(route);
    const { edge } = route;
    const pts = route.points;
    const parts = [
      `<path${attrs({ d: pathD(shorten(pts, "end"), s.cornerRadius ?? 0), fill: "none", stroke: s.stroke, "stroke-width": s.strokeWidth })}/>`,
      arrowHead(pts[pts.length - 2]!, pts[pts.length - 1]!, s),
    ];
    if (edge.label) {
      const { p, dir } = route.anchor;
      // An explicit `label:` side wins; otherwise outside a loop / pair, else the block default.
      const side = s.labelSide || !route.labelSide ? edgeLabelSide(canonicalNormal(dir), s) : route.labelSide;
      parts.push(edgeLabel(ctx, edge.label, p, side, 6, s));
    }
    return `<g${attrs({ class: "am-edge", "data-from": edge.from.id, "data-to": edge.to.id })}>${parts.join("")}</g>`;
  },
};
