import { describe, expect, it } from "vitest";
import { compile, format, render, renderAscii, routeEdges } from "../src/index.js";

const errors = (src: string) => compile(src).diagnostics.filter((d) => d.severity === "error").map((d) => d.message);
const warnings = (src: string) => compile(src).diagnostics.filter((d) => d.severity === "warning").map((d) => d.message);
const er = (body: string) => `diagram fmc-er\n${body}`;

describe("fmc-er", () => {
  it("draws binary relations as squares: empty, arrow, double arrow", () => {
    const { svg, diagnostics } = render(er(`layout {\n  a b c d\n}\nentity a\nentity b\nentity c\nentity d\na -- b "r"\nb -> c\nc <-> d\n`));
    expect(diagnostics).toEqual([]);
    // Rectangles with the long side along the (horizontal) arc.
    expect(svg!.match(/<rect [^>]*width="28" height="16"/g)!.length).toBe(3);
    expect(svg).toContain(">r<");
  });

  it("lists attributes under the name with a dash", () => {
    const { svg } = render(er(`entity e "Status Line" {\n  attribute "status code"\n}\n`));
    expect(svg).toContain(">- status code<");
    // A label with a list as Markdown works too.
    expect(render(er(`entity e "E\\n- A1"\n`)).svg).toContain(">- A1<");
  });

  it("draws cardinality ranges and roles at the arc ends", () => {
    const { svg } = render(er(`layout {\n  a b\n}\nentity a\nentity b\na -- b { card-from: 0..n; role-from: sender; card-to: (1) }\n`));
    expect(svg).toContain(">0..n sender<");
    expect(svg).toContain(">(1)<");
  });

  it("parses ranges like 0..1 as one value", () => {
    expect(compile(er(`entity a\nentity b\na -- b { card-to: 0..1 }\n`)).model!.edges[0]!.attrs[0]!.values).toEqual(["0..1"]);
  });

  it("supports n-ary and reified relations with plain arcs", () => {
    const src = er(`layout {\n  a r b\n  . t .\n}\nentity a\nentity b\nrelation r "R"\nrelation t "T" reified\nr -- a\nr -- b\nt -- a\na -> t\n`);
    const { svg, diagnostics } = render(src);
    expect(diagnostics).toEqual([]);
    expect(svg).toContain('class="am-relation"');
    expect(svg).toContain("<circle");
  });

  it("sets 1:n / 1:1 on relation nodes with arrow", () => {
    const base = (attrs: string) =>
      er(`layout {\n  a t b\n  . . c\n}\nentity a\nentity b\nentity c\nrelation t "T" reified { ${attrs} }\nt -- a\nt -- b\nc -> t\n`);
    // c -> t is a relation t takes part in, not one of t's participants.
    expect(compile(base("arrow: both")).diagnostics).toEqual([]);
    expect(compile(base("arrow: b")).diagnostics).toEqual([]);
    const arrows = (svg: string) => svg.split('data-id="t"')[1]!.split("</g>")[0]!.match(/<path [^>]*fill="#1f2328" stroke="none"/g)?.length ?? 0;
    expect(arrows(render(base("arrow: b")).svg!)).toBe(1);
    expect(arrows(render(base("arrow: both")).svg!)).toBe(2);
    expect(arrows(render(base("")).svg!)).toBe(0);
    expect(errors(base("arrow: c"))).toEqual([expect.stringContaining('"c" is not connected to relation "t"')]);
    expect(warnings(er(`entity a\nentity b\na -- b { arrow: b }\n`))).toEqual([expect.stringContaining('"arrow" applies to relation nodes')]);
  });

  it("attaches a reified relation's own arcs to its symbol, other relations to its circle", () => {
    const src = er(`layout {\n  a t b\n  . u .\n  . c .\n}\nentity a\nentity b\nentity c\nrelation t reified\nrelation u\nt -- a\nt -- b\nu -- t\nu -- c\n`);
    const { model, layout, diagnostics } = compile(src);
    expect(diagnostics).toEqual([]);
    const routes = routeEdges(model!, layout!.boxes, layout!.lanes, layout!.headers, layout!.shapes, layout!.radii, layout!.symbols);
    const sym = layout!.symbols.get("t")!.box;
    const circle = layout!.boxes.get("t")!;
    const ta = routes.find((r) => r.edge.to.id === "a")!;
    // t -- a ends on the symbol's side, inside the circle.
    expect(ta.points[0]!.x).toBe(sym.x);
    expect(ta.points[0]!.x).toBeGreaterThan(circle.x);
    // u -- t ends on t's circle (bottom), not on the symbol.
    const ut = routes.find((r) => r.edge.from.id === "u" && r.edge.to.id === "t")!;
    expect(ut.points[ut.points.length - 1]!.y).toBeCloseTo(circle.y + circle.h, 0);
  });

  it("allows arcs from a relation to a reified relation", () => {
    expect(errors(er(`entity a\nrelation t reified\nrelation u\nu -- t\nu -- a\n`))).toEqual([]);
  });

  it("draws a partition triangle on the entity set, with arcs to the parts", () => {
    const src = er(`layout {\n  e . a\n  . . b\n}\nentity e "Human" {\n  layout {\n    x\n  }\n  entity x "Man"\n}\nentity a\nentity b\npartition e: a b "origin"\n`);
    const { model, layout, diagnostics } = compile(src);
    expect(diagnostics).toEqual([]);
    const p = layout!.partitions[0]!;
    expect(p.side).toBe("right");
    const e = layout!.boxes.get("e")!;
    // Apart from the entity set by the stem (the line from the entity set to the tip).
    expect(p.stem).toBeGreaterThan(0);
    expect(p.box.x).toBe(e.x + e.w + p.stem);
    expect(model!.edges.filter((x) => x.partition === 0).map((x) => x.to.id)).toEqual(["a", "b"]);
    const svg = render(src).svg!;
    expect(svg).toContain('class="am-partition"');
    expect(svg).toContain(">origin<");
  });

  it("sizes the partition triangle like the reference sheet: flat side spans the parts", () => {
    const src = er(`layout {\n  a . .\n  . . e\n  b . .\n}\nentity e "E"\nentity a "A"\nentity b "B"\npartition e.left: a.right b.right\n`);
    const { model, layout, diagnostics } = compile(src);
    expect(diagnostics).toEqual([]);
    const p = layout!.partitions[0]!;
    const e = layout!.boxes.get("e")!;
    // Larger than the entity set's side, left of it (joined by the stem), flat side facing the parts.
    expect(p.side).toBe("left");
    expect(p.box.h).toBeGreaterThanOrEqual(e.h * 1.3);
    expect(p.box.x + p.box.w + p.stem).toBe(e.x);
    // Ports on the parts are kept: the arcs end on their right sides.
    const arcs = model!.edges.filter((x) => x.partition === 0);
    expect(arcs.map((x) => [x.to.id, x.to.side])).toEqual([["a", "right"], ["b", "right"]]);
    // Arcs leave the flat side at different points, the upper part's arc higher.
    expect(arcs[0]!.from.offset!).toBeLessThan(arcs[1]!.from.offset!);
  });

  it("places the relation square with relation-at; channel-at is for the other types", () => {
    const src = (attr: string) => er(`layout {\n  a . b\n}\nentity a\nentity b\na -> b "r" { ${attr} }\n`);
    expect(errors(src("relation-at: start"))).toEqual([]);
    expect(errors(src("channel-at: start"))).toEqual([expect.stringContaining("use relation-at")]);
    expect(errors(`diagram fmc-block\nagent a\nagent b\na -o- b { relation-at: start }\n`)).toEqual([expect.stringContaining("use channel-at")]);
    // Same effect as channel-at elsewhere: the square moves toward the start.
    const at = (attr: string) => {
      const { model, layout } = compile(src(attr));
      const routes = routeEdges(model!, layout!.boxes, layout!.lanes, layout!.headers, layout!.shapes, layout!.radii, layout!.symbols);
      return routes.find((r) => r.edge.to.id === "b")!.anchor.p.x;
    };
    expect(at("relation-at: start")).toBeLessThan(at("relation-at: end"));
  });

  it("reports wrong kinds, operators and partitions", () => {
    expect(errors(er(`agent a\n`))).toEqual([expect.stringContaining('"agent" belongs to block diagrams')]);
    expect(errors(er(`entity a\nentity b\na -o- b\n`))).toEqual([expect.stringContaining("belongs to block diagrams")]);
    expect(errors(er(`entity a\nrelation r\nr -> a\n`))).toEqual([expect.stringContaining("are written with --")]);
    expect(errors(er(`relation r\nrelation q\nr -- q\n`))).toEqual([expect.stringContaining("not two relations")]);
    expect(errors(er(`entity e {\n  entity x\n}\npartition e: x\n`))).toEqual([expect.stringContaining("is nested in")]);
    expect(errors(er(`relation r {\n  attribute "x"\n}\n`))).toEqual([expect.stringContaining("Attributes belong to entity sets")]);
  });

  it("keeps ER syntax out of other diagram types", () => {
    expect(errors(`diagram fmc-block\nagent a\nstorage s\na -- s\n`)).toEqual([expect.stringContaining('"--" belongs to ER diagrams')]);
    expect(errors(`diagram fmc-block\nentity a\n`)).toEqual([expect.stringContaining("diagram fmc-er")]);
    expect(warnings(`diagram fmc-block\nagent a\nstorage s\na -> s { card-to: 1 }\n`)).toEqual([expect.stringContaining("only applies to ER diagrams")]);
  });

  it("allows recursive relations", () => {
    expect(render(er(`entity p "Person"\np -- p "is parent of"\n`)).diagnostics).toEqual([]);
  });

  it("formats and renders ASCII", () => {
    const src = er(`layout {\n  a b\n}\nentity a "A"\nentity b "B"\na->b\n`);
    expect(format(src).text).toContain("a -> b");
    expect(renderAscii(src).text).toContain("[>]");
  });
});
