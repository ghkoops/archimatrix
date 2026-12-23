import type { Edge, Endpoint, Side } from "../syntax/ast.js";
import { arcOwner, type Model, styleScopes } from "../model.js";
import { storageRadius, type Box } from "./grid.js";
import { shapePort, shapePortAt, shapeRects, shapeSpans, type Shape } from "./shape.js";
import { defaultTheme, resolveStyle } from "../render/theme.js";

export interface Point {
  x: number;
  y: number;
}

export interface RoutedEdge {
  edge: Edge;
  /** Orthogonal polyline from the `from` node border to the `to` node border. */
  points: Point[];
  /** Where channel circles and labels go: middle of the longest stretch not crossing any border. */
  anchor: { p: Point; dir: Point };
  /**
   * Preferred side for the label (unit vector), when the default would be wrong: outside a
   * self-loop, or outside a pair of opposite edges drawn side by side.
   */
  labelSide?: Point;
}

export interface Lanes {
  x: number[];
  y: number[];
}

type Seg = [Point, Point];
type Candidate = { points: Point[]; penalty: number };

const SIDES: Side[] = ["top", "right", "bottom", "left"];

/**
 * Orthogonal routing on the grid. Edges attach at the center of a node side.
 * For each edge every pair of sides is tried (only the given side when the edge
 * names one, e.g. `a.bottom -> b`), joined by a straight line, an L, or a Z/U
 * through the grid gap lanes. Candidates are scored by boxes crossed, overlap with
 * earlier edges and borders, crossings, bends and length; the cheapest wins.
 */
export function routeEdges(
  model: Model,
  boxes: Map<string, Box>,
  lanes: Lanes = { x: [], y: [] },
  headers: Box[] = [],
  shapes: Map<string, Shape> = new Map(),
  radii: Map<string, number> = new Map(),
  /** ER relation symbols: a reified relation's own arcs (`--`) attach to its symbol, inside the circle. */
  symbols: Map<string, { box: Box }> = new Map(),
): RoutedEdge[] {
  /** The symbol box an arc end attaches to instead of the node, or null. */
  const symbolOf = (e: Edge, id: string) =>
    arcOwner(model, e) === id && model.nodes.get(id)?.flags.includes("reified") ? (symbols.get(id)?.box ?? null) : null;
  /** Attachment point of a side: its center, or for shaped nodes the center of the outline on that side; positions lie on the outline too. */
  const port = (id: string, box: Box, offset: number | null) => (side: Side) => {
    const shape = shapes.get(id);
    return (shape && (offset === null ? shapePort(shape, box, side) : shapePortAt(shape, box, side, offset))) || sidePoint(box, side, offset);
  };
  /** Petri net lanes are areas, not obstacles: arcs cross them freely. */
  const lane = (id: string) => model.nodes.get(id)?.kind === "lane";
  /** Compact sequences: arcs come in at the top and leave at the bottom unless a port says otherwise. */
  const sideOf = (e: Edge, end: "from" | "to") => {
    const ep = e[end];
    if (ep.side) return ep.side;
    return model.nodes.get(ep.id)?.sequence ? (end === "from" ? "bottom" : "top") : null;
  };
  const ancestors = (id: string) => {
    const out = new Set<string>();
    for (let n = model.nodes.get(id)?.parent; n; n = n.parent) out.add(n.id);
    return out;
  };

  // Box borders (outlines of shaped nodes) count as placed segments, so edges don't run along them.
  const placed: Seg[] = [...boxes].filter(([id]) => !lane(id)).flatMap(([id, b]) => {
    const shape = shapes.get(id);
    if (shape) return shape.loops.flatMap((loop) => loop.map((p, i) => [p, loop[(i + 1) % loop.length]!] as Seg));
    const c = [
      { x: b.x, y: b.y },
      { x: right(b), y: b.y },
      { x: right(b), y: bottom(b) },
      { x: b.x, y: bottom(b) },
    ];
    return [[c[0]!, c[1]!], [c[1]!, c[2]!], [c[2]!, c[3]!], [c[3]!, c[0]!]] as Seg[];
  });
  // Lane dividers: in the middle of the gap between neighbouring lanes (as the Petri renderer
  // draws them). Edges may cross them but not run along them.
  const dividers: Seg[] = [];
  for (const n of model.nodes.values()) {
    const box = n.kind === "lane" ? boxes.get(n.id) : undefined;
    if (!box) continue;
    const others = (n.parent?.children ?? model.children).filter((c) => c.kind === "lane" && c !== n).flatMap((c) => boxes.get(c.id) ?? []);
    const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.min(a1, b1) - Math.max(a0, b0) > 1;
    const r = others.filter((o) => o.x >= right(box) - 0.5 && overlap(box.y, bottom(box), o.y, bottom(o))).sort((a, b) => a.x - b.x)[0];
    if (r) {
      const x = (right(box) + r.x) / 2;
      dividers.push([{ x, y: Math.min(box.y, r.y) }, { x, y: Math.max(bottom(box), bottom(r)) }]);
    }
    const d = others.filter((o) => o.y >= bottom(box) - 0.5 && overlap(box.x, right(box), o.x, right(o))).sort((a, b) => a.y - b.y)[0];
    if (d) {
      const y = (bottom(box) + d.y) / 2;
      dividers.push([{ x: Math.min(box.x, d.x), y }, { x: Math.max(right(box), right(d)), y }]);
    }
  }
  /** Areas around channel circles / labels of already routed edges. */
  const markers: Box[] = [];
  /** The edge each marker belongs to. */
  const markerOf = new Map<Box, Edge>();
  const out: RoutedEdge[] = [];

  type Job = { e: Edge; index: number; a: Box; b: Box; cands: Candidate[] | null; obstacles: Box[]; alone: { bends: number; cost: number } };
  /** `route-x` / `route-y` of each edge that has one (style cascade). */
  const routeRefs = new Map<Edge, { x: string[] | null; y: string[] | null }>();
  for (const e of model.edges) {
    const st = resolveStyle(defaultTheme, model.styles, "edge", e.id, e.classes, e.attrs, styleScopes(model, e.scope));
    if (st.routeX || st.routeY) routeRefs.set(e, { x: st.routeX, y: st.routeY });
  }
  const edgeById = new Map(model.edges.filter((e) => e.id !== null).map((e) => [e.id!, e]));
  /** Where an edge's vertical (x) / horizontal (y) part ran, once routed: its own route-x/-y, else its middle such segment. */
  const ranAt = new Map<Edge, { x: number | null; y: number | null }>();
  /**
   * The coordinate a route reference stands for; undefined while it names an edge not routed yet,
   * null when it can't be resolved (unknown ids: reported by the model).
   */
  const routeCoord = (ref: string[], axis: "x" | "y", follower: Edge): number | null | undefined => {
    const [id, second] = ref;
    const box = boxes.get(id!);
    if (second !== undefined) {
      if (!box) return null;
      const other = boxes.get(second);
      if (other) return gapCenter(box, other)[axis];
      if (second === "top") return box.y;
      if (second === "bottom") return bottom(box);
      if (second === "left") return box.x;
      if (second === "right") return right(box);
      return axis === "x" ? box.x + box.w / 2 : box.y + box.h / 2;
    }
    if (box) return axis === "x" ? box.x + box.w / 2 : box.y + box.h / 2;
    const other = edgeById.get(id!);
    if (!other) return null;
    const at = ranAt.get(other);
    if (!at) return routeRefs.has(other) || jobs.some((j) => j.e === other) ? undefined : null;
    if (at[axis] !== null) return at[axis];
    return branchOff(other, axis, follower);
  };
  /** Routed path of each edge (before clipping). */
  const pathOf = new Map<Edge, Point[]>();
  /**
   * A straight edge (no part along `axis`) followed by another: where the follower leaves it.
   * Sharing an end, at the gap line nearest that end (a fan branches off right away); else (or
   * with no gap line along it) at the middle of its longest segment.
   */
  const branchOff = (target: Edge, axis: "x" | "y", follower: Edge): number | null => {
    const pts = pathOf.get(target);
    if (!pts?.length) return null;
    const segs = segments(pts);
    const len = (s: Seg) => Math.hypot(s[1].x - s[0].x, s[1].y - s[0].y);
    const longest = segs.reduce<Seg | null>((m, x) => (!m || len(x) > len(m) ? x : m), null);
    if (!longest) return null;
    const lo = Math.min(longest[0][axis], longest[1][axis]);
    const hi = Math.max(longest[0][axis], longest[1][axis]);
    const shared = [
      [target.from.id, pts[0]!],
      [target.to.id, pts[pts.length - 1]!],
    ].find(([id]) => id === follower.from.id || id === follower.to.id)?.[1] as Point | undefined;
    if (shared) {
      const near = (axis === "x" ? lanes.x : lanes.y).filter((v) => v > lo + 1 && v < hi - 1).sort((u, v) => Math.abs(u - shared[axis]) - Math.abs(v - shared[axis]))[0];
      if (near !== undefined) return near;
    }
    return (lo + hi) / 2;
  };
  /**
   * Coordinate of the segments along `axis` (x: vertical ones): the longest of the inner ones (the
   * middle one on a tie), so a short stub out of a port does not stand for the edge's bend; null if none.
   */
  const runOf = (pts: Point[], axis: "x" | "y"): number | null => {
    const along = segments(pts).filter(([p, q]) => (axis === "x" ? Math.abs(p.x - q.x) < 0.5 && Math.abs(p.y - q.y) > 0.5 : Math.abs(p.y - q.y) < 0.5 && Math.abs(p.x - q.x) > 0.5));
    const inner = along.length > 2 ? along.slice(1, -1) : along;
    const len = (s: Seg) => Math.abs(s[1].x - s[0].x) + Math.abs(s[1].y - s[0].y);
    const mid = (inner.length - 1) / 2;
    let s: Seg | undefined;
    inner.forEach((x, i) => {
      const best = s ? len(s) : -1;
      if (len(x) > best + 0.5 || (Math.abs(len(x) - best) <= 0.5 && Math.abs(i - mid) < Math.abs(inner.indexOf(s!) - mid))) s = x;
    });
    return s ? s[0][axis] : null;
  };
  /** Segments of each routed edge (to let edges on a shared route line overlap). */
  const segsOf = new Map<Edge, Seg[]>();
  const jobs: Job[] = [];
  /** What each node blocks: its box, or for shaped nodes only what the outline covers (not its notches). */
  const solid = new Map([...boxes].map(([id, box]) => [id, shapes.has(id) ? shapeRects(shapes.get(id)!, box) : [box]]));
  model.edges.forEach((e, index) => {
    const a = symbolOf(e, e.from.id) ?? boxes.get(e.from.id);
    const b = symbolOf(e, e.to.id) ?? boxes.get(e.to.id);
    if (!a || !b) return;
    const ancA = ancestors(e.from.id);
    const ancB = ancestors(e.to.id);
    const skip = new Set([...ancA, ...ancB]);
    // An arc from a symbol runs through its own relation's circle.
    for (const id of [e.from.id, e.to.id]) if (symbolOf(e, id)) skip.add(id);
    const obstacles = [...solid].filter(([id]) => !skip.has(id) && !lane(id)).flatMap(([, rects]) => rects);
    const nested = ancB.has(e.from.id) || ancA.has(e.to.id);
    const cands = nested || e.from.id === e.to.id ? null : candidates(port(e.from.id, a, e.from.offset), port(e.to.id, b, e.to.offset), sideOf(e, "from"), sideOf(e, "to"), lanes);
    // Straight lines between facing sides: at the narrower node's center when it lies within
    // the wider node's side (e.g. a node above a wide, spanning node). Modify access (a lens,
    // which must be straight) may also use the middle of any overlap.
    if (cands) cands.push(...overlapStraights(a, b, { ...e.from, side: sideOf(e, "from") }, { ...e.to, side: sideOf(e, "to") }, e.op === "<->", lanes, shapes));
    // Routed alone: natural edges (fewest bends, then cheapest) get first pick of the side centers.
    let solo = cands?.length ? best(cands, obstacles, [], headers, headers) : null;
    // Every simple path crosses a box (e.g. a node sits between the two, and the sides are
    // fixed): also try paths with four bends through the gaps.
    if (cands && solo && solo.cost >= CROSSING) {
      cands.push(...detours(port(e.from.id, a, e.from.offset), port(e.to.id, b, e.to.offset), sideOf(e, "from"), sideOf(e, "to"), lanes));
      solo = best(cands, obstacles, [], headers, headers);
    }
    const alone = solo ? { bends: solo.points.length - 2, cost: solo.cost } : { bends: 0, cost: 0 };
    jobs.push({ e, index, a, b, cands, obstacles, alone });
  });
  jobs.sort((x, y) => x.alone.bends - y.alone.bends || x.alone.cost - y.alone.cost || x.index - y.index);
  // An edge following another edge's route goes after it.
  const follows = (j: Job) => {
    const r = routeRefs.get(j.e);
    return [r?.x, r?.y].flatMap((ref) => (ref && ref.length === 1 && !boxes.has(ref[0]!) ? [edgeById.get(ref[0]!)] : [])).filter((x): x is Edge => !!x);
  };
  for (let pass = 0; pass < jobs.length; pass++) {
    let moved = false;
    for (let i = 0; i < jobs.length; i++) {
      const later = follows(jobs[i]!).map((t) => jobs.findIndex((j) => j.e === t)).filter((k) => k > i);
      if (later.length) {
        const [j] = jobs.splice(i, 1);
        jobs.splice(Math.max(...later), 0, j!);
        moved = true;
        i--;
      }
    }
    if (!moved) break;
  }

  // State diagrams: `a -> b` and `b -> a` (without ports) run side by side on one path.
  const pairUp = model.type === "fmc-state";
  /** Routed path before clipping to rounded outlines. */
  const raw = new Map<Edge, Point[]>();
  const paired = new Set<Edge>();
  const free = (e: Edge) => e.from.side === null && e.to.side === null && e.from.offset === null && e.to.offset === null;
  const radius = (id: string, box: Box) =>
    radii.get(id) ?? (model.nodes.get(id)?.kind === "storage" ? storageRadius(box) : 0);
  /** Extend the ends onto rounded outlines (shaped nodes attach on their outline). */
  const clip = (e: Edge, a: Box, b: Box, pts: Point[]) => {
    // Symbols are rectangles: nothing to clip.
    if (!shapes.has(e.from.id) && !symbolOf(e, e.from.id) && radius(e.from.id, a) > 0) pts = clipToRounded(pts, a, radius(e.from.id, a), "start");
    if (!shapes.has(e.to.id) && !symbolOf(e, e.to.id) && radius(e.to.id, b) > 0) pts = clipToRounded(pts, b, radius(e.to.id, b), "end");
    return pts;
  };
  const stretches = new Map<Edge, Stretch[]>();
  for (const { e, a, b, cands, obstacles } of jobs) {
    let points: Point[];
    let labelSide: Point | undefined;
    let outward: Point | undefined;
    const partner =
      pairUp && e.from.id !== e.to.id && free(e)
        ? out.find((r) => r.edge.from.id === e.to.id && r.edge.to.id === e.from.id && free(r.edge) && !paired.has(r.edge))
        : undefined;
    if (e.from.id === e.to.id) {
      const parent = model.nodes.get(e.from.id)?.parent;
      const loop = selfLoop(a, e.from, e.to, parent ? boxes.get(parent.id) : undefined);
      points = loop.points;
      outward = loop.outward;
    } else if (partner) {
      // Same path, reversed; both lines move apart to their left.
      const base = raw.get(partner.edge)!;
      paired.add(partner.edge).add(e);
      const apart = PAIR_GAP / 2;
      partner.points = clip(partner.edge, b, a, offsetLeft(base, apart));
      partner.labelSide = leftOf(longestDir(base));
      const all = stretchesOf(partner.points, [...boxes].filter(([id]) => id !== e.from.id && id !== e.to.id).map(([, box]) => box));
      partner.anchor = anchorOf(all);
      if (stretches.has(partner.edge)) stretches.set(partner.edge, all);
      points = offsetLeft([...base].reverse(), apart);
      labelSide = leftOf(longestDir([...base].reverse()));
    } else if (!cands) {
      points = parentChild(a, b, ancestors(e.to.id).has(e.from.id), e.from, e.to);
    } else {
      let pool = cands;
      let others = placed;
      let fanMarkers = markers;
      const ref = routeRefs.get(e);
      const want = { x: ref?.x ? routeCoord(ref.x, "x", e) : null, y: ref?.y ? routeCoord(ref.y, "y", e) : null };
      if (want.x != null || want.y != null) {
        // Only paths with a vertical part at x / a horizontal part at y; the lines through
        // them are added to the gap lanes. When no path has one, routing is as usual.
        const l: Lanes = { x: want.x != null ? [...lanes.x, want.x] : lanes.x, y: want.y != null ? [...lanes.y, want.y] : lanes.y };
        const pa = port(e.from.id, a, e.from.offset);
        const pb = port(e.to.id, b, e.to.offset);
        const all = [
          ...candidates(pa, pb, sideOf(e, "from"), sideOf(e, "to"), l),
          ...overlapStraights(a, b, { ...e.from, side: sideOf(e, "from") }, { ...e.to, side: sideOf(e, "to") }, e.op === "<->", l, shapes),
          ...detours(pa, pb, sideOf(e, "from"), sideOf(e, "to"), l, { x: want.x ?? null, y: want.y ?? null }),
        ];
        // A part running on the line; a straight path crossing it needs none (nothing to line up).
        const runs = (pts: Point[], axis: "x" | "y", v: number) => {
          const segs = segments(simplify(pts));
          if (segs.length === 1) {
            const [p, q] = segs[0]!;
            const other = axis === "x" ? "y" : "x";
            if (Math.abs(p[other] - q[other]) < 0.5 && v >= Math.min(p[axis], q[axis]) - 0.5 && v <= Math.max(p[axis], q[axis]) + 0.5) return true;
          }
          return segs.some(([p, q]) => Math.abs(p[axis] - v) < 0.5 && Math.abs(q[axis] - v) < 0.5 && Math.hypot(q.x - p.x, q.y - p.y) > 0.5);
        };
        const ok = all.filter((c) => (want.x == null || runs(c.points, "x", want.x)) && (want.y == null || runs(c.points, "y", want.y)));
        if (ok.length) {
          pool = ok;
          // Edges sharing an end and the same route line run on top of each other there (a fan).
          const mates = new Set(
            [...segsOf].filter(([o]) => {
              const at = ranAt.get(o);
              const shareEnd = [o.from.id, o.to.id].some((id) => id === e.from.id || id === e.to.id);
              return shareEnd && at && ((want.x != null && at.x !== null && Math.abs(at.x - want.x) < 0.5) || (want.y != null && at.y !== null && Math.abs(at.y - want.y) < 0.5));
            }).flatMap(([, segs]) => segs),
          );
          if (mates.size) others = placed.filter((s) => !mates.has(s));
          // Nor do they avoid each other's labels on that line.
          const mateEdges = new Set([...segsOf].filter(([, segs]) => segs.some((x) => mates.has(x))).map(([o]) => o));
          if (mateEdges.size) fanMarkers = markers.filter((m) => !mateEdges.has(markerOf.get(m)!));
        }
      }
      points = pool.length
        ? best(pool, obstacles, others, fanMarkers, headers, dividers).points
        : [port(e.from.id, a, e.from.offset)(sideOf(e, "from") ?? "bottom"), port(e.to.id, b, e.to.offset)(sideOf(e, "to") ?? "top")];
      if (want.x != null || want.y != null) ranAt.set(e, { x: want.x ?? null, y: want.y ?? null });
    }

    points = simplify(points);
    raw.set(e, points);
    pathOf.set(e, points);
    points = clip(e, a, b, points);
    const segs = segments(points);
    placed.push(...segs);
    segsOf.set(e, segs);
    const fixedAt = ranAt.get(e);
    ranAt.set(e, { x: fixedAt?.x ?? runOf(points, "x"), y: fixedAt?.y ?? runOf(points, "y") });
    // Borders crossed by the path: every box except the two endpoints.
    const borders = [...boxes].filter(([id]) => id !== e.from.id && id !== e.to.id && !lane(id)).map(([, box]) => box);
    const all = stretchesOf(points, borders);
    const anchor = anchorOf(all);
    // Self-loop: label on the outer side of the segment it sits on.
    if (outward) {
      labelSide =
        anchor.dir.y === 0 ? { x: 0, y: Math.sign(outward.y) || -1 } : { x: Math.sign(outward.x) || 1, y: 0 };
    }
    if (e.label || e.op === "-o-" || e.op === "-R>") {
      const m = { x: anchor.p.x - 30, y: anchor.p.y - 30, w: 60, h: 60 };
      markers.push(m);
      markerOf.set(m, e);
      stretches.set(e, all);
    }
    out.push(labelSide ? { edge: e, points, anchor, labelSide } : { edge: e, points, anchor });
  }
  // Explicit `align: <id>` (style cascade; theme-independent).
  const aligns = new Map<Edge, { ref: string; gap: string | null }>();
  const ats = new Map<Edge, NonNullable<ReturnType<typeof resolveStyle>["channelAt"]>>();
  // `label: left|right` needs a vertical stretch, `top|bottom` a horizontal one.
  const wantVertical = new Map<Edge, boolean>();
  // Where a label's text sits when its line runs horizontally: its middle's distance below the
  // anchor (above: negative), as the renderers place it (6 px from the line, then half the block).
  const textDy = new Map<Edge, number>();
  for (const e of model.edges) {
    const st = resolveStyle(defaultTheme, model.styles, "edge", e.id, e.classes, e.attrs, styleScopes(model, e.scope));
    if (e.label) {
      const lines = e.label.split("\n").length;
      const side = st.labelSide === "top" ? -1 : st.labelSide === "center" ? 0 : 1;
      textDy.set(e, side * (6 + st.fontSize * 0.6 + ((lines - 1) * st.fontSize * 1.25) / 2));
    }
    if (e.label && (st.labelSide === "left" || st.labelSide === "right")) wantVertical.set(e, true);
    if (e.label && (st.labelSide === "top" || st.labelSide === "bottom")) wantVertical.set(e, false);
    if (st.channelAt) ats.set(e, st.channelAt);
    else if (st.align) aligns.set(e, { ref: st.align, gap: st.alignGap });
    // Petri nets: conditions sit near the start of the arc (just after the place).
    else if (model.type === "fmc-petri" && e.label) ats.set(e, { at: "start", n: 1 });
  }
  // `channel-at` fixes the anchor on the path; such edges are not moved by alignment.
  for (const r of out) {
    const at = ats.get(r.edge);
    if (at) r.anchor = anchorAt(r.points, at);
  }
  // A label side the anchor's segment can't take: move the label to the longest stretch that
  // can (fixed there, like `channel-at`). No such stretch: the side falls back as usual.
  const fixedAnchors = new Set(ats.keys());
  for (const r of out) {
    const vertical = wantVertical.get(r.edge);
    if (vertical === undefined || (r.anchor.dir.x === 0) === vertical) continue;
    const fits = (stretches.get(r.edge) ?? []).filter((st) => (st.dir.x === 0) === vertical);
    const best = fits.reduce<Stretch | null>((m, st) => (!m || st.len > m.len ? st : m), null);
    if (!best) continue;
    r.anchor = { p: { x: best.p.x + (best.dir.x * best.len) / 2, y: best.p.y + (best.dir.y * best.len) / 2 }, dir: best.dir };
    fixedAnchors.add(r.edge);
  }
  // Automatic alignment lines up channels of block diagrams; state diagrams only align explicitly.
  alignAnchors(out, stretches, aligns, boxes, fixedAnchors, !pairUp, textDy);
  // Keep declaration order in the output (drawing order).
  return out.sort((x, y) => model.edges.indexOf(x.edge) - model.edges.indexOf(y.edge));
}

// ------------------------------------------------------------------ candidates

const right = (b: Box) => b.x + b.w;
const bottom = (b: Box) => b.y + b.h;

function normal(side: Side): Point {
  switch (side) {
    case "top":
      return { x: 0, y: -1 };
    case "bottom":
      return { x: 0, y: 1 };
    case "left":
      return { x: -1, y: 0 };
    case "right":
      return { x: 1, y: 0 };
  }
}

/** Center of a node side. */
/** Point on a side: its center, or `offset` percent along it (left→right, top→bottom). */
function sidePoint(box: Box, side: Side, offset: number | null = null): Point {
  const f = (offset ?? 50) / 100;
  switch (side) {
    case "top":
      return { x: box.x + box.w * f, y: box.y };
    case "bottom":
      return { x: box.x + box.w * f, y: bottom(box) };
    case "left":
      return { x: box.x, y: box.y + box.h * f };
    case "right":
      return { x: right(box), y: box.y + box.h * f };
  }
}

/** Cost of a path crossing a box (see `best`). */
const CROSSING = 10000;

/**
 * Paths with four bends: leave the port, turn into a lane near it, cross over in a lane,
 * turn into a lane near the other port, and enter it from the required side. Only the few
 * lanes closest to each port are tried, which keeps the number of paths small.
 */
function detours(
  portA: (s: Side) => Point,
  portB: (s: Side) => Point,
  sa: Side | null,
  sb: Side | null,
  lanes: Lanes,
  /** Lines always tried (`route-x` / `route-y`), however far from the ports. */
  force: { x: number | null; y: number | null } = { x: null, y: null },
): Candidate[] {
  const out: Candidate[] = [];
  const near = (values: number[], from: number, dirSign: number) => {
    const list = values
      .filter((v) => (v - from) * dirSign > 1)
      .sort((u, v) => Math.abs(u - from) - Math.abs(v - from))
      .slice(0, 3);
    const f = values === lanes.x ? force.x : force.y;
    return f !== null && (f - from) * dirSign > 1 && !list.includes(f) ? [...list, f] : list;
  };
  for (const fromSide of sa ? [sa] : SIDES) {
    for (const toSide of sb ? [sb] : SIDES) {
      const p1 = portA(fromSide);
      const p2 = portB(toSide);
      const na = normal(fromSide);
      const nb = normal(toSide);
      const horizontalA = na.x !== 0;
      const horizontalB = nb.x !== 0;
      // First and last lanes: in front of each port, along its normal.
      const firstLanes = horizontalA ? near(lanes.x, p1.x, na.x) : near(lanes.y, p1.y, na.y);
      const lastLanes = horizontalB ? near(lanes.x, p2.x, nb.x) : near(lanes.y, p2.y, nb.y);
      // The crossing lane runs the other way than the first one.
      const middle = horizontalA ? lanes.y : lanes.x;
      for (const l1 of firstLanes) {
        for (const l2 of lastLanes) {
          for (const m of middle) {
            let pts: Point[];
            if (horizontalA && horizontalB) {
              pts = [p1, { x: l1, y: p1.y }, { x: l1, y: m }, { x: l2, y: m }, { x: l2, y: p2.y }, p2];
            } else if (!horizontalA && !horizontalB) {
              pts = [p1, { x: p1.x, y: l1 }, { x: m, y: l1 }, { x: m, y: l2 }, { x: p2.x, y: l2 }, p2];
            } else continue; // mixed sides: the L/Z/U candidates already cover these
            const s = simplify(pts);
            if (s.length < 2 || !leaves(s[0]!, s[1]!, na) || !leaves(s[s.length - 1]!, s[s.length - 2]!, nb)) continue;
            out.push({ points: s, penalty: 0 });
          }
        }
      }
    }
  }
  return out;
}

function candidates(
  portA: (s: Side) => Point,
  portB: (s: Side) => Point,
  sa: Side | null,
  sb: Side | null,
  lanes: Lanes,
): Candidate[] {
  const out: Candidate[] = [];
  for (const fromSide of sa ? [sa] : SIDES) {
    for (const toSide of sb ? [sb] : SIDES) {
      const p1 = portA(fromSide);
      const p2 = portB(toSide);
      const xs = [...lanes.x, (p1.x + p2.x) / 2];
      const ys = [...lanes.y, (p1.y + p2.y) / 2];
      const na = normal(fromSide);
      const nb = normal(toSide);
      // U / detour shapes: leave, cross over in a lane, come back in. Only the ones that can
      // leave and enter along the sides' normals: the first one starts horizontally unless its
      // lane x is the port's (then that zero-length step drops out in simplify), and ends
      // vertically unless its lane y is the target port's; the second one the other way round.
      // Others would fail the check below anyway; skipping them early saves building them
      // (there are lanes × lanes of each), and keeps the order of the rest.
      const same = (u: number, v: number) => Math.abs(u - v) < 0.01;
      const uShapes: Point[][] = [];
      for (const x of xs) {
        if (na.x === 0 && !same(x, p1.x)) continue;
        for (const y of ys) {
          if (nb.y === 0 && !same(y, p2.y)) continue;
          uShapes.push([p1, { x, y: p1.y }, { x, y }, { x: p2.x, y }, p2]);
        }
      }
      for (const x of xs) {
        if (nb.x === 0 && !same(x, p2.x)) continue;
        for (const y of ys) {
          if (na.y === 0 && !same(y, p1.y)) continue;
          uShapes.push([p1, { x: p1.x, y }, { x, y }, { x, y: p2.y }, p2]);
        }
      }
      const raw: Point[][] = [
        [p1, p2],
        [p1, { x: p2.x, y: p1.y }, p2],
        [p1, { x: p1.x, y: p2.y }, p2],
        ...xs.map((x) => [p1, { x, y: p1.y }, { x, y: p2.y }, p2]),
        ...ys.map((y) => [p1, { x: p1.x, y }, { x: p2.x, y }, p2]),
        ...uShapes,
      ];
      for (const r of raw) {
        const pts = simplify(r);
        if (pts.length < 2 || !leaves(pts[0]!, pts[1]!, na) || !leaves(pts[pts.length - 1]!, pts[pts.length - 2]!, nb)) {
          continue;
        }
        out.push({ points: pts, penalty: 0 });
      }
    }
  }
  return out;
}

/** Straight connections between facing sides (see routeEdges). */
function overlapStraights(
  a: Box,
  b: Box,
  ea: Endpoint,
  eb: Endpoint,
  anyOverlap: boolean,
  lanes: { x: number[]; y: number[] },
  shapes: Map<string, Shape>,
): Candidate[] {
  const out: Candidate[] = [];
  const [sa, sb] = [ea.side, eb.side];
  // A port with a position fixes where a straight line can run.
  const fixed = (vertical: boolean): number | null | false => {
    const at = (box: Box, off: number | null) => (off === null ? null : vertical ? box.x + (box.w * off) / 100 : box.y + (box.h * off) / 100);
    const pa = at(a, ea.offset);
    const pb = at(b, eb.offset);
    if (pa !== null && pb !== null) return Math.abs(pa - pb) < 0.5 ? pa : false;
    return pa ?? pb;
  };
  const ok = (from: Side, to: Side) => (!sa || sa === from) && (!sb || sb === to);
  /** Center of the narrower range if it lies inside the overlap, else (optionally) the overlap middle. */
  const pick = (a0: number, a1: number, b0: number, b1: number, lo: number, hi: number) => {
    const c = a1 - a0 <= b1 - b0 ? (a0 + a1) / 2 : (b0 + b1) / 2;
    if (c >= lo && c <= hi) return c;
    return anyOverlap ? (lo + hi) / 2 : null;
  };
  const spans = (id: string, box: Box, vertical: boolean, v: number): [number, number][] => {
    const shape = shapes.get(id);
    return shape ? shapeSpans(shape, box, vertical, v) : [vertical ? [box.y, bottom(box)] : [box.x, right(box)]];
  };
  /** The free stretch between the two along the line at `v`, `p` before `q` (outline to outline); null if none. */
  const between = (p: [number, number][], q: [number, number][]): [number, number] | null => {
    let gap: [number, number] | null = null;
    for (const [, end] of p) for (const [start] of q) if (end <= start && (!gap || start - end < gap[1] - gap[0])) gap = [end, start];
    return gap;
  };
  /** Shaped nodes: also straight out of the center of the outline on a side. */
  const centers = (sides: Side[], axis: "x" | "y", lo: number, hi: number) =>
    ([[ea.id, a], [eb.id, b]] as const).flatMap(([id, box]) => {
      const shape = shapes.get(id);
      return shape ? sides.flatMap((s) => shapePort(shape, box, s)?.[axis] ?? []).filter((v) => v > lo && v < hi).map((v) => ({ v, penalty: 0 })) : [];
    });
  const x0 = Math.max(a.x, b.x);
  const x1 = Math.min(right(a), right(b));
  const x = x1 - x0 > 1 ? pick(a.x, right(a), b.x, right(b), x0, x1) : null;
  // Off-center fallbacks: lanes inside the overlap, for when the center is blocked (e.g. by `...`).
  const inside = (v: number, lo: number, hi: number) => v > lo + 4 && v < hi - 4;
  const fx = fixed(true);
  const xs =
    fx === false ? [] :
    fx !== null ? (fx >= x0 && fx <= x1 ? [{ v: fx, penalty: 0 }] : []) :
    [...(x !== null ? [{ v: x, penalty: 0 }] : []), ...centers(["top", "bottom"], "x", x0, x1), ...lanes.x.filter((v) => inside(v, x0, x1)).map((v) => ({ v, penalty: 60 }))];
  for (const { v, penalty } of xs) {
    const [ra, rb] = [spans(ea.id, a, true, v), spans(eb.id, b, true, v)];
    const down = between(ra, rb);
    const up = between(rb, ra);
    if (down && ok("bottom", "top")) out.push({ points: [{ x: v, y: down[0] }, { x: v, y: down[1] }], penalty });
    if (up && ok("top", "bottom")) out.push({ points: [{ x: v, y: up[1] }, { x: v, y: up[0] }], penalty });
  }
  const y0 = Math.max(a.y, b.y);
  const y1 = Math.min(bottom(a), bottom(b));
  const y = y1 - y0 > 1 ? pick(a.y, bottom(a), b.y, bottom(b), y0, y1) : null;
  const fy = fixed(false);
  const ys =
    fy === false ? [] :
    fy !== null ? (fy >= y0 && fy <= y1 ? [{ v: fy, penalty: 0 }] : []) :
    [...(y !== null ? [{ v: y, penalty: 0 }] : []), ...centers(["left", "right"], "y", y0, y1), ...lanes.y.filter((v) => inside(v, y0, y1)).map((v) => ({ v, penalty: 60 }))];
  for (const { v, penalty } of ys) {
    const [ra, rb] = [spans(ea.id, a, false, v), spans(eb.id, b, false, v)];
    const ahead = between(ra, rb);
    const back = between(rb, ra);
    if (ahead && ok("right", "left")) out.push({ points: [{ x: ahead[0], y: v }, { x: ahead[1], y: v }], penalty });
    if (back && ok("left", "right")) out.push({ points: [{ x: back[1], y: v }, { x: back[0], y: v }], penalty });
  }
  return out;
}

/** True when the segment from `p` towards `q` heads out along normal `nrm`. */
function leaves(p: Point, q: Point, nrm: Point): boolean {
  const dx = q.x - p.x;
  const dy = q.y - p.y;
  const len = Math.hypot(dx, dy);
  return len > 0.5 && Math.abs(dx / len - nrm.x) < 0.01 && Math.abs(dy / len - nrm.y) < 0.01;
}

function best(
  cands: { points: Point[]; penalty: number }[],
  obstacles: Box[],
  placed: Seg[],
  markers: Box[],
  headers: Box[],
  dividers: Seg[] = [],
): { points: Point[]; cost: number } {
  let winner = cands[0]!.points;
  let min = Infinity;
  // Penalties are never negative: length and bends alone are a lower bound of the cost. A
  // candidate whose bound already exceeds the best cost so far can't win and is skipped, and
  // scoring stops as soon as the cost so far plus the length still to come exceeds it. The
  // margin keeps near-ties (rounding) fully scored, so the winner is the same as without pruning.
  const SLACK = 1e-6;
  for (const { points: c, penalty } of cands) {
    const segs = segments(c);
    const lens = segs.map((s) => Math.hypot(s[1].x - s[0].x, s[1].y - s[0].y));
    const bends = (segs.length - 1) * 40;
    let rest = lens.reduce((sum, l) => sum + l, 0);
    if (penalty + rest + bends > min + SLACK) continue;
    let cost = penalty;
    let pruned = false;
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i]!;
      cost += lens[i]!;
      rest -= lens[i]!;
      for (const o of obstacles) if (crossesInterior(s, o)) cost += CROSSING;
      for (const p of placed) {
        if (overlaps(s, p)) cost += 2_000;
        else if (crosses(s, p)) cost += 300;
      }
      for (const m of markers) if (crossesInterior(s, m)) cost += 1_500;
      for (const d of dividers) if (overlaps(s, d)) cost += 2_000;
      // Running through a compound node's label is ugly, but cheaper than a long detour.
      for (const h of headers) if (crossesInterior(s, h)) cost += 300;
      if (cost + rest + bends > min + SLACK) {
        pruned = true;
        break;
      }
    }
    if (pruned) continue;
    cost += bends;
    if (cost < min) {
      min = cost;
      winner = c;
    }
  }
  return { points: winner, cost: min };
}

// ------------------------------------------------------------------ fixed shapes

/** Edge between a node and its own (nested) descendant: child side center to the parent's border. */
function parentChild(a: Box, b: Box, aIsParent: boolean, ea: Endpoint, eb: Endpoint): Point[] {
  const [parent, child] = aIsParent ? [a, b] : [b, a];
  const ec = aIsParent ? eb : ea;
  const side = ec.side ?? "top";
  const p = sidePoint(child, side, ec.offset);
  const q =
    side === "top" ? { x: p.x, y: parent.y } :
    side === "bottom" ? { x: p.x, y: bottom(parent) } :
    side === "left" ? { x: parent.x, y: p.y } : { x: right(parent), y: p.y };
  return aIsParent ? [q, p] : [p, q];
}

/** Distance between the two lines of a pair of opposite edges. */
const PAIR_GAP = 10;
/** How far a self-loop reaches out of its node. */
const LOOP_REACH = 18;

const CW: Side[] = ["top", "right", "bottom", "left"];
const cw = (s: Side) => CW[(CW.indexOf(s) + 1) % 4]!;
const ccw = (s: Side) => CW[(CW.indexOf(s) + 3) % 4]!;

/**
 * Edge from a node to itself (reaching out `LOOP_REACH`, less inside a tight parent): out of one side, around the corner, into the next side
 * (default: out right, in top). Same side: a bracket in front of it; opposite sides: around
 * the top (or left). `outward` points away from the node, for the label.
 */
function selfLoop(box: Box, ea: Endpoint, eb: Endpoint, container?: Box): { points: Point[]; outward: Point } {
  const sa: Side = ea.side ?? (eb.side ? cw(eb.side) : "right");
  const sb: Side = eb.side ?? ccw(sa);
  // Inside a parent node the loop stays clear of the parent's border.
  const room = (side: Side) =>
    !container ? Infinity :
    side === "top" ? box.y - container.y :
    side === "bottom" ? bottom(container) - bottom(box) :
    side === "left" ? box.x - container.x :
    right(container) - right(box);
  const L = Math.max(8, Math.min(LOOP_REACH, ...[sa, sb].map((side) => room(side) - 6)));
  const out = (p: Point, s: Side, k = L) => ({ x: p.x + normal(s).x * k, y: p.y + normal(s).y * k });
  // Ends close to the corner the loop goes around (30% in from it), unless a port says otherwise.
  const near = (s: Side, other: Side, offset: number | null) => {
    if (offset !== null) return sidePoint(box, s, offset);
    const towardsEnd = other === "right" || other === "bottom";
    return sidePoint(box, s, towardsEnd ? 70 : 30);
  };
  if (sa === sb) {
    const pa = sidePoint(box, sa, ea.offset ?? 30);
    const pb = sidePoint(box, sb, eb.offset ?? 70);
    return { points: [pa, out(pa, sa), out(pb, sb), pb], outward: normal(sa) };
  }
  if (sa === cw(cw(sb))) {
    // Opposite sides: around a third side.
    const via: Side = sa === "left" || sa === "right" ? "top" : "left";
    const pa = near(sa, via, ea.offset);
    const pb = near(sb, via, eb.offset);
    const a1 = out(pa, sa);
    const b1 = out(pb, sb);
    const edge = via === "top" ? box.y - L : box.x - L;
    const turnA = via === "top" ? { x: a1.x, y: edge } : { x: edge, y: a1.y };
    const turnB = via === "top" ? { x: b1.x, y: edge } : { x: edge, y: b1.y };
    return { points: [pa, a1, turnA, turnB, b1, pb], outward: normal(via) };
  }
  const pa = near(sa, sb, ea.offset);
  const pb = near(sb, sa, eb.offset);
  const a1 = out(pa, sa);
  const b1 = out(pb, sb);
  const corner = normal(sa).x !== 0 ? { x: a1.x, y: b1.y } : { x: b1.x, y: a1.y };
  const na = normal(sa);
  const nb = normal(sb);
  return { points: [pa, a1, corner, b1, pb], outward: { x: na.x + nb.x, y: na.y + nb.y } };
}

/** Shift an orthogonal polyline to the left of its direction of travel (mitred corners). */
function offsetLeft(pts: Point[], d: number): Point[] {
  const normals = pts.slice(1).map((b, i) => {
    const a = pts[i]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    // Left of travel with y pointing down: (dy, -dx).
    return { x: (b.y - a.y) / len, y: -(b.x - a.x) / len };
  });
  return pts.map((p, i) => {
    const n1 = normals[i - 1];
    const n2 = normals[i];
    const o = n1 && n2 ? { x: n1.x + n2.x, y: n1.y + n2.y } : (n1 ?? n2)!;
    return { x: p.x + o.x * d, y: p.y + o.y * d };
  });
}

/** Direction of the longest segment. */
function longestDir(pts: Point[]): Point {
  let best = { x: 1, y: 0 };
  let max = -1;
  for (const [p, q] of segments(pts)) {
    const len = Math.hypot(q.x - p.x, q.y - p.y);
    if (len > max) [max, best] = [len, { x: (q.x - p.x) / (len || 1), y: (q.y - p.y) / (len || 1) }];
  }
  return best;
}

const leftOf = (d: Point): Point => ({ x: d.y, y: -d.x });

// ------------------------------------------------------------------ geometry

/** Move the start/end point inward along its segment until it touches the rounded-rectangle outline. */
function clipToRounded(points: Point[], box: Box, r: number, at: "start" | "end"): Point[] {
  if (points.length < 2) return points;
  const pts = points.map((p) => ({ ...p }));
  const [i, j] = at === "end" ? [pts.length - 1, pts.length - 2] : [0, 1];
  const tip = pts[i]!;
  const from = pts[j]!;
  const len = Math.hypot(tip.x - from.x, tip.y - from.y) || 1;
  const d = { x: (tip.x - from.x) / len, y: (tip.y - from.y) / len };
  // Inside a rounded rectangle = within `r` of its inner (corner-center) rectangle.
  const inside = (p: Point) => {
    const cx = Math.max(box.x + r, Math.min(right(box) - r, p.x));
    const cy = Math.max(box.y + r, Math.min(bottom(box) - r, p.y));
    return Math.hypot(p.x - cx, p.y - cy) <= r + 0.01;
  };
  if (inside(tip)) return pts;
  let lo = 0;
  let hi = r;
  for (let k = 0; k < 20; k++) {
    const m = (lo + hi) / 2;
    if (inside({ x: tip.x + d.x * m, y: tip.y + d.y * m })) hi = m;
    else lo = m;
  }
  pts[i] = { x: tip.x + d.x * hi, y: tip.y + d.y * hi };
  return pts;
}

function segments(points: Point[]): Seg[] {
  return points.slice(1).map((p, i) => [points[i]!, p] as Seg);
}

/** Drop zero-length and collinear intermediate points. */
function simplify(points: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.x - p.x) < 0.01 && Math.abs(last.y - p.y) < 0.01) continue;
    const prev = out[out.length - 2];
    if (prev && last && ((prev.x === last.x && last.x === p.x) || (prev.y === last.y && last.y === p.y))) out.pop();
    out.push(p);
  }
  return out;
}

function crossesInterior([p, q]: Seg, b: Box): boolean {
  const e = 1;
  const x0 = Math.min(p.x, q.x);
  const x1 = Math.max(p.x, q.x);
  const y0 = Math.min(p.y, q.y);
  const y1 = Math.max(p.y, q.y);
  return x1 > b.x + e && x0 < right(b) - e && y1 > b.y + e && y0 < bottom(b) - e;
}

function overlaps([p, q]: Seg, [r, s]: Seg): boolean {
  const horiz = (a: Point, b: Point) => Math.abs(a.y - b.y) < 0.5;
  if (horiz(p, q) && horiz(r, s) && Math.abs(p.y - r.y) < 3) {
    return Math.min(Math.max(p.x, q.x), Math.max(r.x, s.x)) - Math.max(Math.min(p.x, q.x), Math.min(r.x, s.x)) > 2;
  }
  if (!horiz(p, q) && !horiz(r, s) && Math.abs(p.x - r.x) < 3) {
    return Math.min(Math.max(p.y, q.y), Math.max(r.y, s.y)) - Math.max(Math.min(p.y, q.y), Math.min(r.y, s.y)) > 2;
  }
  return false;
}

/** Perpendicular segments intersecting strictly inside both. */
function crosses([p, q]: Seg, [r, s]: Seg): boolean {
  const h1 = Math.abs(p.y - q.y) < 0.5;
  const h2 = Math.abs(r.y - s.y) < 0.5;
  if (h1 === h2) return false;
  const [h, v] = h1 ? [[p, q], [r, s]] : [[r, s], [p, q]];
  const y = h[0]!.y;
  const x = v[0]!.x;
  const inside = (val: number, a: number, b: number) => val > Math.min(a, b) + 0.5 && val < Math.max(a, b) - 0.5;
  return inside(x, h[0]!.x, h[1]!.x) && inside(y, v[0]!.y, v[1]!.y);
}

/** Middle of the longest stretch of the path between box-border crossings. */
/** A piece of a path segment between two box borders: where a channel or label can sit. */
interface Stretch {
  /** Start point and direction (unit vector along the segment). */
  p: Point;
  dir: Point;
  len: number;
}

function stretchesOf(points: Point[], borders: Box[]): Stretch[] {
  const out: Stretch[] = [];
  for (const [p, q] of segments(points)) {
    const len = Math.hypot(q.x - p.x, q.y - p.y);
    if (len === 0) continue;
    const dir = { x: (q.x - p.x) / len, y: (q.y - p.y) / len };
    // Distances along this segment where it crosses a border line.
    const cuts = [0, len];
    for (const b of borders) {
      if (dir.x === 0) {
        if (p.x > b.x && p.x < right(b)) for (const y of [b.y, bottom(b)]) cuts.push((y - p.y) / dir.y);
      } else if (p.y > b.y && p.y < bottom(b)) {
        for (const x of [b.x, right(b)]) cuts.push((x - p.x) / dir.x);
      }
    }
    const sorted = cuts.filter((c) => c >= 0 && c <= len).sort((u, v) => u - v);
    for (let i = 0; i + 1 < sorted.length; i++) {
      const l = sorted[i + 1]! - sorted[i]!;
      if (l > 0) out.push({ p: { x: p.x + dir.x * sorted[i]!, y: p.y + dir.y * sorted[i]! }, dir, len: l });
    }
  }
  return out;
}

/** Middle of the longest stretch. */
function anchorOf(stretches: Stretch[]): { p: Point; dir: Point } {
  let best: Stretch | null = null;
  for (const st of stretches) if (!best || st.len > best.len) best = st;
  if (!best) return { p: { x: 0, y: 0 }, dir: { x: 1, y: 0 } };
  return { p: { x: best.p.x + (best.dir.x * best.len) / 2, y: best.p.y + (best.dir.y * best.len) / 2 }, dir: best.dir };
}

/**
 * Anchor for `channel-at`: a bend (n-th, 1-based; the last one if there are fewer), close to
 * the start or end, or the middle of the whole path.
 */
function anchorAt(points: Point[], at: { at: "start" | "middle" | "end" | "bend"; n: number }): { p: Point; dir: Point } {
  const segs = segments(points);
  const dirOf = ([p, q]: [Point, Point]) => {
    const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
    return { x: (q.x - p.x) / len, y: (q.y - p.y) / len };
  };
  const along = (dist: number) => {
    for (const s of segs) {
      const len = Math.hypot(s[1].x - s[0].x, s[1].y - s[0].y);
      if (dist <= len) {
        const d = dirOf(s);
        return { p: { x: s[0].x + d.x * dist, y: s[0].y + d.y * dist }, dir: d };
      }
      dist -= len;
    }
    const last = segs[segs.length - 1]!;
    return { p: { ...last[1] }, dir: dirOf(last) };
  };
  const total = segs.reduce((sum, [p, q]) => sum + Math.hypot(q.x - p.x, q.y - p.y), 0);
  // Away from the node outline, so the circle doesn't sit on it.
  const gap = Math.min(ANCHOR_MARGIN * 2, total / 2);
  switch (at.at) {
    case "start":
      return along(gap);
    case "end":
      return along(total - gap);
    case "middle":
      return along(total / 2);
    case "bend": {
      if (points.length < 3) return along(total / 2);
      const i = Math.min(at.n, points.length - 2);
      // Direction of the segment leading into the bend.
      return { p: { ...points[i]! }, dir: dirOf([points[i - 1]!, points[i]!]) };
    }
  }
}

/**
 * Middle of the gap between two boxes, per axis: halfway between the facing sides where the
 * boxes are apart on that axis (one above the other: y), otherwise halfway between their centers.
 */
function gapCenter(a: Box, b: Box): Point {
  const axis = (a0: number, a1: number, b0: number, b1: number) =>
    a1 <= b0 ? (a1 + b0) / 2 : b1 <= a0 ? (b1 + a0) / 2 : (a0 + a1 + b0 + b1) / 4;
  return { x: axis(a.x, right(a), b.x, right(b)), y: axis(a.y, bottom(a), b.y, bottom(b)) };
}

/** Room a channel circle (plus a little air) needs from the ends of its stretch. */
const ANCHOR_MARGIN = 14;

/**
 * Line up channels and labels of parallel edges: e.g. two vertical edges crossing the same
 * gap get their channels at the same height. Edges with the fewest usable stretches keep
 * their anchor; the others move onto an already placed anchor's coordinate when one of
 * their stretches can hold it.
 */
function alignAnchors(
  routes: RoutedEdge[],
  stretches: Map<Edge, Stretch[]>,
  aligns: Map<Edge, { ref: string; gap: string | null }>,
  boxes: Map<string, Box>,
  pinned: Set<Edge>,
  auto = true,
  textDy = new Map<Edge, number>(),
) {
  const usable = (st: Stretch) => st.len >= ANCHOR_MARGIN * 2;
  const byId = new Map(routes.filter((r) => r.edge.id !== null).map((r) => [r.edge.id!, r]));
  // Edges aligned explicitly, or referenced by such an edge, don't take part in automatic alignment.
  const explicit = new Set<RoutedEdge>();
  for (const [e, { ref, gap }] of aligns) {
    const r = routes.find((x) => x.edge === e);
    if (r) explicit.add(r);
    const target = gap === null ? byId.get(ref) : undefined;
    if (target) explicit.add(target);
  }
  const order = routes
    .filter((r) => auto && stretches.has(r.edge) && !explicit.has(r) && !pinned.has(r.edge))
    .map((r) => ({ r, list: stretches.get(r.edge)!.filter(usable) }))
    .sort((a, b) => a.list.length - b.list.length || Math.max(0, ...a.list.map((s) => s.len)) - Math.max(0, ...b.list.map((s) => s.len)));
  /** Range of a stretch along its axis. */
  const range = (st: Stretch): [number, number] => {
    const a = st.dir.x === 0 ? st.p.y : st.p.x;
    const b = a + (st.dir.x === 0 ? st.dir.y : st.dir.x) * st.len;
    return [Math.min(a, b), Math.max(a, b)];
  };
  const fixed: { p: Point; vertical: boolean; range: [number, number] }[] = [];
  for (const { r, list } of order) {
    let moved = false;
    for (const f of fixed) {
      for (const st of list) {
        const vertical = st.dir.x === 0;
        if (vertical !== f.vertical) continue;
        // Only within the same band (e.g. the same gap between two rows of nodes).
        const [lo, hi] = range(st);
        if (Math.min(hi, f.range[1]) - Math.max(lo, f.range[0]) < ANCHOR_MARGIN * 2) continue;
        // Distance along the stretch to the fixed anchor's coordinate.
        const t = vertical ? (f.p.y - st.p.y) / st.dir.y : (f.p.x - st.p.x) / st.dir.x;
        if (t < ANCHOR_MARGIN || t > st.len - ANCHOR_MARGIN) continue;
        r.anchor = { p: { x: st.p.x + st.dir.x * t, y: st.p.y + st.dir.y * t }, dir: st.dir };
        moved = true;
        break;
      }
      if (moved) break;
    }
    const vertical = r.anchor.dir.x === 0;
    const at = vertical ? r.anchor.p.y : r.anchor.p.x;
    const own = stretches.get(r.edge)!.find((st) => {
      const [lo, hi] = range(st);
      return (st.dir.x === 0) === vertical && at >= lo - 0.5 && at <= hi + 0.5 && (vertical ? st.p.x === r.anchor.p.x : st.p.y === r.anchor.p.y);
    });
    fixed.push({ p: r.anchor.p, vertical, range: own ? range(own) : [at, at] });
  }

  // Explicit alignment, references first; cycles (reported by the model) are cut.
  const done = new Set<RoutedEdge>();
  const resolve = (r: RoutedEdge, path: Set<RoutedEdge>) => {
    if (done.has(r) || path.has(r)) return;
    path.add(r);
    const al = aligns.get(r.edge);
    const ref = al?.ref;
    let target: Point | null = null;
    if (al && al.gap !== null) {
      const [a, b] = [boxes.get(al.ref), boxes.get(al.gap)];
      if (a && b) target = gapCenter(a, b);
    } else if (ref !== undefined) {
      const other = byId.get(ref);
      if (other) {
        resolve(other, path);
        target = other.anchor.p;
        // Beside a vertical line, level with the other label's text above / below its line.
        const dy = textDy.get(other.edge);
        const plain = (x: Edge) => x.op !== "-o-" && x.op !== "-R>";
        if (other.anchor.dir.y === 0 && dy !== undefined && r.edge.label && plain(r.edge) && plain(other.edge)) target = { x: target.x, y: target.y + dy };
      } else {
        const box = boxes.get(ref);
        const port = box ? null : /^(.+)\.(top|bottom|left|right)(?:_(\d+(?:\.\d+)?))?$/.exec(ref);
        const of = port ? boxes.get(port[1]!) : undefined;
        if (box) target = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
        else if (port && of) {
          // A port: the point `pct` percent along that side (left to right, top to bottom).
          const f = Math.min(100, Math.max(0, port[3] === undefined ? 50 : Number(port[3]))) / 100;
          const side = port[2]!;
          target =
            side === "top" || side === "bottom"
              ? { x: of.x + of.w * f, y: side === "top" ? of.y : of.y + of.h }
              : { x: side === "left" ? of.x : of.x + of.w, y: of.y + of.h * f };
        }
      }
    }
    if (target) moveTo(r, target);
    done.add(r);
  };
  /** Put the anchor where it lines up with `target`: same y on a vertical stretch, same x on a horizontal one. */
  const moveTo = (r: RoutedEdge, target: Point) => {
    const list = [...(stretches.get(r.edge) ?? [])].sort((a, b) => b.len - a.len);
    const fits = (st: Stretch, margin: number) => {
      const t = st.dir.x === 0 ? (target.y - st.p.y) / st.dir.y : (target.x - st.p.x) / st.dir.x;
      return t >= margin && t <= st.len - margin ? t : null;
    };
    for (const margin of [ANCHOR_MARGIN, 0]) {
      for (const st of list) {
        const t = fits(st, margin);
        if (t === null) continue;
        r.anchor = { p: { x: st.p.x + st.dir.x * t, y: st.p.y + st.dir.y * t }, dir: st.dir };
        return;
      }
    }
  };
  for (const r of routes) if (aligns.has(r.edge)) resolve(r, new Set());
}
