import type { Point } from "../layout/route.js";
import type { Style } from "./theme.js";
import { lineWidth, MONOSPACE, type RichLine } from "./rich.js";
import type { MeasureText } from "./text.js";

/** Round to 2 decimals for compact, stable output. */
export const n = (v: number): string => String(Math.round(v * 100) / 100);

export function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function attrs(a: Record<string, string | number | undefined | null>): string {
  return Object.entries(a)
    .filter(([, v]) => v !== undefined && v !== null && v !== "")
    .map(([k, v]) => ` ${k}="${typeof v === "number" ? n(v) : esc(v as string)}"`)
    .join("");
}

/** Dash pattern of an outline: `stroke-dasharray` from the style (`none` = solid), else `fallback`. */
export const dashOf = (s: Style, fallback?: string): string | undefined => {
  const dash = s.strokeDasharray ?? fallback;
  return dash === "none" ? undefined : dash;
};

/** Fill and outline of a node; `dash` is its default dash pattern (e.g. of the `variant` flag). */
export const shapeAttrs = (s: Style, dash?: string) =>
  attrs({ fill: s.fill, stroke: s.stroke, "stroke-width": s.strokeWidth, "stroke-dasharray": dashOf(s, dash) });

/** Polyline path. With `radius > 0`, bends are rounded (clamped to half the shorter adjacent segment). */
export function pathD(points: Point[], radius = 0): string {
  if (radius <= 0 || points.length < 3) return points.map((p, i) => `${i ? "L" : "M"}${n(p.x)} ${n(p.y)}`).join(" ");
  const out = [`M${n(points[0]!.x)} ${n(points[0]!.y)}`];
  for (let i = 1; i < points.length - 1; i++) {
    const [a, v, b] = [points[i - 1]!, points[i]!, points[i + 1]!];
    const l1 = Math.hypot(v.x - a.x, v.y - a.y);
    const l2 = Math.hypot(b.x - v.x, b.y - v.y);
    const r = Math.min(radius, l1 / 2, l2 / 2);
    if (r < 0.5) {
      out.push(`L${n(v.x)} ${n(v.y)}`);
      continue;
    }
    const p1 = { x: v.x - ((v.x - a.x) / l1) * r, y: v.y - ((v.y - a.y) / l1) * r };
    const p2 = { x: v.x + ((b.x - v.x) / l2) * r, y: v.y + ((b.y - v.y) / l2) * r };
    out.push(`L${n(p1.x)} ${n(p1.y)} Q${n(v.x)} ${n(v.y)} ${n(p2.x)} ${n(p2.y)}`);
  }
  const last = points[points.length - 1]!;
  out.push(`L${n(last.x)} ${n(last.y)}`);
  return out.join(" ");
}

/**
 * Multi-line rich text (bold / italic / code runs), vertically centered on `cy`.
 * With `start` anchor, list continuation lines get their hanging indent.
 */
export function textBlock(
  lines: RichLine[],
  x: number,
  cy: number,
  s: Style,
  anchor: "start" | "middle" | "end" = "middle",
  lineHeight = 1.25,
): string {
  const lh = s.fontSize * lineHeight;
  const first = cy - ((lines.length - 1) * lh) / 2 + s.fontSize * 0.35;
  const spans = lines
    .map((l, i) => {
      const lx = anchor === "start" ? x + l.indent : x;
      const runs = l.runs
        .map((r) => {
          const a = attrs({
            "font-weight": r.bold ? "bold" : undefined,
            "font-style": r.italic ? "italic" : undefined,
            "font-family": r.code ? MONOSPACE : undefined,
          });
          return a ? `<tspan${a}>${esc(r.text)}</tspan>` : esc(r.text);
        })
        .join("");
      return `<tspan${attrs({ x: lx, y: first + i * lh })} xml:space="preserve">${runs}</tspan>`;
    })
    .join("");
  return `<text${attrs({
    "font-family": s.fontFamily,
    "font-size": s.fontSize,
    fill: s.color,
    "text-anchor": anchor,
  })}>${spans}</text>`;
}

/**
 * `textBlock` for a label: `text-align` lines its lines up inside the block, which stays where
 * `x` and `anchor` (used as they are without a `text-align`) put it.
 */
export function labelText(lines: RichLine[], x: number, cy: number, s: Style, anchor: "start" | "middle" | "end", measure: MeasureText): string {
  if (!s.textAlign) return textBlock(lines, x, cy, s, anchor);
  const share = { start: 0, middle: 0.5, end: 1 };
  const to = s.textAlign === "left" ? "start" : s.textAlign === "right" ? "end" : "middle";
  const w = Math.max(0, ...lines.map((l) => lineWidth(l, s, measure)));
  return textBlock(lines, x + (share[to] - share[anchor]) * w, cy, s, to);
}

/**
 * Closed rectilinear outline(s). With `radius > 0` every corner is rounded with a
 * circular arc, clamped to half the shorter adjacent edge (convex and concave alike).
 */
export function loopsD(loops: Point[][], radius = 0): string {
  return loops
    .map((loop) => {
      const m = loop.length;
      const parts: string[] = [];
      for (let i = 0; i < m; i++) {
        const a = loop[(i - 1 + m) % m]!;
        const v = loop[i]!;
        const b = loop[(i + 1) % m]!;
        const l1 = Math.hypot(v.x - a.x, v.y - a.y);
        const l2 = Math.hypot(b.x - v.x, b.y - v.y);
        const r = Math.min(radius, l1 / 2, l2 / 2);
        if (r < 0.5) {
          parts.push(`${i ? "L" : "M"}${n(v.x)} ${n(v.y)}`);
          continue;
        }
        const d1 = { x: (v.x - a.x) / l1, y: (v.y - a.y) / l1 };
        const d2 = { x: (b.x - v.x) / l2, y: (b.y - v.y) / l2 };
        const p1 = { x: v.x - d1.x * r, y: v.y - d1.y * r };
        const p2 = { x: v.x + d2.x * r, y: v.y + d2.y * r };
        const sweep = d1.x * d2.y - d1.y * d2.x > 0 ? 1 : 0;
        parts.push(`${i ? "L" : "M"}${n(p1.x)} ${n(p1.y)} A${n(r)} ${n(r)} 0 0 ${sweep} ${n(p2.x)} ${n(p2.y)}`);
      }
      return `${parts.join(" ")} Z`;
    })
    .join(" ");
}
