/**
 * Editing on the preview canvas: drag nodes to other matrix cells (with alignment guides), add
 * connected nodes from `+` handles, drag edge ends to ports, edge segments onto routing lines,
 * labels and channel circles to their positions. Every gesture ends in one source edit; the
 * source stays the only truth (matrix cells, `align`, ports, `route-x/-y`, `label`, `channel-at`).
 *
 * The overlay (handles, guides, ghost boxes) is drawn into the preview SVG itself, so it shares
 * the diagram's coordinates and the view's pan and zoom.
 */
import type { Box } from "../../src/index.js";
import { NODE_KINDS, connectionsFrom, opsBetween, type Connection } from "./connect.js";
import {
  addEdge,
  addLayout,
  addNode,
  attrValue,
  cellsOf,
  edgeDecl,
  freshNodeId,
  addInside,
  childrenOf,
  groupProblem,
  moveToScope,
  reparentProblem,
  layoutOf,
  moveInGrid,
  nodeDecl,
  padGrid,
  readGrid,
  setAlign,
  setAttr,
  setAttrs,
  setEdgeEnd,
  subtree,
  trimGrid,
  unpadGrid,
  writeGrid,
  type Edit,
  type GridPad,
  type MapEdge,
  type MapNode,
} from "./edit.js";
import type { Geometry, SourceMap } from "./worker.js";

export type Selection = { kind: "node"; id: string } | { kind: "edge"; index: number } | null;

export interface CanvasHost {
  preview: HTMLElement;
  doc(): string;
  /** Source map and geometry of the picture on screen; null while the source has errors. */
  current(): { map: SourceMap; geometry: Geometry; type: string } | null;
  selection(): Selection;
  apply(edits: Edit[]): boolean;
  toast(message: string, kind?: "ok" | "error"): void;
  /** Select an element after the next render (and open its context bar, or a panel). */
  selectLater(sel: Exclude<Selection, null>, panel?: "label"): void;
}

type Pt = { x: number; y: number };
type Side = "top" | "bottom" | "left" | "right";
const NS = "http://www.w3.org/2000/svg";
const NO_PAD: GridPad = { top: 0, left: 0, bottom: 0, right: 0 };
/** Movement before a press becomes a drag, in screen px. */
const DRAG_START = 4;

export class CanvasEditor {
  private overlay: SVGGElement | null = null;
  private gesture: { move(p: Pt, e: PointerEvent): void; drop(p: Pt, e: PointerEvent): void; cancel(): void } | null = null;
  private picker: HTMLElement | null = null;
  /** The last press was the editor's (a handle, a drag, placing a node): the click that follows is not a selection. */
  dragged = false;
  /** Where the current press started, in diagram coordinates. */
  private pressAt: Pt = { x: 0, y: 0 };
  /** Waiting for a click on a node (Align with…). */
  private picking: ((id: string) => void) | null = null;
  /** A node kind to place with the next click (the Add node button). */
  private placing: { kind: string; onEnd: () => void; layer: SVGGElement | null } | null = null;

  constructor(private host: CanvasHost) {
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      if (this.picking) {
        this.stopPicking();
        e.stopPropagation();
      } else if (this.placing) {
        this.stopPlacing();
        e.stopPropagation();
      } else if (this.gesture) {
        this.gesture.cancel();
        this.gesture = null;
        document.body.classList.remove("am-dragging");
        this.redraw();
        e.stopPropagation();
      } else if (this.picker) {
        this.closePicker();
        e.stopPropagation();
      }
    }, true);
  }

  // ---------------------------------------------------------------- coordinates

  private svg(): SVGSVGElement | null {
    return this.host.preview.querySelector(":scope > svg");
  }

  /** Client (screen) point to diagram coordinates. */
  private toDiagram(x: number, y: number): Pt {
    const svg = this.svg()!;
    const m = svg.getScreenCTM()!.inverse();
    const p = new DOMPoint(x, y).matrixTransform(m);
    return { x: p.x, y: p.y };
  }

  /** Diagram units per screen px (for thresholds given in px). */
  private unit(): number {
    const m = this.svg()?.getScreenCTM();
    return m ? 1 / Math.hypot(m.a, m.b) : 1;
  }

  private toClient(p: Pt): Pt {
    const m = this.svg()!.getScreenCTM()!;
    const q = new DOMPoint(p.x, p.y).matrixTransform(m);
    return { x: q.x, y: q.y };
  }

  // ---------------------------------------------------------------- overlay

  /** Draw the handles of the current selection (call after every render and selection change). */
  redraw() {
    this.overlay?.remove();
    this.overlay = null;
    const svg = this.svg();
    const cur = this.host.current();
    const sel = this.host.selection();
    if (!svg || !cur || !sel || this.gesture) return;
    const g = (this.overlay = document.createElementNS(NS, "g"));
    g.setAttribute("class", "am-edit");
    svg.append(g);
    const u = this.unit();
    if (sel.kind === "node") {
      const box = cur.geometry.boxes[sel.id];
      const node = cur.map.nodes.find((n) => n.id === sel.id);
      if (!box || !node) return;
      this.drawAlignGuides(g, node, cur);
      // Size handles on the outline: right edge (width), bottom edge (height), corner (both).
      if (!FIXED_SIZE.has(node.kind)) {
        const handles: [SizeDir, Pt, string][] = [
          ["x", sidePoint(box, "right", 50), "ew-resize"],
          ["y", sidePoint(box, "bottom", 50), "ns-resize"],
          ["xy", { x: box.x + box.w, y: box.y + box.h }, "nwse-resize"],
        ];
        for (const [dir, p, cursor] of handles) {
          const w = (dir === "y" ? 14 : dir === "x" ? 6 : 9) * u;
          const h = (dir === "x" ? 14 : dir === "y" ? 6 : 9) * u;
          el(g, "rect", { class: "am-size", "data-size": dir, x: p.x - w / 2, y: p.y - h / 2, width: w, height: h, rx: 2 * u, style: `cursor:${cursor}` }).append(
            title(`Drag to set the ${dir === "x" ? "width" : dir === "y" ? "height" : "size"} (min-${dir === "y" ? "height" : "width"}${dir === "xy" ? ", min-height" : ""}); double-click: automatic`),
          );
        }
      }
      if (connectionsFrom(cur.type, node.kind).length && !node.inline) {
        for (const side of ["top", "right", "bottom", "left"] as Side[]) {
          const p = sidePoint(box, side, 50);
          const d = outward(side);
          const at = { x: p.x + d.x * 22 * u, y: p.y + d.y * 22 * u };
          const h = el(g, "g", { class: "am-plus", "data-plus": side, transform: `translate(${at.x} ${at.y}) scale(${u})` });
          el(h, "circle", { r: 9 });
          el(h, "path", { d: "M-4.5 0h9M0 -4.5v9" });
          el(h, "title", {}).textContent = "Add a connected node (click), or drag to a cell or node";
        }
      }
    } else {
      const edge = cur.map.edges[sel.index];
      const pts = cur.geometry.routes[sel.index];
      if (!edge || !pts || pts.length < 2 || edge.chain || edge.partition) return;
      // Inner segments: grips to move them onto routing lines.
      for (let i = 1; i + 2 < pts.length; i++) {
        const [a, b] = [pts[i]!, pts[i + 1]!];
        const horizontal = Math.abs(a.y - b.y) < 0.5;
        const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        el(g, "rect", {
          class: "am-grip",
          "data-seg": String(i),
          x: m.x - (horizontal ? 10 : 3.5) * u,
          y: m.y - (horizontal ? 3.5 : 10) * u,
          width: (horizontal ? 20 : 7) * u,
          height: (horizontal ? 7 : 20) * u,
          rx: 3 * u,
        }).append(title(`Drag to move this part (${horizontal ? "route-y" : "route-x"}); double-click: automatic`));
      }
      // Ends: dots to drag to a port.
      for (const end of [0, 1] as const) {
        const p = end === 0 ? pts[0]! : pts[pts.length - 1]!;
        const e = edge.ends[end];
        el(g, "circle", { class: `am-end${e?.side ? " set" : ""}`, "data-end": String(end), cx: p.x, cy: p.y, r: 5.5 * u }).append(
          title(`${e?.side ? `Port ${e.side}${e.offset !== null ? `_${e.offset}` : ""}` : "Attached automatically"} · drag along the outline or to another node; double-click: automatic`),
        );
      }
    }
  }

  /** Dashed lines from a node to the nodes its `align` attributes follow. */
  private drawAlignGuides(g: SVGGElement, node: MapNode, cur: { map: SourceMap; geometry: Geometry }) {
    const text = this.host.doc();
    const box = cur.geometry.boxes[node.id];
    if (!box) return;
    for (const a of node.attrs.filter((x) => /^align(-|$)/.test(x.key))) {
      const words = attrValue(text, a).split(/\s+/);
      const target = cur.geometry.boxes[words[0]!.replace(/\.(top|bottom|left|right)(_\d+)?$/, "")];
      if (!target) continue;
      const sides = a.key === "align" ? words.slice(1) : [a.key.slice(6)];
      for (const s of sides.length ? sides : ["middle"]) this.guide(g, box, target, s as AlignSide, "existing");
    }
  }

  /** A guide line along `side` of `target`, spanning both boxes. */
  private guide(g: SVGGElement, box: Box, target: Box, side: AlignSide, kind: "existing" | "snap" | "same", tag?: string) {
    const v = lineOf(target, side);
    const vertical = side === "left" || side === "right" || side === "center";
    const lo = vertical ? Math.min(box.y, target.y) : Math.min(box.x, target.x);
    const hi = vertical ? Math.max(box.y + box.h, target.y + target.h) : Math.max(box.x + box.w, target.x + target.w);
    const pad = 8 * this.unit();
    el(g, "line", vertical ? { class: `am-guide ${kind}`, x1: v, x2: v, y1: lo - pad, y2: hi + pad } : { class: `am-guide ${kind}`, y1: v, y2: v, x1: lo - pad, x2: hi + pad });
    if (tag) this.tag(g, vertical ? { x: v, y: lo - pad } : { x: hi + pad, y: v }, tag);
  }

  private tag(g: SVGGElement, at: Pt, text: string) {
    const u = this.unit();
    const t = el(g, "g", { class: "am-tag", transform: `translate(${at.x} ${at.y}) scale(${u})` });
    const label = el(t, "text", { x: 6, y: -6 });
    label.textContent = text;
    t.prepend(el(t, "rect", { x: 2, y: -19, width: text.length * 6.4 + 8, height: 17, rx: 4 }));
  }

  // ---------------------------------------------------------------- pointer

  /**
   * A press on the canvas. Returns true when the editor takes it (the canvas must not pan);
   * a press on a node only becomes a move once the pointer has moved a few pixels.
   */
  pointerDown(e: PointerEvent): boolean {
    this.dragged = false;
    if (e.button !== 0 || !this.host.current()) return false;
    this.pressAt = this.toDiagram(e.clientX, e.clientY);
    if (this.picking) {
      this.dragged = true;
      const done = this.picking;
      this.stopPicking();
      const id = this.nodeAt(this.pressAt);
      if (id) done(id);
      return true;
    }
    if (this.placing) {
      this.dragged = true;
      this.place(this.pressAt);
      return true;
    }
    const t = e.target instanceof Element ? e.target : null;
    if (!t) return false;
    this.closePicker();
    const size = t.closest<SVGElement>("[data-size]");
    if (size) return this.start(e, this.sizeGesture(size.dataset.size as SizeDir));
    const plus = t.closest<SVGElement>("[data-plus]");
    if (plus) return this.start(e, this.addGesture(plus.dataset.plus as Side));
    const end = t.closest<SVGElement>("[data-end]");
    if (end) return this.start(e, this.portGesture(Number(end.dataset.end) as 0 | 1));
    const seg = t.closest<SVGElement>("[data-seg]");
    if (seg) return this.start(e, this.segmentGesture(Number(seg.dataset.seg)));
    const sel = this.host.selection();
    const node = t.closest("[data-id]");
    const edge = t.closest("[data-edge]");
    // Labels and channel circles of the selected element.
    if (sel?.kind === "node" && node?.getAttribute("data-id") === sel.id && t.closest("text") && !t.closest("[data-label]")) {
      return this.start(e, this.nodeLabelGesture(sel.id), true);
    }
    if (sel?.kind === "edge" && edge && Number(edge.getAttribute("data-edge")) === sel.index) {
      if (t.closest("text")) return this.start(e, this.edgeLabelGesture(sel.index), true);
      if (t.tagName === "circle" || (t.tagName === "rect" && !t.classList.contains("am-hit"))) return this.start(e, this.channelGesture(sel.index), true);
    }
    if (node && !edge) {
      const id = node.getAttribute("data-id")!;
      return this.start(e, this.moveGesture(id), true);
    }
    return false;
  }

  /** Run a gesture; `lazy`: only once the pointer has moved (a click stays a click). */
  private start(e: PointerEvent, gesture: CanvasEditor["gesture"] | null, lazy = false): boolean {
    if (!gesture) return false;
    const from = { x: e.clientX, y: e.clientY };
    let active = !lazy;
    let moved = false;
    const begin = () => {
      this.gesture = gesture;
      document.body.classList.add("am-dragging");
    };
    if (active) {
      begin();
      this.dragged = true;
    }
    const id = e.pointerId;
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      // A few pixels of jitter keep a click a click (no drop value, handles stay for a double-click).
      if (!moved && Math.hypot(ev.clientX - from.x, ev.clientY - from.y) < DRAG_START) return;
      if (!moved) {
        // The handles step aside; the gesture draws its own feedback.
        this.overlay?.remove();
        this.overlay = null;
      }
      moved = true;
      if (!active) {
        active = true;
        begin();
      }
      if (this.gesture !== gesture) return;
      this.dragged = true;
      gesture.move(this.toDiagram(ev.clientX, ev.clientY), ev);
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      document.body.classList.remove("am-dragging");
      if (this.gesture !== gesture) return; // cancelled, or never started
      this.gesture = null;
      if (ev.type === "pointercancel") gesture.cancel();
      else gesture.drop(this.toDiagram(ev.clientX, ev.clientY), ev);
      if (moved) this.redraw();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    if (!lazy) e.preventDefault();
    return true;
  }

  /** A layer for a gesture's feedback (removed when it ends). */
  private layer(): SVGGElement {
    const g = document.createElementNS(NS, "g");
    g.setAttribute("class", "am-edit");
    this.svg()!.append(g);
    return g;
  }

  // ---------------------------------------------------------------- move a node

  private moveGesture(id: string): CanvasEditor["gesture"] | null {
    const cur = this.host.current()!;
    const node = cur.map.nodes.find((n) => n.id === id);
    const box = cur.geometry.boxes[id];
    if (!node || !box) return null;
    const where = layoutOf(cur.map, node);
    const grid = cur.geometry.grids[node.layoutOwner ?? ""];
    const text = this.host.doc();
    const token = text.slice(node.idStart, node.idEnd);
    /**
     * The matrix to move in, the node's cells there, and how to write it back: the layout as
     * written; or, for a scope without one, a new layout from where the nodes are drawn now.
     */
    const base: { grid: string[][]; cells: [number, number][]; write: (g: string[][]) => Edit[] } | string = where
      ? {
          grid: readGrid(text, where.layout),
          // Not in the matrix yet (placed automatically): it lands in an empty cell.
          cells: where.placed ? cellsOf(where.layout, id) : [],
          write: (g) => writeGrid(text, where.layout, g),
        }
      : grid
        ? (() => {
            const auto = autoGrid(cur, node.layoutOwner, text, grid);
            return typeof auto === "string" ? auto : { grid: auto, cells: cellsOf2(auto, token), write: (g: string[][]) => addLayout(text, cur.map, node.layoutOwner, g) };
          })()
        : `${id} can't be moved here`;
    const cells = typeof base === "string" ? [] : base.cells;
    // An unplaced node moves as one cell, from where it is drawn.
    const anchor: [number, number] | null = cells.length || !grid ? null : [trackAt(grid.y, grid.h, grid.gapY, box.y + box.h / 2), trackAt(grid.x, grid.w, grid.gapX, box.x + box.w / 2)];
    let layer: SVGGElement | null = null;
    const start = this.pressAt;
    /** The other scope it would move to (null: the diagram), and the cell there. */
    let into: { scope: string | null; at: [number, number] | null; taken: boolean } | null = null;
    const movable = reparentProblem(text, cur.map, id) === null;
    const own = subtree(cur.map, id);
    const groups = movable ? groupIds(cur.map).filter((g) => !own.has(g) && groupProblem(text, cur.map, g) === null) : [];
    /** The scope under the pointer: the innermost group; its own a little past its box too. */
    const scopeAt = (p: Pt): string | null => {
      if (!movable) return node.parent;
      const area = (g: string) => cur.geometry.boxes[g]!.w * cur.geometry.boxes[g]!.h;
      const best = groups.filter((g) => cur.geometry.boxes[g] && inBox(cur.geometry.boxes[g]!, p)).sort((a, b) => area(a) - area(b))[0] ?? null;
      const home = node.parent !== null ? cur.geometry.boxes[node.parent] : undefined;
      const outward = best === null || ancestors(cur.map, node.parent ?? "").has(best);
      return home && outward && inBox(home, p, LEAVE) ? node.parent : best;
    };
    let result: { dest: [number, number]; pad: GridPad; align: { value: string; same: boolean } | null } | null = null;
    const excluded = new Set([...subtree(cur.map, id), ...ancestors(cur.map, id)]);
    const others = Object.entries(cur.geometry.boxes).filter(([k]) => !excluded.has(k) && cur.map.nodes.some((n) => n.id === k));
    return {
      move: (p, e) => {
        layer?.remove();
        layer = this.layer();
        const dx = p.x - start.x;
        const dy = p.y - start.y;
        let ghost = { x: box.x + dx, y: box.y + dy, w: box.w, h: box.h };
        result = null;
        into = null;
        const scope = scopeAt(p);
        if (scope !== node.parent) {
          const target = cur.map.layouts.find((l) => l.owner === scope);
          const tracks = cur.geometry.grids[scope ?? ""];
          if (scope !== null) el(layer, "rect", { class: "am-target", ...rect(cur.geometry.boxes[scope]!) });
          let at: [number, number] | null = null;
          let taken = false;
          if (target && tracks) {
            const cell: [number, number] = [trackAt(tracks.y, tracks.h, tracks.gapY, p.y), trackAt(tracks.x, tracks.w, tracks.gapX, p.x)];
            const cells = readGrid(text, target);
            taken = (cells[cell[0]]?.[cell[1]] ?? ".") !== ".";
            // Over a node of the group: any free cell of it will do. In the diagram the cell counts.
            if (!taken) el(layer, "rect", { class: "am-cell", ...cellRect(tracks, cell[0], cell[1], 0, 0) });
            at = taken && scope !== null ? null : cell;
            taken &&= scope === null;
          }
          into = { scope, at, taken };
          el(layer, "rect", { class: "am-ghost", ...rect(ghost) });
          this.tag(layer, { x: ghost.x, y: ghost.y }, taken ? "cell is taken" : scope === null ? `out of ${node.parent}` : `into ${scope}`);
          return;
        }
        // Cell under the ghost's first cell (a new row / column past the edges).
        if (grid && typeof base !== "string" && (cells.length || anchor)) {
          const own = cells.length ? cells : [anchor!];
          const r0 = Math.min(...own.map((c) => c[0]));
          const c0 = Math.min(...own.filter((c) => c[0] === r0).map((c) => c[1]));
          const firstW = grid.w[c0] ?? box.w;
          const firstH = grid.h[r0] ?? box.h;
          const col = trackAt(grid.x, grid.w, grid.gapX, ghost.x + Math.min(firstW, box.w) / 2);
          const row = trackAt(grid.y, grid.h, grid.gapY, ghost.y + Math.min(firstH, box.h) / 2);
          const pad: GridPad = { top: Math.max(0, -row), left: Math.max(0, -col), bottom: 0, right: 0 };
          const rows = base.grid.length;
          const cols = base.grid[0]!.length;
          const spanR = Math.max(...own.map((c) => c[0])) - r0;
          const spanC = Math.max(...own.map((c) => c[1])) - c0;
          pad.bottom = Math.max(0, row + spanR - (rows - 1));
          pad.right = Math.max(0, col + spanC - (cols - 1));
          const dest: [number, number] = [row + pad.top, col + pad.left];
          // The cells it would cover.
          const area = cellRect(grid, row, col, spanR, spanC);
          el(layer, "rect", { class: `am-cell${pad.top || pad.left || pad.bottom || pad.right ? " new" : ""}`, ...area });
          // Alignment: snap the ghost onto lines of other nodes.
          let align: { value: string; same: boolean } | null = null;
          if (!e.shiftKey) {
            const snap = this.snapAlign(ghost, others, area, box);
            if (snap) {
              ghost = snap.ghost;
              align = { value: `${snap.target} ${snap.side}`, same: snap.same };
              this.guide(layer, ghost, cur.geometry.boxes[snap.target]!, snap.side, snap.same ? "same" : "snap", snap.same ? undefined : `align: ${snap.target} ${snap.side}`);
            }
          }
          result = { dest, pad, align };
        }
        el(layer, "rect", { class: "am-ghost", ...rect(ghost) });
      },
      drop: () => {
        layer?.remove();
        if (into) {
          if (into.taken) return this.host.toast("That cell is taken: drop on an empty cell", "error");
          const edits = moveToScope(text, cur.map, id, into.scope, into.at);
          if (typeof edits === "string") return this.host.toast(edits, "error");
          if (this.host.apply(edits)) this.host.toast(into.scope === null ? `Moved ${id} out of ${node.parent}` : `Moved ${id} into ${into.scope}`);
          return;
        }
        if (typeof base === "string") return this.host.toast(base, "error");
        if (!result) return;
        const g = padGrid(base.grid, result.pad);
        const from = cells.map(([r, c]): [number, number] => [r + result!.pad.top, c + result!.pad.left]);
        let out: string[][] | string;
        if (from.length) out = moveInGrid(g, from, token, result.dest);
        else if ((g[result.dest[0]]?.[result.dest[1]] ?? ".") !== ".") out = "That cell is taken";
        else {
          out = g.map((r) => [...r]);
          out[result.dest[0]]![result.dest[1]] = token;
        }
        if (typeof out === "string") return this.host.toast(out, "error");
        // Rows and columns left empty at the end by the move go (the original's own are kept).
        const before = base.grid.map((r) => [...r]);
        for (const [r, c] of cells) before[r]![c] = ".";
        const orig = trimGrid(before, 1, 1);
        const edits: Edit[] = [];
        const moved = !from.length || result.dest[0] !== from[0]![0] || result.dest[1] !== from[0]![1];
        if (moved) edits.push(...base.write(unpadGrid(out, result.pad, orig.length, orig[0]!.length)));
        if (moved && !where) this.host.toast("Added a layout matrix: positions are now written in the source");
        const hadAlign = node.attrs.some((a) => /^align(-|$)/.test(a.key));
        if (result.align && !result.align.same) edits.push(...setAlign(text, node, result.align.value));
        else if (!result.align && hadAlign) {
          edits.push(...setAlign(text, node, null));
          this.host.toast(`${id}: alignment removed (drop on a guide to align)`);
        }
        if (edits.length) this.host.apply(edits);
      },
      cancel: () => layer?.remove(),
    };
  }

  /**
   * The closest line of another node within reach of the ghost (top/middle/bottom, then
   * left/center/right), and where the node would sit there. `same`: the node lines up there
   * anyway (centered in its cells), so no `align` is needed.
   */
  private snapAlign(ghost: Box, others: [string, Box][], area: { x: number; y: number; width: number; height: number }, own: Box) {
    const reach = 6 * this.unit();
    let best: { target: string; side: AlignSide; d: number; ghost: Box; same: boolean } | null = null;
    const home = { x: area.x + (area.width - own.w) / 2, y: area.y + (area.height - own.h) / 2, w: own.w, h: own.h };
    for (const [id, o] of others) {
      for (const side of ["top", "middle", "bottom", "left", "center", "right"] as AlignSide[]) {
        const d = lineOf(ghost, side) - lineOf(o, side);
        if (Math.abs(d) > reach || (best && Math.abs(d) >= best.d)) continue;
        const vertical = side === "left" || side === "center" || side === "right";
        const snapped = vertical ? { ...ghost, x: ghost.x - d } : { ...ghost, y: ghost.y - d };
        const same = Math.abs(lineOf(home, side) - lineOf(o, side)) < 0.5;
        best = { target: id, side, d: Math.abs(d), ghost: snapped, same };
      }
    }
    return best;
  }

  // ---------------------------------------------------------------- add a connected node

  private addGesture(side: Side): CanvasEditor["gesture"] {
    const cur = this.host.current()!;
    const sel = this.host.selection();
    if (sel?.kind !== "node") return null;
    const node = cur.map.nodes.find((n) => n.id === sel.id)!;
    const box = cur.geometry.boxes[sel.id]!;
    const from = sidePoint(box, side, 50);
    let layer: SVGGElement | null = null;
    let moved = false;
    return {
      move: (p) => {
        moved = true;
        layer?.remove();
        layer = this.layer();
        el(layer, "line", { class: "am-band", x1: from.x, y1: from.y, x2: p.x, y2: p.y });
        const over = this.nodeAt(p, sel.id);
        if (over) el(layer, "rect", { class: "am-target", ...rect(cur.geometry.boxes[over]!) });
      },
      drop: (p, e) => {
        layer?.remove();
        const client = { x: e.clientX, y: e.clientY };
        if (!moved) return this.connectPicker(node, side, null, this.toClient(sidePoint(box, side, 50)));
        const over = this.nodeAt(p, sel.id);
        if (over) return this.edgePicker(node, cur.map.nodes.find((n) => n.id === over)!, client);
        this.connectPicker(node, side, p, client);
      },
      cancel: () => layer?.remove(),
    };
  }

  /** The node under a diagram point (innermost), other than `except`. */
  private nodeAt(p: Pt, except?: string): string | null {
    const cur = this.host.current();
    if (!cur) return null;
    let best: [string, number] | null = null;
    for (const [id, b] of Object.entries(cur.geometry.boxes)) {
      if (id === except || p.x < b.x || p.x > b.x + b.w || p.y < b.y || p.y > b.y + b.h) continue;
      if (!cur.map.nodes.some((n) => n.id === id && n.kind !== "lane")) continue;
      if (!best || b.w * b.h < best[1]) best = [id, b.w * b.h];
    }
    return best?.[0] ?? null;
  }

  /** Menu of new connected nodes; `at`: the diagram point dropped on (null: next cell in `side`'s direction). */
  private connectPicker(node: MapNode, side: Side, at: Pt | null, client: Pt) {
    const cur = this.host.current()!;
    const list = connectionsFrom(cur.type, node.kind);
    this.openPicker(client, `New node from ${node.id}`, list.map((c) => ({ label: c.op, kind: c.toKind, detail: c.label, run: () => this.addConnected(node, c, side, at) })));
  }

  /** Menu of edge types between two existing nodes. */
  private edgePicker(a: MapNode, b: MapNode, client: Pt) {
    const cur = this.host.current()!;
    const list = opsBetween(cur.type, a.kind, b.kind);
    if (!list.length) return this.host.toast(`A ${a.kind} can't be joined to a ${b.kind} in this diagram`, "error");
    this.openPicker(client, `${a.id} → ${b.id}`, list.map((c) => ({ label: c.op, kind: "", detail: c.label, run: () => this.host.apply(addEdge(this.host.doc(), cur.map, { from: a.id, op: c.op, to: b.id })) })));
  }

  /** Add a node of the connection's kind next to `node` (or at `at`) and the edge to it. */
  private addConnected(node: MapNode, c: Connection, side: Side, at: Pt | null) {
    const cur = this.host.current()!;
    const text = this.host.doc();
    const id = freshNodeId(text, cur.map, c.toKind);
    const edits: Edit[] = [...addNode(text, cur.map, { kind: c.toKind, id, label: null, parent: node.parent })];
    if (!edits.length) return this.host.toast(`Can't declare a node next to ${node.id} here (inside a template instance?): add it in the source`, "error");
    const where = layoutOf(cur.map, node);
    if (where?.placed) {
      const grid = cur.geometry.grids[node.layoutOwner ?? ""];
      const cells = cellsOf(where.layout, node.id);
      let g = readGrid(text, where.layout);
      let target: [number, number];
      if (at && grid) target = [trackAt(grid.y, grid.h, grid.gapY, at.y), trackAt(grid.x, grid.w, grid.gapX, at.x)];
      else target = nextFree(g, cells, side);
      // Past the edges: add rows / columns.
      const pad = { ...NO_PAD, top: Math.max(0, -target[0]), left: Math.max(0, -target[1]) };
      pad.bottom = Math.max(0, target[0] - (g.length - 1));
      pad.right = Math.max(0, target[1] - (g[0]!.length - 1));
      g = padGrid(g, pad);
      const [r, cc] = [target[0] + pad.top, target[1] + pad.left];
      if (g[r]![cc] !== ".") return this.host.toast("That cell is taken: drop on an empty cell", "error");
      g[r]![cc] = id;
      edits.push(...writeGrid(text, where.layout, g));
    }
    edits.push(...addEdge(text, cur.map, { from: text.slice(node.idStart, node.idEnd), op: c.op, to: id }));
    if (this.host.apply(edits)) this.host.selectLater({ kind: "node", id }, "label");
  }

  // ---------------------------------------------------------------- add a node on its own

  /** Menu of the diagram type's node kinds; the chosen one is placed with the next click. */
  addMenu(client: Pt, onEnd: () => void) {
    const cur = this.host.current();
    if (!cur) return this.host.toast("Fix the errors first: nodes are placed on the rendered diagram", "error");
    const kinds = NODE_KINDS[cur.type] ?? [];
    this.openPicker(
      client,
      "Add node",
      kinds.map((k) => ({ label: "", kind: k, detail: "then click an empty cell", run: () => this.startPlacing(k, onEnd) })),
      onEnd,
    );
  }

  private startPlacing(kind: string, onEnd: () => void) {
    this.stopPlacing();
    this.placing = { kind, onEnd, layer: null };
    document.body.classList.add("am-placing");
    this.host.toast(`Click an empty cell to place the ${kind} (Esc cancels)`);
    const hover = (e: PointerEvent) => {
      if (!this.placing || !this.svg()) return;
      this.placing.layer?.remove();
      const spot = this.cellAt(this.toDiagram(e.clientX, e.clientY));
      if (!spot?.area) return;
      this.placing.layer = this.layer();
      el(this.placing.layer, "rect", { class: `am-cell${spot.free ? " new" : ""}`, ...spot.area });
    };
    this.host.preview.addEventListener("pointermove", hover);
    const stop = this.placing.onEnd;
    this.placing.onEnd = () => {
      this.host.preview.removeEventListener("pointermove", hover);
      stop();
    };
  }

  /** Wait for a click on a node (Esc cancels). */
  pickNode(done: (id: string) => void) {
    this.stopPlacing();
    this.picking = done;
    document.body.classList.add("am-placing");
  }

  private stopPicking() {
    this.picking = null;
    document.body.classList.remove("am-placing");
  }

  stopPlacing() {
    if (!this.placing) return;
    this.placing.layer?.remove();
    this.placing.onEnd();
    this.placing = null;
    document.body.classList.remove("am-placing");
  }

  /** The matrix cell at a diagram point: in the innermost compound with a layout around it, else the diagram's. */
  private cellAt(p: Pt): { owner: string | null; row: number; col: number; free: boolean; inMatrix: boolean; area: { x: number; y: number; width: number; height: number } | null } | null {
    const cur = this.host.current();
    if (!cur) return null;
    let owner: string | null = null;
    let size = Infinity;
    for (const id of groupIds(cur.map)) {
      const b = cur.geometry.boxes[id];
      if (!b || !inBox(b, p) || b.w * b.h >= size) continue;
      owner = id;
      size = b.w * b.h;
    }
    const g = cur.geometry.grids[owner ?? ""];
    const layout = cur.map.layouts.find((l) => l.owner === owner);
    // Without a matrix the node is placed automatically, somewhere in the group (or the diagram).
    if (!g || !layout) return { owner, row: 0, col: 0, free: true, inMatrix: false, area: owner === null ? null : rect(cur.geometry.boxes[owner]!) };
    const row = trackAt(g.y, g.h, g.gapY, p.y);
    const col = trackAt(g.x, g.w, g.gapX, p.x);
    const grid = readGrid(this.host.doc(), layout);
    const free = (grid[row]?.[col] ?? ".") === ".";
    return { owner, row, col, free, inMatrix: true, area: cellRect(g, row, col, 0, 0) };
  }

  private place(p: Pt) {
    const cur = this.host.current();
    const placing = this.placing;
    this.stopPlacing();
    if (!cur || !placing) return;
    const spot = this.cellAt(p);
    if (!spot) return;
    const text = this.host.doc();
    if (spot.owner !== null) {
      if (!spot.free) return this.host.toast("That cell is taken: click an empty cell, or use Group in the context bar of the node around it", "error");
      const added = addInside(text, cur.map, spot.owner, placing.kind, spot.area && spot.inMatrix ? [spot.row, spot.col] : null);
      if (typeof added === "string") return this.host.toast(added, "error");
      if (this.host.apply(added.edits)) this.host.selectLater({ kind: "node", id: added.id }, "label");
      return;
    }
    const id = freshNodeId(text, cur.map, placing.kind);
    const edits: Edit[] = addNode(text, cur.map, { kind: placing.kind, id, label: null, parent: spot.owner });
    if (!edits.length) return this.host.toast(`Can't declare a node in ${spot.owner} (a template instance?): add it in the source`, "error");
    const layout = cur.map.layouts.find((l) => l.owner === spot.owner);
    if (layout && spot.area) {
      if (!spot.free) return this.host.toast("That cell is taken: click an empty cell", "error");
      let g = readGrid(text, layout);
      const pad = { ...NO_PAD, top: Math.max(0, -spot.row), left: Math.max(0, -spot.col) };
      pad.bottom = Math.max(0, spot.row - (g.length - 1));
      pad.right = Math.max(0, spot.col - (g[0]!.length - 1));
      g = padGrid(g, pad);
      g[spot.row + pad.top]![spot.col + pad.left] = id;
      edits.push(...writeGrid(text, layout, g));
    }
    if (this.host.apply(edits)) this.host.selectLater({ kind: "node", id }, "label");
  }

  // ---------------------------------------------------------------- picker

  /** Called when the open picker closes without a choice. */
  private pickerCancel: (() => void) | null = null;

  private openPicker(client: Pt, heading: string, items: { label: string; kind: string; detail: string; run: () => void }[], onCancel?: () => void) {
    this.closePicker();
    const box = document.createElement("div");
    box.className = "am-picker";
    box.setAttribute("role", "menu");
    box.innerHTML = `<div class="am-picker-head">${escape(heading)}</div>`;
    for (const it of items) {
      const b = document.createElement("button");
      b.type = "button";
      b.setAttribute("role", "menuitem");
      b.innerHTML = `<code>${escape(it.label)}</code><b>${escape(it.kind)}</b><span>${escape(it.detail)}</span>`;
      b.addEventListener("click", () => {
        this.pickerCancel = null;
        this.closePicker();
        it.run();
      });
      box.append(b);
    }
    document.body.append(box);
    const r = box.getBoundingClientRect();
    box.style.left = `${Math.min(client.x + 8, innerWidth - r.width - 8)}px`;
    box.style.top = `${Math.min(client.y + 8, innerHeight - r.height - 8)}px`;
    box.querySelector("button")?.focus();
    const away = (e: PointerEvent) => {
      if (!box.contains(e.target as Node)) this.closePicker();
    };
    setTimeout(() => document.addEventListener("pointerdown", away, { capture: true }), 0);
    this.picker = box;
    this.pickerCancel = onCancel ?? null;
    (box as unknown as { away: typeof away }).away = away;
  }

  closePicker() {
    if (!this.picker) return;
    document.removeEventListener("pointerdown", (this.picker as unknown as { away: (e: PointerEvent) => void }).away, { capture: true });
    this.picker.remove();
    this.picker = null;
    const cancel = this.pickerCancel;
    this.pickerCancel = null;
    cancel?.();
  }

  // ---------------------------------------------------------------- ports

  private portGesture(end: 0 | 1): CanvasEditor["gesture"] {
    const cur = this.host.current()!;
    const sel = this.host.selection();
    if (sel?.kind !== "edge") return null;
    const edge = cur.map.edges[sel.index]!;
    const own = edge.ends[end]!.id;
    let layer: SVGGElement | null = null;
    let port: { node: string; side: Side; offset: number } | null = null;
    return {
      move: (p, e) => {
        layer?.remove();
        layer = this.layer();
        const over = this.nodeAt(p) ?? own;
        const box = cur.geometry.boxes[over];
        if (!box) return;
        const near = nearestSide(box, p);
        const step = e.shiftKey ? 5 : 25;
        const offset = Math.round(near.t / step) * step;
        port = { node: over, side: near.side, offset: Math.min(100, Math.max(0, offset)) };
        const q = sidePoint(box, near.side, port.offset);
        if (over !== own) el(layer, "rect", { class: "am-target", ...rect(box) });
        el(layer, "circle", { class: "am-port", cx: q.x, cy: q.y, r: 5 * this.unit() });
        this.tag(layer, q, port.offset === 50 ? near.side : `${near.side}_${port.offset}`);
      },
      drop: () => {
        layer?.remove();
        if (!port) return;
        let node: string | null = null;
        if (port.node !== own) {
          const kinds = [0, 1].map((i) => cur.map.nodes.find((n) => n.id === (i === end ? port!.node : edge.ends[i]!.id))?.kind ?? "");
          if (!opsBetween(cur.type, kinds[0]!, kinds[1]!).some((c) => c.op === edge.op || (c.op === "<R-" && edge.op === "-R>"))) {
            return this.host.toast(`This edge can't end on ${port.node} (a ${kinds[end]})`, "error");
          }
          node = port.node;
        }
        this.host.apply(setEdgeEnd(this.host.doc(), edge, end, node, port.side, port.offset));
      },
      cancel: () => layer?.remove(),
    };
  }

  /** Double-click: an end back to automatic attachment, a segment back to automatic routing. */
  doubleClick(e: MouseEvent): boolean {
    const t = e.target instanceof Element ? e.target : null;
    const cur = this.host.current();
    const sel = this.host.selection();
    const size = t?.closest<SVGElement>("[data-size]");
    if (size && cur && sel?.kind === "node") {
      const node = cur.map.nodes.find((n) => n.id === sel.id);
      const dir = size.dataset.size as SizeDir;
      const keys: [string, null][] = [...(dir !== "y" ? [["min-width", null] as [string, null]] : []), ...(dir !== "x" ? [["min-height", null] as [string, null]] : [])];
      if (node) this.host.apply(setAttrs(this.host.doc(), nodeDecl(node), keys));
      return true;
    }
    if (!t || !cur || sel?.kind !== "edge") return false;
    const edge = cur.map.edges[sel.index];
    if (!edge) return false;
    const end = t.closest<SVGElement>("[data-end]");
    if (end) {
      this.host.apply(setEdgeEnd(this.host.doc(), edge, Number(end.dataset.end) as 0 | 1, null, null, null));
      return true;
    }
    if (t.closest("[data-seg]")) {
      const text = this.host.doc();
      const keys = edge.attrs.filter((a) => a.key === "route-x" || a.key === "route-y").map((a) => a.key);
      const edits = keys.length ? setAttr(text, edgeDecl(edge), keys[0]!, null) : [];
      if (edits.length) this.host.apply(edits);
      return true;
    }
    return false;
  }

  // ---------------------------------------------------------------- node size

  /**
   * Drag a size handle: `min-width` / `min-height` in 10 px steps, or another node's name when
   * the edge lines up with its size (Shift: no snapping). The box still fills its matrix track
   * and grows for its label, so it can end up larger than asked.
   */
  private sizeGesture(dir: SizeDir): CanvasEditor["gesture"] {
    const cur = this.host.current()!;
    const sel = this.host.selection();
    if (sel?.kind !== "node") return null;
    const node = cur.map.nodes.find((n) => n.id === sel.id)!;
    const box = cur.geometry.boxes[sel.id]!;
    const start = this.pressAt;
    const excluded = new Set([...subtree(cur.map, sel.id), ...ancestors(cur.map, sel.id)]);
    const others = Object.entries(cur.geometry.boxes).filter(([k]) => !excluded.has(k) && cur.map.nodes.some((n) => n.id === k && !FIXED_SIZE.has(n.kind) && n.kind !== "lane"));
    let layer: SVGGElement | null = null;
    let result: { w: string | null; h: string | null } | null = null;
    /** New size along one axis: a node's name when within reach of its size, else px. */
    const measure = (size: number, axis: "w" | "h", snap: boolean): { v: number; value: string } => {
      const reach = 6 * this.unit();
      if (snap) {
        let best: [string, number] | null = null;
        for (const [id, b] of others) if (Math.abs(b[axis] - size) <= reach && (!best || Math.abs(b[axis] - size) < Math.abs(best[1] - size))) best = [id, b[axis]];
        if (best) return { v: best[1], value: best[0] };
      }
      const v = Math.max(20, Math.round(size / 10) * 10);
      return { v, value: String(v) };
    };
    return {
      move: (p, e) => {
        layer?.remove();
        layer = this.layer();
        const snap = !e.shiftKey;
        const w = dir !== "y" ? measure(box.w + p.x - start.x, "w", snap) : null;
        const h = dir !== "x" ? measure(box.h + p.y - start.y, "h", snap) : null;
        const ghost = { x: box.x, y: box.y, w: w?.v ?? box.w, h: h?.v ?? box.h };
        el(layer, "rect", { class: "am-ghost", ...rect(ghost) });
        // Nodes of the same size: their outline.
        for (const [id, b] of others) if ((w && w.value === id) || (h && h.value === id)) el(layer, "rect", { class: "am-target", ...rect(b) });
        const tag = [w && `min-width: ${w.value}`, h && `min-height: ${h.value}`].filter(Boolean).join("; ");
        this.tag(layer, { x: ghost.x + ghost.w, y: ghost.y + ghost.h + 20 * this.unit() }, tag);
        result = { w: w?.value ?? null, h: h?.value ?? null };
      },
      drop: () => {
        layer?.remove();
        if (!result) return;
        const values: [string, string | null][] = [];
        if (result.w !== null) values.push(["min-width", result.w]);
        if (result.h !== null) values.push(["min-height", result.h]);
        this.host.apply(setAttrs(this.host.doc(), nodeDecl(node), values));
      },
      cancel: () => layer?.remove(),
    };
  }

  // ---------------------------------------------------------------- edge segments

  private segmentGesture(seg: number): CanvasEditor["gesture"] {
    const cur = this.host.current()!;
    const sel = this.host.selection();
    if (sel?.kind !== "edge") return null;
    const edge = cur.map.edges[sel.index]!;
    const pts = cur.geometry.routes[sel.index]!;
    const [a, b] = [pts[seg]!, pts[seg + 1]!];
    const horizontal = Math.abs(a.y - b.y) < 0.5;
    const key = horizontal ? "route-y" : "route-x";
    const lines = routeLines(cur, horizontal, { lo: Math.min(horizontal ? a.x : a.y, horizontal ? b.x : b.y), hi: Math.max(horizontal ? a.x : a.y, horizontal ? b.x : b.y) });
    let layer: SVGGElement | null = null;
    let pick: { v: number; value: string } | null = null;
    return {
      move: (p) => {
        layer?.remove();
        layer = this.layer();
        const v = horizontal ? p.y : p.x;
        const reach = 10 * this.unit();
        pick = null;
        for (const l of lines) if (Math.abs(l.v - v) <= reach && (!pick || Math.abs(l.v - v) < Math.abs(pick.v - v))) pick = l;
        const at = pick?.v ?? v;
        el(layer, "line", horizontal ? { class: `am-seg${pick ? " snap" : ""}`, x1: a.x, x2: b.x, y1: at, y2: at } : { class: `am-seg${pick ? " snap" : ""}`, y1: a.y, y2: b.y, x1: at, x2: at });
        if (pick) this.tag(layer, horizontal ? { x: Math.max(a.x, b.x), y: at } : { x: at, y: Math.min(a.y, b.y) }, `${key}: ${pick.value}`);
      },
      drop: () => {
        layer?.remove();
        if (!pick) return this.host.toast(`Drop on a routing line (a gap between nodes, or a node's side or middle)`, "error");
        this.host.apply(setAttr(this.host.doc(), edgeDecl(edge), key, pick.value));
      },
      cancel: () => layer?.remove(),
    };
  }

  // ---------------------------------------------------------------- labels and channels

  private nodeLabelGesture(id: string): CanvasEditor["gesture"] {
    const cur = this.host.current()!;
    const node = cur.map.nodes.find((n) => n.id === id)!;
    const box = cur.geometry.boxes[id]!;
    const compound = cur.map.nodes.some((n) => n.parent === id);
    const fallback = compound ? (node.kind === "storage" ? "top center" : "top start") : "center";
    const spots = labelSpots(box);
    let layer: SVGGElement | null = null;
    let pick: string | null = null;
    return {
      move: (p) => {
        layer?.remove();
        layer = this.layer();
        pick = nearest(spots, p);
        for (const [name, q] of spots) el(layer, "circle", { class: `am-spot${name === pick ? " on" : ""}`, cx: q.x, cy: q.y, r: 4 * this.unit() });
        if (pick) this.tag(layer, spots.get(pick)!, `label: ${pick}`);
      },
      drop: () => {
        layer?.remove();
        if (!pick) return;
        this.host.apply(setAttr(this.host.doc(), nodeDecl(node), "label", pick === fallback ? null : pick));
      },
      cancel: () => layer?.remove(),
    };
  }

  private edgeLabelGesture(index: number): CanvasEditor["gesture"] {
    const cur = this.host.current()!;
    const edge = cur.map.edges[index]!;
    let layer: SVGGElement | null = null;
    let pick: string | null = null;
    // The positions around the label where it is now: above / below / left / right of it, or on the line.
    const mid = this.pressAt;
    const d = 22 * this.unit();
    const spots = new Map<string, Pt>([
      ["top", { x: mid.x, y: mid.y - d }],
      ["bottom", { x: mid.x, y: mid.y + d }],
      ["left", { x: mid.x - d, y: mid.y }],
      ["right", { x: mid.x + d, y: mid.y }],
      ["center", mid],
    ]);
    return {
      move: (p) => {
        layer?.remove();
        layer = this.layer();
        pick = nearest(spots, p);
        for (const [name, q] of spots) el(layer, "circle", { class: `am-spot${name === pick ? " on" : ""}`, cx: q.x, cy: q.y, r: 4 * this.unit() });
        if (pick) this.tag(layer, spots.get(pick)!, `label: ${pick}`);
      },
      drop: () => {
        layer?.remove();
        if (pick) this.host.apply(setAttr(this.host.doc(), edgeDecl(edge), "label", pick));
      },
      cancel: () => layer?.remove(),
    };
  }

  private channelGesture(index: number): CanvasEditor["gesture"] {
    const cur = this.host.current()!;
    const edge = cur.map.edges[index]!;
    const pts = cur.geometry.routes[index]!;
    const key = cur.type === "fmc-er" ? "relation-at" : "channel-at";
    const spots = new Map<string, Pt>([
      ["start", along(pts, 0.12)],
      ["middle", midpoint(pts)],
      ["end", along(pts, 0.88)],
    ]);
    pts.slice(1, -1).forEach((p, i) => spots.set(i === 0 ? "bend" : `bend ${i + 1}`, p));
    let layer: SVGGElement | null = null;
    let pick: string | null = null;
    return {
      move: (p) => {
        layer?.remove();
        layer = this.layer();
        pick = nearest(spots, p);
        for (const [name, q] of spots) el(layer, "circle", { class: `am-spot${name === pick ? " on" : ""}`, cx: q.x, cy: q.y, r: 4 * this.unit() });
        if (pick) this.tag(layer, spots.get(pick)!, `${key}: ${pick}`);
      },
      drop: () => {
        layer?.remove();
        if (pick) this.host.apply(setAttr(this.host.doc(), edgeDecl(edge), key, pick));
      },
      cancel: () => layer?.remove(),
    };
  }
}

// ------------------------------------------------------------------ geometry helpers

type AlignSide = "top" | "middle" | "bottom" | "left" | "center" | "right";
type SizeDir = "x" | "y" | "xy";

/** Kinds drawn at a fixed size: `min-width` / `min-height` have no effect on them. */
const FIXED_SIZE = new Set(["place", "channel", "nop", "relation", "lane"]);

function lineOf(b: Box, side: AlignSide): number {
  switch (side) {
    case "top":
      return b.y;
    case "middle":
      return b.y + b.h / 2;
    case "bottom":
      return b.y + b.h;
    case "left":
      return b.x;
    case "center":
      return b.x + b.w / 2;
    case "right":
      return b.x + b.w;
  }
}

/** The point `pct` percent along a side (left→right on top/bottom, top→bottom on left/right). */
export function sidePoint(b: Box, side: Side, pct: number): Pt {
  const t = pct / 100;
  if (side === "top") return { x: b.x + b.w * t, y: b.y };
  if (side === "bottom") return { x: b.x + b.w * t, y: b.y + b.h };
  if (side === "left") return { x: b.x, y: b.y + b.h * t };
  return { x: b.x + b.w, y: b.y + b.h * t };
}

const outward = (side: Side): Pt => ({ top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } })[side];

/** The side of `b` nearest to `p`, and how far along it (percent). */
export function nearestSide(b: Box, p: Pt): { side: Side; t: number } {
  const clamp = (v: number) => Math.min(100, Math.max(0, v));
  const d: [Side, number][] = [
    ["top", Math.abs(p.y - b.y)],
    ["bottom", Math.abs(p.y - (b.y + b.h))],
    ["left", Math.abs(p.x - b.x)],
    ["right", Math.abs(p.x - (b.x + b.w))],
  ];
  const side = d.sort((a, c) => a[1] - c[1])[0]![0];
  const t = side === "top" || side === "bottom" ? ((p.x - b.x) / b.w) * 100 : ((p.y - b.y) / b.h) * 100;
  return { side, t: clamp(t) };
}

/** The track (column or row) at `v`, counting each gap half to each side; -1 before, n after. */
export function trackAt(starts: number[], sizes: number[], gap: number, v: number): number {
  if (!starts.length) return 0;
  if (v < starts[0]! - gap / 2) return -1;
  for (let i = 0; i < starts.length; i++) if (v <= starts[i]! + sizes[i]! + gap / 2) return i;
  return starts.length;
}

/** The area of cells `row`…`row+spanR` × `col`…`col+spanC` (tracks past the edges: one cell further out). */
function cellRect(g: Geometry["grids"][string], row: number, col: number, spanR: number, spanC: number) {
  const pos = (starts: number[], sizes: number[], gap: number, i: number) => {
    if (i < 0) return { a: starts[0]! - gap - (sizes[0] ?? 0) * (-i), s: sizes[0] ?? 0 };
    if (i >= starts.length) {
      const last = starts.length - 1;
      return { a: starts[last]! + sizes[last]! + gap + (i - starts.length) * (sizes[last]! + gap), s: sizes[last] ?? 0 };
    }
    return { a: starts[i]!, s: sizes[i]! };
  };
  const x0 = pos(g.x, g.w, g.gapX, col);
  const x1 = pos(g.x, g.w, g.gapX, col + spanC);
  const y0 = pos(g.y, g.h, g.gapY, row);
  const y1 = pos(g.y, g.h, g.gapY, row + spanR);
  return { x: x0.a, y: y0.a, width: x1.a + x1.s - x0.a, height: y1.a + y1.s - y0.a };
}

/** The first free cell from a node's cells toward `side` (past the edge: a new row / column). */
function nextFree(g: string[][], cells: [number, number][], side: Side): [number, number] {
  const rows = cells.map((c) => c[0]);
  const cols = cells.map((c) => c[1]);
  const [r0, r1, c0, c1] = [Math.min(...rows), Math.max(...rows), Math.min(...cols), Math.max(...cols)];
  const free = (r: number, c: number) => (g[r]?.[c] ?? ".") === ".";
  if (side === "right") for (let c = c1 + 1; ; c++) if (free(r0, c)) return [r0, c];
  if (side === "left") {
    for (let c = c0 - 1; c >= 0; c--) if (free(r0, c)) return [r0, c];
    return [r0, -1];
  }
  if (side === "bottom") for (let r = r1 + 1; ; r++) if (free(r, c0)) return [r, c0];
  for (let r = r0 - 1; r >= 0; r--) if (free(r, c0)) return [r, c0];
  return [-1, c0];
}

const inBox = (b: Box, p: Pt, margin = 0) => p.x >= b.x - margin && p.x <= b.x + b.w + margin && p.y >= b.y - margin && p.y <= b.y + b.h + margin;

/** Nodes with nodes inside, laid out by themselves (not lanes whose nodes the outer matrix places). */
const groupIds = (map: SourceMap) => map.nodes.filter((n) => childrenOf(map, n.id).some((c) => c.layoutOwner === n.id)).map((n) => n.id);

/** How far past its group's box a dragged node still adds a row or column to it, before it leaves the group. */
const LEAVE = 28;

/** Cells of `token` in a grid. */
function cellsOf2(grid: string[][], token: string): [number, number][] {
  return grid.flatMap((r, i) => r.flatMap((c, j): [number, number][] => (c === token ? [[i, j]] : [])));
}

/**
 * The matrix a scope without `layout` is drawn in: each node of the scope (by the id it is
 * written with) in the tracks its box covers. A message when two nodes share a cell.
 */
function autoGrid(cur: { map: SourceMap; geometry: Geometry }, owner: string | null, text: string, g: Geometry["grids"][string]): string[][] | string {
  const grid = g.y.map(() => g.x.map(() => "."));
  for (const n of cur.map.nodes) {
    if (n.layoutOwner !== owner) continue;
    const b = cur.geometry.boxes[n.id];
    if (!b) continue;
    const [r0, r1] = [trackAt(g.y, g.h, g.gapY, b.y + 1), trackAt(g.y, g.h, g.gapY, b.y + b.h - 1)];
    const [c0, c1] = [trackAt(g.x, g.w, g.gapX, b.x + 1), trackAt(g.x, g.w, g.gapX, b.x + b.w - 1)];
    for (let r = Math.max(0, r0); r <= Math.min(r1, grid.length - 1); r++)
      for (let c = Math.max(0, c0); c <= Math.min(c1, grid[0]!.length - 1); c++) {
        if (grid[r]![c] !== ".") return "These nodes share cells: add a layout matrix in the source to move them";
        grid[r]![c] = text.slice(n.idStart, n.idEnd);
      }
  }
  return grid;
}

/** The node's ancestors (an edge can't align a node with its parents). */
function ancestors(map: SourceMap, id: string): Set<string> {
  const out = new Set<string>();
  for (let n = map.nodes.find((x) => x.id === id); n?.parent; n = map.nodes.find((x) => x.id === n!.parent)) out.add(n.parent);
  return out;
}

/**
 * Lines an edge segment can be routed on, with their `route-x/-y` value: gap centre lines
 * between two facing nodes (near the segment), and nodes' sides and middles.
 */
function routeLines(cur: { map: SourceMap; geometry: Geometry }, horizontal: boolean, span: { lo: number; hi: number }): { v: number; value: string }[] {
  const out: { v: number; value: string }[] = [];
  const boxes = Object.entries(cur.geometry.boxes).filter(([id]) => cur.map.nodes.some((n) => n.id === id && n.kind !== "lane"));
  const along = (b: Box) => (horizontal ? [b.x, b.x + b.w] : [b.y, b.y + b.h]) as [number, number];
  const across = (b: Box) => (horizontal ? [b.y, b.y + b.h] : [b.x, b.x + b.w]) as [number, number];
  const near = (b: Box) => {
    const [a, z] = along(b);
    return Math.max(0, a - span.hi, span.lo - z);
  };
  for (const v of horizontal ? cur.geometry.lanes.y : cur.geometry.lanes.x) {
    const before = boxes.filter(([, b]) => across(b)[1] <= v).sort((p, q) => near(p[1]) - near(q[1]) || across(q[1])[1] - across(p[1])[1])[0];
    const after = boxes.filter(([, b]) => across(b)[0] >= v).sort((p, q) => near(p[1]) - near(q[1]) || across(p[1])[0] - across(q[1])[0])[0];
    if (before && after) out.push({ v: (across(before[1])[1] + across(after[1])[0]) / 2, value: `${before[0]} ${after[0]}` });
  }
  for (const [id, b] of boxes) {
    const [a, z] = across(b);
    const names = horizontal ? ["top", "middle", "bottom"] : ["left", "center", "right"];
    [a, (a + z) / 2, z].forEach((v, i) => out.push({ v, value: `${id} ${names[i]}` }));
  }
  return out;
}

/** Label positions of a node box: a 3×3 grid (sides and corners; `label: top start`, `left`, …). */
function labelSpots(b: Box): Map<string, Pt> {
  const inset = Math.min(14, b.h / 4, b.w / 4);
  const xs = [b.x + inset * 1.6, b.x + b.w / 2, b.x + b.w - inset * 1.6];
  const ys = [b.y + inset, b.y + b.h / 2, b.y + b.h - inset];
  const names = [
    ["top start", "top center", "top end"],
    ["left", "center", "right"],
    ["bottom start", "bottom center", "bottom end"],
  ];
  const m = new Map<string, Pt>();
  names.forEach((row, r) => row.forEach((n, c) => m.set(n, { x: xs[c]!, y: ys[r]! })));
  return m;
}

function nearest(spots: Map<string, Pt>, p: Pt): string | null {
  let best: [string, number] | null = null;
  for (const [k, q] of spots) {
    const d = Math.hypot(q.x - p.x, q.y - p.y);
    if (!best || d < best[1]) best = [k, d];
  }
  return best?.[0] ?? null;
}

/** The point `t` (0–1) of the way along a polyline. */
function along(pts: Pt[], t: number): Pt {
  const lens = pts.slice(1).map((p, i) => Math.hypot(p.x - pts[i]!.x, p.y - pts[i]!.y));
  let rest = lens.reduce((a, b) => a + b, 0) * t;
  for (let i = 0; i < lens.length; i++) {
    if (rest <= lens[i]! || i === lens.length - 1) {
      const k = lens[i] ? Math.min(1, rest / lens[i]!) : 0;
      return { x: pts[i]!.x + (pts[i + 1]!.x - pts[i]!.x) * k, y: pts[i]!.y + (pts[i + 1]!.y - pts[i]!.y) * k };
    }
    rest -= lens[i]!;
  }
  return pts[0]!;
}

const midpoint = (pts: Pt[]) => along(pts, 0.5);

const rect = (b: Box) => ({ x: b.x, y: b.y, width: b.w, height: b.h });

function el<K extends keyof SVGElementTagNameMap>(parent: Element, tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  parent.append(e);
  return e;
}

function title(text: string): SVGTitleElement {
  const t = document.createElementNS(NS, "title");
  t.textContent = text;
  return t;
}

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export type { MapEdge };
