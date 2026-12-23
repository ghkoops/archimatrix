import { describe, expect, it } from "vitest";
import { compile } from "../src/index.js";

const boxes = (src: string) => {
  const { layout, diagnostics } = compile(`diagram fmc-block\n${src}`);
  expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  return Object.fromEntries(layout!.boxes);
};

describe("matrix layout", () => {
  const sizing = "sizing { cell 100x50 gap 20 10 padding 0 }\n";

  it("places cells on the grid", () => {
    const b = boxes(`${sizing}layout {\n  a . b\n  . c .\n}\nagent a\nagent b\nagent c\n`);
    expect(b.a).toEqual({ x: 0, y: 0, w: 100, h: 50 });
    expect(b.b).toEqual({ x: 240, y: 0, w: 100, h: 50 });
    expect(b.c).toEqual({ x: 120, y: 60, w: 100, h: 50 });
  });

  it("draws `...` cells as dots in a narrow track", () => {
    const { layout } = compile(
      `diagram fmc-block\n${sizing}layout {\n  a ... b\n  c c c\n  ... . .\n  d . .\n}\nagent a\nagent b\nagent c\nagent d\n`,
    );
    const b = Object.fromEntries(layout!.boxes);
    // The `...` column is narrow even though c spans it.
    expect(b.b!.x).toBe(100 + 20 + 20 + 20);
    expect(layout!.ellipses).toEqual([
      { x: 130, y: 25, dir: "horizontal" },
      { x: 50, y: 60 + 60 + 10, dir: "vertical" },
    ]);
  });

  it("runs `...` diagonally between diagonal neighbours", () => {
    const { layout } = compile(
      `diagram fmc-block\nlayout {\n  a  .    .  .    d\n  .  ...  .  ...  .\n  .  .    b  .    .\n}\nagent a\nagent b\nagent d\n`,
    );
    expect(layout!.ellipses.map((e) => e.dir)).toEqual(["down", "up"]);
  });

  it("spans repeated ids", () => {
    const b = boxes(`${sizing}layout {\n  a a\n  a a\n  b .\n}\nagent a\nagent b\n`);
    expect(b.a).toEqual({ x: 0, y: 0, w: 220, h: 110 });
  });

  it("honours explicit column and row sizes", () => {
    const b = boxes(`sizing { columns 40 200 rows 60 gap 0 padding 0 }\nlayout {\n  a b\n}\nagent a "A"\nagent b\n`);
    expect(b.a!.w).toBeGreaterThanOrEqual(40);
    expect(b.b).toMatchObject({ w: 200, h: 60 });
  });

  it("grows cells to fit long labels", () => {
    const b = boxes(`${sizing}layout {\n  a\n}\nagent a "Supercalifragilisticexpialidocious"\n`);
    expect(b.a!.w).toBeGreaterThan(100);
  });

  it("builds an outline for non-rectangular spans", () => {
    const { layout } = compile(`diagram fmc-block\n${sizing}layout {\n  a a\n  a .\n}\nagent a\n`);
    const shape = layout!.shapes.get("a")!;
    // L shape: 6 corners; gaps between the cells are part of the shape.
    expect(shape.loops).toHaveLength(1);
    expect(shape.loops[0]).toHaveLength(6);
    expect(shape.loops[0]).toEqual(
      expect.arrayContaining([
        { x: 0, y: 0 },
        { x: 220, y: 0 },
        { x: 220, y: 50 },
        { x: 100, y: 50 },
        { x: 100, y: 110 },
        { x: 0, y: 110 },
      ]),
    );
    expect(layout!.boxes.get("a")).toEqual({ x: 0, y: 0, w: 220, h: 110 });
  });

  it("accepts directions as label alignment (bottom left = bottom start)", async () => {
    const { applyAttrs, defaultTheme } = await import("../src/render/theme.js");
    const at = (v: string) => {
      const diagnostics: unknown[] = [];
      const st = applyAttrs(defaultTheme.styles.agent, [{ kind: "attr", key: "label", values: v.split(" "), loc: null as any }], diagnostics as any);
      return { side: st.labelSide, align: st.labelAlign, warnings: diagnostics.length };
    };
    expect(at("bottom left")).toEqual({ side: "bottom", align: "start", warnings: 0 });
    expect(at("top right")).toEqual({ side: "top", align: "end", warnings: 0 });
    expect(at("left bottom")).toEqual({ side: "left", align: "end", warnings: 0 });
    expect(at("left right").warnings).toBe(1);
  });

  it("aligns node sides with other nodes", () => {
    const src = (attrs: string) =>
      `diagram fmc-block\nlayout {\n  g  t\n}\nstorage g {\n  layout {\n    a\n  }\n  storage a\n}\nstorage t { ${attrs} }\n`;
    const { layout, diagnostics } = compile(src("align: a top bottom"));
    expect(diagnostics).toEqual([]);
    const a = layout!.boxes.get("a")!;
    const t = layout!.boxes.get("t")!;
    expect(t.y).toBeCloseTo(a.y);
    expect(t.y + t.h).toBeCloseTo(a.y + a.h);
    // Different sides can follow different nodes.
    const two = compile(
      `diagram fmc-block\nlayout {\n  g  t\n}\nstorage g {\n  layout {\n    a\n    b\n  }\n  storage a\n  storage b\n}\nstorage t { align-top: a; align-bottom: b }\n`,
    );
    expect(two.diagnostics).toEqual([]);
    const [ta, tb, tt] = ["a", "b", "t"].map((id) => two.layout!.boxes.get(id)!);
    expect(tt!.y).toBeCloseTo(ta!.y);
    expect(tt!.y + tt!.h).toBeCloseTo(tb!.y + tb!.h);
    const msgs = (attrs: string) => compile(src(attrs)).diagnostics.map((d) => d.message);
    expect(msgs("align: a")).toEqual([expect.stringMatching(/needs the sides/)]);
    expect(msgs("align: nope top")).toEqual([expect.stringMatching(/Unknown node "nope"/)]);
    expect(msgs("align: g left")).toEqual([expect.stringMatching(/can only shrink within its own cell/)]);
  });

  it("aligns compound nodes and lays their children out again", () => {
    const { layout, diagnostics } = compile(
      `diagram fmc-block\nlayout {\n  g  t\n}\n` +
        `storage g {\n  layout {\n    a\n    x\n    b\n    y\n  }\n  storage a\n  storage x\n  storage b\n  storage y\n}\n` +
        `storage t { align-top: b\n  layout {\n    c\n  }\n  storage c\n}\n`,
    );
    expect(diagnostics).toEqual([]);
    const [b, t, c] = ["b", "t", "c"].map((id) => layout!.boxes.get(id)!);
    expect(t!.y).toBeCloseTo(b!.y);
    // c moved down with t and stays inside it.
    expect(c!.y).toBeGreaterThan(t!.y);
    expect(c!.y + c!.h).toBeLessThanOrEqual(t!.y + t!.h);
    // No stale label header of t at its old position.
    expect(layout!.headers.filter((h) => h.y < t!.y && h.x >= t!.x)).toEqual([]);

    const own = compile(`diagram fmc-block\nstorage t { align-top: c\n  layout {\n    c\n  }\n  storage c\n}\n`);
    expect(own.diagnostics.map((d) => d.message)).toEqual([expect.stringMatching(/cannot align with its own child "c"/)]);
  });

  it("places tables with table-align", () => {
    const tableIn = (attrs: string) => {
      const { layout } = compile(
        `diagram fmc-block\nsizing { cell 300x200 padding 0 }\nstorage s "S" { ${attrs}\n  table {\n    | a | b |\n  }\n}\n`,
      );
      return { t: layout!.tables.get("s")!.box, s: layout!.boxes.get("s")! };
    };
    const center = (b: { x: number; w: number }) => b.x + b.w / 2;
    const d = tableIn("");
    expect(center(d.t)).toBeCloseTo(center(d.s)); // default: centered horizontally, under the label
    const br = tableIn("table-align: bottom right");
    expect(br.t.x + br.t.w).toBeCloseTo(br.s.x + br.s.w - 14);
    expect(br.t.y + br.t.h).toBeCloseTo(br.s.y + br.s.h - 14);
    const l = tableIn("table-align: left");
    expect(l.t.x).toBeCloseTo(l.s.x + 14);
    expect(l.t.y).toBeGreaterThan(d.t.y); // vertically centered, lower than the default
  });

  it("reserves label space on the label side (and opposite for storages)", () => {
    const src = (kind: string, label: string) =>
      `diagram fmc-block\nlayout {\n  p\n}\n${kind} p "P" { ${label}\n  agent x\n}\n`;
    const inner = (kind: string, label: string) => {
      const { layout } = compile(src(kind, label));
      const p = layout!.boxes.get("p")!;
      const x = layout!.boxes.get("x")!;
      return { top: x.y - p.y, bottom: p.y + p.h - (x.y + x.h), left: x.x - p.x, right: p.x + p.w - (x.x + x.w) };
    };
    const top = inner("agent", "");
    expect(top.top).toBeGreaterThan(top.bottom);
    const left = inner("agent", "label: left");
    expect(left.left).toBeGreaterThan(left.right);
    const right = inner("agent", "label: right");
    expect(right.right).toBeGreaterThan(right.left);
    const store = inner("storage", "");
    expect(store.top).toBeCloseTo(store.bottom); // children centered between the rounded ends
  });

  it("limits a compound storage's radius so children stay inside the rounded outline", () => {
    const { layout } = compile(
      `diagram fmc-block\nlayout {\n  s\n}\nstorage s "S" {\n  layout {\n    a b\n    c d\n  }\n  storage a\n  storage b\n  storage c\n  storage d\n}\n`,
    );
    const s = layout!.boxes.get("s")!;
    const r = layout!.radii.get("s")!;
    expect(r).toBeLessThan(Math.min(s.w, s.h) / 2);
    // Every child corner lies inside the rounded rectangle.
    for (const id of ["a", "b", "c", "d"]) {
      const c = layout!.boxes.get(id)!;
      for (const [px, py] of [[c.x, c.y], [c.x + c.w, c.y], [c.x, c.y + c.h], [c.x + c.w, c.y + c.h]] as const) {
        const cx = Math.max(s.x + r, Math.min(s.x + s.w - r, px));
        const cy = Math.max(s.y + r, Math.min(s.y + s.h - r, py));
        expect(Math.hypot(px - cx, py - cy)).toBeLessThanOrEqual(r);
      }
    }
  });

  it("connects a node straight to a wide spanning node below it", async () => {
    const { routeEdges } = await import("../src/index.js");
    const { model, layout } = compile(
      `diagram fmc-block\nlayout {\n  . . b\n  w w w\n}\nagent b\nagent w\nw -R> b\n`,
    );
    const [edge] = routeEdges(model!, layout!.boxes, layout!.lanes, layout!.headers, layout!.shapes, layout!.radii);
    const b = layout!.boxes.get("b")!;
    expect(edge!.points).toHaveLength(2);
    expect(edge!.points[0]!.x).toBeCloseTo(b.x + b.w / 2); // at b's center, straight down
    expect(edge!.points[1]!.x).toBeCloseTo(b.x + b.w / 2);
  });

  it("attaches edges to the outline of an L-shaped node, not to its bounding box", async () => {
    const { routeEdges } = await import("../src/index.js");
    const route = (edge: string) => {
      const { model, layout } = compile(
        `diagram fmc-block\n${sizing}layout {\n  l l r\n  l s r\n  l s r\n}\nagent l\nagent s\nagent r\n${edge}\n`,
      );
      return routeEdges(model!, layout!.boxes, layout!.lanes, layout!.headers, layout!.shapes, layout!.radii)[0]!.points;
    };
    // l covers x 0-100 (all rows) and x 0-220 (first row, y 0-50); s sits in the notch at 120,60.
    const across = [{ x: 100, y: 127.5 }, { x: 120, y: 127.5 }];
    expect(route("l.right_75 -> s")).toEqual(across);
    expect(route("l.right_75 -> s { route-x: s left }")).toEqual(across);
    expect(route("s -> l.right_75")).toEqual([...across].reverse());
    // Without a port: straight down from the arm above s.
    expect(route("l -> s")).toEqual([{ x: 170, y: 50 }, { x: 170, y: 60 }]);
    // Past s: out of the arm that reaches the right side.
    expect(route("l -> r")).toEqual([{ x: 220, y: 25 }, { x: 240, y: 25 }]);
  });

  it("aligns channels of parallel edges crossing the same gap", async () => {
    const { routeEdges } = await import("../src/index.js");
    const { model, layout } = compile(
      `diagram fmc-block\nlayout {\n  top top\n  g   g\n}\nagent top\nagent g {\n  layout {\n    x  y\n  }\n  agent x\n  agent y\n}\ntop -o- g\ntop -o- y\n`,
    );
    const routes = routeEdges(model!, layout!.boxes, layout!.lanes, layout!.headers, layout!.shapes, layout!.radii);
    const [toG, toY] = routes;
    // top -o- y could sit inside g (longest stretch) but lines up with top -o- g in the gap.
    expect(toY!.anchor.p.y).toBeCloseTo(toG!.anchor.p.y);
    expect(toG!.anchor.p.y).toBeLessThan(layout!.boxes.get("g")!.y);
  });

  it("aligns channels explicitly to a node or a named edge", async () => {
    const { routeEdges } = await import("../src/index.js");
    const { model, layout } = compile(
      `diagram fmc-block\nlayout {\n  a . b e\n  . . . e\n  c . d .\n}\nagent a\nagent b\nagent c\nagent d\nagent e\n` +
        `a -o- c #left { align: e }\nb -o- d { align: left }\n`,
    );
    const [left, right] = routeEdges(model!, layout!.boxes, layout!.lanes, layout!.headers, layout!.shapes, layout!.radii);
    const e = layout!.boxes.get("e")!;
    // e spans two rows, so its center is above the middle of the a–c line.
    expect(left!.anchor.p.y).toBeCloseTo(e.y + e.h / 2);
    expect(right!.anchor.p.y).toBeCloseTo(left!.anchor.p.y);
  });

  it("moves small fixed-size nodes on align instead of shrinking them", () => {
    const src = (attr: string) =>
      `diagram fmc-block\nlayout {\n  a  ch\n  .  ch\n  b  ch\n}\nagent a\nagent b\nchannel ch { ${attr} }\na -- ch\nb -- ch\n`;
    const bottom = compile(src("align-bottom: a"));
    expect(bottom.diagnostics).toEqual([]);
    const [a, ch] = [bottom.layout!.boxes.get("a")!, bottom.layout!.boxes.get("ch")!];
    expect(ch.w).toBe(16);
    expect(ch.y + ch.h).toBeCloseTo(a.y + a.h);
    const middle = compile(src("align: a middle")).layout!.boxes.get("ch")!;
    expect(middle.y + middle.h / 2).toBeCloseTo(a.y + a.h / 2);
  });

  it("aligns nodes with a port (align: a.right_75 middle)", () => {
    const { layout, diagnostics } = compile(
      `diagram fmc-block\nlayout {\n  a  ch\n  .  ch\n  b  ch\n}\nagent a\nagent b\nchannel ch { align: a.right_75 middle }\na.right_75 -- ch\nb -- ch\n`,
    );
    expect(diagnostics).toEqual([]);
    const [a, ch] = [layout!.boxes.get("a")!, layout!.boxes.get("ch")!];
    expect(ch.y + ch.h / 2).toBeCloseTo(a.y + a.h * 0.75);
    expect(compile(`diagram fmc-block\nagent a\nagent b { align: a.right_75 top }\n`).diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  });

  it("aligns channels with the gap between two nodes (align: a b)", async () => {
    const { routeEdges } = await import("../src/index.js");
    // Staggered sources inside g: their lines only share the gap between g and h.
    const { model, layout, diagnostics } = compile(
      `diagram fmc-block\nlayout {\n  g g\n  h h\n}\nagent g {\n  layout {\n    x .\n    . y\n  }\n  agent x\n  agent y\n}\n` +
        `storage h {\n  layout {\n    p q\n  }\n  storage p\n  storage q\n}\nx <-> p "bind" { align: g h }\ny <-> q "bind" { align: g h }\n`,
    );
    expect(diagnostics).toEqual([]);
    const [xp, yq] = routeEdges(model!, layout!.boxes, layout!.lanes, layout!.headers, layout!.shapes, layout!.radii);
    const [g, h] = [layout!.boxes.get("g")!, layout!.boxes.get("h")!];
    const mid = (g.y + g.h + h.y) / 2;
    expect(xp!.anchor.p.y).toBeCloseTo(mid);
    expect(yq!.anchor.p.y).toBeCloseTo(mid);
  });

  it("scopes both nodes of a gap align in templates", () => {
    const { model, diagnostics } = compile(
      `diagram fmc-block\nlayout {\n  n\n}\ntemplate t() {\n  layout {\n    a\n    b\n  }\n  agent a\n  storage b\n  a -> b "w" { align: a b }\n}\nagent n { use t() }\n`,
    );
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(model!.edges[0]!.attrs.find((x) => x.key === "align")!.values).toEqual(["n.a", "n.b"]);
  });

  it("attaches edges at a position along the side (a.bottom_25)", async () => {
    const { routeEdges } = await import("../src/index.js");
    const { model, layout, diagnostics } = compile(
      `diagram fmc-block\nlayout {\n  a a a\n  x y z\n}\nagent a\nagent x\nagent y\nagent z\na.bottom_25 -o- x\na.bottom_75 -o- z\nx.right_25 -o- y.left_75\n`,
    );
    expect(diagnostics).toEqual([]);
    const [ax, az, xy] = routeEdges(model!, layout!.boxes, layout!.lanes, layout!.headers, layout!.shapes, layout!.radii);
    const a = layout!.boxes.get("a")!;
    const [x, y] = [layout!.boxes.get("x")!, layout!.boxes.get("y")!];
    expect(ax!.points[0]).toEqual({ x: a.x + a.w * 0.25, y: a.y + a.h });
    expect(az!.points[0]!.x).toBeCloseTo(a.x + a.w * 0.75);
    expect(xy!.points[0]).toEqual({ x: x.x + x.w, y: x.y + x.h * 0.25 });
    expect(xy!.points[xy!.points.length - 1]).toEqual({ x: y.x, y: y.y + y.h * 0.75 });
  });

  it("puts the channel at a bend with channel-at", async () => {
    const { routeEdges } = await import("../src/index.js");
    const src = (at: string) =>
      `diagram fmc-block\nlayout {\n  . b\n  a .\n}\nagent a\nagent b\na.right -o- b.bottom { channel-at: ${at} }\n`;
    const route = (at: string) => {
      const { model, layout, diagnostics } = compile(src(at));
      expect(diagnostics).toEqual([]);
      return routeEdges(model!, layout!.boxes, layout!.lanes, layout!.headers, layout!.shapes, layout!.radii)[0]!;
    };
    const bend = route("bend");
    expect(bend.points).toHaveLength(3);
    expect(bend.anchor.p).toEqual(bend.points[1]);
    const start = route("start");
    expect(start.anchor.p.y).toBeCloseTo(start.points[0]!.y);
    expect(start.anchor.p.x - start.points[0]!.x).toBeCloseTo(28);
  });

  it("routes around a node in the way with four bends when the sides are fixed", async () => {
    const { routeEdges } = await import("../src/index.js");
    const { model, layout } = compile(`diagram fmc-block\nlayout {\n  a m b\n}\nagent a\nagent m\nagent b\na.right -o- b.left\n`);
    const [r] = routeEdges(model!, layout!.boxes, layout!.lanes, layout!.headers, layout!.shapes, layout!.radii);
    const m = layout!.boxes.get("m")!;
    const pts = r!.points;
    // Leaves a to the right, enters b from the left, and never runs through m.
    expect(pts[1]!.x).toBeGreaterThan(pts[0]!.x);
    expect(pts[pts.length - 2]!.x).toBeLessThan(pts[pts.length - 1]!.x);
    for (let i = 0; i + 1 < pts.length; i++) {
      const [p, q] = [pts[i]!, pts[i + 1]!];
      const inside = (v: number, lo: number, hi: number) => v > lo && v < hi;
      const horizontal = p.y === q.y;
      const through = horizontal
        ? inside(p.y, m.y, m.y + m.h) && Math.min(p.x, q.x) < m.x + m.w && Math.max(p.x, q.x) > m.x
        : inside(p.x, m.x, m.x + m.w) && Math.min(p.y, q.y) < m.y + m.h && Math.max(p.y, q.y) > m.y;
      expect(through).toBe(false);
    }
  });

  it("falls back to a single row without layout", () => {
    const b = boxes(`${sizing}agent a\nagent b\n`);
    expect(b.a!.y).toBe(b.b!.y);
    expect(b.b!.x).toBe(120);
  });

  it("lays out nested children inside the parent", () => {
    const b = boxes(`layout {\n  p\n}\nagent p "P" {\n  layout {\n    x y\n  }\n  agent x\n  storage y\n}\n`);
    for (const c of [b.x!, b.y!]) {
      expect(c.x).toBeGreaterThan(b.p!.x);
      expect(c.y).toBeGreaterThan(b.p!.y);
      expect(c.x + c.w).toBeLessThan(b.p!.x + b.p!.w);
      expect(c.y + c.h).toBeLessThan(b.p!.y + b.p!.h);
    }
    expect(b.y!.x).toBeGreaterThan(b.x!.x + b.x!.w);
  });
});
