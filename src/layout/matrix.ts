import type { Layout } from "../syntax/ast.js";
import { error, type Diagnostic } from "../diagnostics.js";
import { layoutChildren, type Scope } from "../model.js";
import { isConnected, type Cell } from "./shape.js";

/** A node's area in a matrix, 0-based. */
export interface Placement {
  row: number;
  col: number;
  rowSpan: number;
  colSpan: number;
  /** Set when the node's cells form a non-rectangular shape (L, T, U, ...); row/col/span are its bounding box. */
  cells: Cell[] | null;
}

/**
 * Direction of `...` dots: horizontal (default), vertical (nodes above/below, none beside),
 * `down` = ⋱ (nodes only top-left/bottom-right), `up` = ⋰ (nodes only top-right/bottom-left).
 */
export type EllipsisDir = "horizontal" | "vertical" | "down" | "up";

export interface Matrix {
  rows: number;
  cols: number;
  placements: Map<string, Placement>;
  /** `...` cells and the direction their dots run in. */
  ellipses: { row: number; col: number; dir: EllipsisDir }[];
}

/**
 * Turn a scope's `layout` block into placements. Without a layout block the children are
 * placed left to right in declaration order (with `column`: top to bottom).
 */
/** `children`: the nodes the layout places (group lanes' nodes instead of the lanes, see `layoutChildren`). */
export function resolveMatrix(scope: Scope, owner: string, column = false): { matrix: Matrix; diagnostics: Diagnostic[] } {
  const children = layoutChildren(scope);
  const diagnostics: Diagnostic[] = [];
  const placements = new Map<string, Placement>();
  const layout = scope.layout;

  if (!layout) {
    const n = children.length;
    children.forEach((c, i) => placements.set(c.id, { row: column ? i : 0, col: column ? 0 : i, rowSpan: 1, colSpan: 1, cells: null }));
    return { matrix: { rows: column ? n : Math.min(n, 1), cols: column ? Math.min(n, 1) : n, placements, ellipses: [] }, diagnostics };
  }

  const rows = layout.rows.length;
  const cols = Math.max(0, ...layout.rows.map((r) => r.cells.length));
  checkRowLengths(layout, cols, diagnostics);

  // Collect cells per id.
  const cells = new Map<string, { row: number; col: number }[]>();
  layout.rows.forEach((r, row) =>
    r.cells.forEach((c, col) => {
      if (c.id === null) return;
      const list = cells.get(c.id) ?? [];
      list.push({ row, col });
      cells.set(c.id, list);
    }),
  );

  const childIds = new Set(children.map((c) => c.id));
  for (const [id, list] of cells) {
    const loc = locOf(layout, id);
    if (!childIds.has(id)) {
      diagnostics.push(error(`"${id}" in layout of ${owner} is not declared in this scope`, loc));
      continue;
    }
    const r0 = Math.min(...list.map((c) => c.row));
    const r1 = Math.max(...list.map((c) => c.row));
    const c0 = Math.min(...list.map((c) => c.col));
    const c1 = Math.max(...list.map((c) => c.col));
    const rectangular = list.length === (r1 - r0 + 1) * (c1 - c0 + 1);
    if (!rectangular) {
      if (!isConnected(list)) {
        diagnostics.push(error(`The cells of "${id}" must be connected side by side in the layout of ${owner}`, loc));
        continue;
      }
      if (children.find((c) => c.id === id)!.children.length) {
        diagnostics.push(error(`"${id}" has children, so it must occupy a rectangle in the layout of ${owner}`, loc));
        continue;
      }
    }
    placements.set(id, {
      row: r0,
      col: c0,
      rowSpan: r1 - r0 + 1,
      colSpan: c1 - c0 + 1,
      cells: rectangular ? null : list,
    });
  }

  for (const child of children) {
    if (cells.has(child.id)) continue;
    if (child.anonymous) {
      // Its range is the whole `( … )`.
      diagnostics.push(error(`An anonymous place () can't go into the layout of ${owner}: give it an id, (p), and a cell, or leave the layout out`, child.loc));
    } else {
      // A group lane's node: its cell is in the layout around the lane.
      const lane = child.parent?.group ? ` (lane "${child.parent.id}" places its nodes there)` : "";
      diagnostics.push(error(`"${child.id}" is missing from the layout of ${owner}${lane}`, child.idLoc));
    }
  }

  const idAt = (row: number, col: number) => layout.rows[row]?.cells[col]?.id ?? null;
  const ellipses: Matrix["ellipses"] = [];
  layout.rows.forEach((r, row) =>
    r.cells.forEach((c, col) => {
      if (!c.ellipsis) return;
      const has = (dr: number, dc: number) => idAt(row + dr, col + dc) !== null;
      const beside = has(0, -1) || has(0, 1);
      const stacked = has(-1, 0) || has(1, 0);
      const down = has(-1, -1) || has(1, 1);
      const up = has(-1, 1) || has(1, -1);
      const dir: EllipsisDir =
        beside ? "horizontal" : stacked ? "vertical" : down && !up ? "down" : up && !down ? "up" : "horizontal";
      ellipses.push({ row, col, dir });
    }),
  );

  return { matrix: { rows, cols, placements, ellipses }, diagnostics };
}

function checkRowLengths(layout: Layout, cols: number, diagnostics: Diagnostic[]) {
  for (const r of layout.rows) {
    if (r.cells.length !== cols) {
      diagnostics.push(error(`Layout row has ${r.cells.length} cells, expected ${cols}`, r.loc));
    }
  }
}

function locOf(layout: Layout, id: string) {
  for (const r of layout.rows) for (const c of r.cells) if (c.id === id) return c.loc;
  return layout.loc;
}
