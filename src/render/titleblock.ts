import type { TitleBlock, TitleBlockField } from "../model.js";
import type { Box } from "../layout/grid.js";
import type { Style } from "./theme.js";
import type { MeasureText } from "./text.js";
import { lineWidth, wrapRich, type RichLine } from "./rich.js";
import { attrs, textBlock } from "./svg.js";

/**
 * Blueprint-style title block: a bordered grid of cells, each with a small caption and its
 * value. Rows (empty fields are left out):
 *   Project | Diagram | Description | Company · Creator · Reviewer | Date · Version
 */

const CAPTIONS: Record<TitleBlockField, string> = {
  project: "PROJECT",
  diagram: "DIAGRAM",
  description: "DESCRIPTION",
  company: "COMPANY",
  creator: "CREATED BY",
  reviewer: "REVIEWED BY",
  date: "DATE",
  version: "VERSION",
};

const ROWS: TitleBlockField[][] = [["project"], ["diagram"], ["description"], ["company", "creator", "reviewer"], ["date", "version"]];

const PAD_X = 8;
const PAD_Y = 5;
const CAPTION_SIZE = 7.5;
const MIN_W = 300;
const MAX_TEXT_W = 420;

interface Cell {
  field: TitleBlockField;
  lines: RichLine[];
  style: Style;
}

export interface TitleBlockLayout {
  w: number;
  h: number;
  rows: { h: number; cells: Cell[] }[];
}

export function measureTitleBlock(tb: TitleBlock, base: Style, measure: MeasureText): TitleBlockLayout | null {
  const valueStyle = (f: TitleBlockField): Style =>
    f === "project" ? { ...base, fontSize: 14 } : f === "diagram" ? { ...base, fontSize: 13 } : { ...base, fontSize: 11 };
  const used = ROWS.map((r) => r.filter((f) => tb.fields[f] !== undefined && tb.fields[f] !== "")).filter((r) => r.length);
  if (!used.length) return null;

  // Width: the widest single-cell value (description wraps), and every multi-cell row's needs.
  const natural = (f: TitleBlockField) => {
    const s = valueStyle(f);
    const lines = wrapRich(tb.fields[f]!, f === "description" ? MAX_TEXT_W : Infinity, s, measure);
    const caption = measure(CAPTIONS[f], CAPTION_SIZE, base.fontFamily);
    return Math.max(caption, ...lines.map((l) => lineWidth(l, s, measure))) + PAD_X * 2;
  };
  let w = MIN_W;
  for (const r of used) {
    const need = r.length === 1 ? natural(r[0]!) : Math.max(...r.map(natural)) * r.length;
    w = Math.max(w, need);
  }

  const rows = used.map((r) => {
    const cellW = w / r.length;
    const cells = r.map((f) => {
      const s = valueStyle(f);
      return { field: f, style: s, lines: wrapRich(tb.fields[f]!, cellW - PAD_X * 2, s, measure) };
    });
    const h = Math.max(...cells.map((c) => CAPTION_SIZE * 1.3 + c.lines.length * c.style.fontSize * 1.25)) + PAD_Y * 2;
    return { h, cells };
  });
  return { w, h: rows.reduce((sum, r) => sum + r.h, 0), rows };
}

/** Draw the title block with its top-left corner at `box.x`, `box.y`. */
export function drawTitleBlock(l: TitleBlockLayout, box: Box, base: Style, background: string): string {
  const parts: string[] = [];
  const line = (x1: number, y1: number, x2: number, y2: number) =>
    `<line${attrs({ x1, y1, x2, y2, stroke: base.stroke, "stroke-width": 0.75 })}/>`;
  parts.push(`<rect${attrs({ x: box.x, y: box.y, width: l.w, height: l.h, fill: background })}/>`);
  let y = box.y;
  l.rows.forEach((row, ri) => {
    if (ri > 0) parts.push(line(box.x, y, box.x + l.w, y));
    const cellW = l.w / row.cells.length;
    row.cells.forEach((c, ci) => {
      const x = box.x + ci * cellW;
      if (ci > 0) parts.push(line(x, y, x, y + row.h));
      parts.push(
        `<text${attrs({
          x: x + PAD_X,
          y: y + PAD_Y + CAPTION_SIZE,
          "font-family": base.fontFamily,
          "font-size": CAPTION_SIZE,
          "letter-spacing": 0.5,
          fill: base.color,
          "fill-opacity": 0.6,
        })}>${CAPTIONS[c.field]}</text>`,
      );
      const top = y + PAD_Y + CAPTION_SIZE * 1.3;
      const textH = c.lines.length * c.style.fontSize * 1.25;
      const styled = c.field === "project" ? { ...c.style } : c.style;
      const lines = c.field === "project" ? c.lines.map((ln) => ({ ...ln, runs: ln.runs.map((r) => ({ ...r, bold: true })) })) : c.lines;
      parts.push(textBlock(lines, x + PAD_X, top + textH / 2, styled, "start"));
    });
    y += row.h;
  });
  parts.push(`<rect${attrs({ x: box.x, y: box.y, width: l.w, height: l.h, fill: "none", stroke: base.stroke, "stroke-width": 1.5 })}/>`);
  return `<g class="am-titleblock">${parts.join("")}</g>`;
}
