import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildModel, compile, format, layoutModel, parse, render, renderAscii, routeEdges } from "../src/index.js";

const errors = (src: string) => compile(src).diagnostics.filter((d) => d.severity === "error").map((d) => d.message);
const pn = (body: string) => `diagram fmc-petri\n${body}`;

describe("fmc-petri", () => {
  it("draws places, transitions, NOPs and arcs", () => {
    const { svg, diagnostics } = render(
      pn(`layout {\n  p\n  t\n  q\n  n\n}\nplace p marked\ntransition t "do it"\nplace q "done" { capacity: inf }\nnop n\np -> t\nt -> q\nq -> n\n`),
    );
    expect(diagnostics).toEqual([]);
    expect(svg).toContain('class="am-place"');
    expect(svg).toContain('class="am-transition"');
    expect(svg).toContain('class="am-nop"');
    expect(svg).toContain(">do it<");
    // Places without a label show none; annotations show; infinite capacity = double circle.
    expect(svg).not.toContain(">p<");
    expect(svg).toContain(">done<");
    expect(svg).toContain("cap. ∞");
  });

  it("makes transitions as wide as their text, stretching only across several columns", () => {
    const { layout } = compile(pn(`layout {\n  t . \n  bar bar\n}\ntransition t "go"\ntransition bar ""\nplace p\n`));
    const t = layout!.boxes.get("t")!;
    const bar = layout!.boxes.get("bar")!;
    expect(t.w).toBeLessThan(120);
    expect(bar.w).toBeGreaterThan(240);
  });

  it("draws a compact sequence with arcs at its top and bottom", () => {
    const src = pn(`layout {\n  p\n  s\n  q\n}\nplace p\ntransition s "T1" "..." "Tn"\nplace q\np -> s\ns -> q\n`);
    const { svg, diagnostics } = render(src);
    expect(diagnostics).toEqual([]);
    expect(svg).toContain(">T1<");
    expect(svg).toContain(">Tn<");
    const ascii = renderAscii(src).text!;
    expect(ascii).toContain("T1");
  });

  it("checks bipartiteness", () => {
    expect(errors(pn(`transition a\ntransition b\na -> b\n`))).toEqual([expect.stringContaining("both transitions; for transitions in a row")]);
    expect(errors(pn(`place a\nplace b\na -> b\n`))).toEqual([expect.stringContaining("both places")]);
    expect(errors(pn(`place a\nnop n\nplace b\na -> n\nn -> b\n`))).toEqual([]);
    expect(errors(pn(`place a\ntransition t\na <- t\n`))).toEqual([expect.stringContaining('use "->"')]);
  });

  it("lets arcs cross subnet borders to any node inside", () => {
    const sub = (kind: string, inner: string) =>
      pn(`layout {\n  x s\n}\n${kind === "transition" ? "place" : "transition"} x\n${kind} s "Sub" {\n  layout {\n    i\n  }\n  ${inner} i\n}\nx -> i\n`);
    expect(errors(sub("transition", "transition"))).toEqual([]);
    expect(errors(sub("place", "place"))).toEqual([]);
    // A transition outside, a place inside a transition-bordered subnet: allowed (only bipartite counts).
    const mixed = pn(`layout {\n  x s\n}\ntransition x\ntransition s "Sub" {\n  layout {\n    i\n  }\n  place i\n}\nx -> i\n`);
    expect(errors(mixed)).toEqual([]);
  });

  it("draws lanes with dividers and stacked subnets", () => {
    const src = pn(
      `layout {\n  a b\n}\nlane a "Agent A" {\n  layout {\n    p\n  }\n  place p marked\n}\nlane b "Agent B" {\n  layout {\n    s\n  }\n  place s "Child" stacked {\n    layout {\n      q\n    }\n    place q\n  }\n}\n`,
    );
    const { svg, diagnostics } = render(src);
    expect(diagnostics).toEqual([]);
    expect(svg).toContain('stroke-dasharray="8 5"');
    expect(svg).toContain(">Agent A<");
    // Stacked: two outlines for the subnet.
    expect(svg!.split('data-id="s"')[1]!.split("</g>")[0]!.match(/<rect /g)!.length).toBe(2);
    expect(renderAscii(src).text).toContain(":");
  });

  it("keeps Petri syntax out of other diagram types", () => {
    expect(errors(`diagram fmc-block\nplace p\n`)).toEqual([expect.stringContaining("Petri nets (diagram fmc-petri)")]);
    expect(errors(`diagram fmc-block\nagent a "A" "B"\n`)).toEqual([expect.stringContaining("several labels")]);
  });

  it("formats", () => {
    expect(format(pn(`place p marked\ntransition t "a" "b"\np->t\n`)).text).toContain("p -> t");
  });
});

describe("NOP orientation", () => {
  const box = (src: string) => /<g data-id="n"[^>]*><rect x="[\d.]+" y="[\d.]+" width="([\d.]+)" height="([\d.]+)"/.exec(render(src).svg!)!.slice(1).map(Number);
  const net = (arcs: string, attrs = "") => `diagram fmc-petri "N"\nplace a\nplace b\nnop n${attrs}\n${arcs}\n`;
  it("lies flat by default, stands up when its arcs attach left / right", () => {
    expect(box(net("a -> n\nn -> b"))).toEqual([28, 8]);
    expect(box(net("a -> n.left\nn.right -> b"))).toEqual([8, 28]);
  });
  it("shape: vertical | horizontal overrides it", () => {
    expect(box(net("a -> n\nn -> b", " { shape: vertical }"))).toEqual([8, 28]);
    expect(box(net("a -> n.left\nn.right -> b", " { shape: horizontal }"))).toEqual([28, 8]);
    expect(render(`diagram fmc-petri "N"\nplace a { shape: vertical }\n`).diagnostics.map((d) => d.message)).toContain(`"shape: vertical" only applies to NOPs`);
  });
});

describe("transition sizes", () => {
  const src = (extra = "") => `diagram fmc-petri "S"
layout {
  a
  b
}
transition a "Change a Preset"
transition b "Change a Node"
${extra}`;

  it("a label that fits stays on one line (no wrap from rounding)", () => {
    const { model } = buildModel(parse(src()).ast!);
    const l = layoutModel(model);
    expect(l.boxes.get("a")!.h).toBeCloseTo(l.boxes.get("b")!.h);
  });

  it("min-width / min-height give transitions one size; warning on places", () => {
    const { model } = buildModel(parse(src(`style transition { min-width: 150; min-height: 50 }\n`)).ast!);
    const l = layoutModel(model);
    for (const id of ["a", "b"]) expect(l.boxes.get(id)).toMatchObject({ w: 150, h: 50 });
    const r = render(`diagram fmc-petri "x"\nplace p { min-width: 40 }\n`);
    expect(r.diagnostics.map((d) => d.message)).toContain('"min-width" has no effect on places (fixed size)');
  });

  it("min-width / min-height can name other nodes (mutual: the largest)", () => {
    const { model } = buildModel(
      parse(src(`transition c "Change a Game Server here"\nstyle transition { min-width: c; min-height: c }\n`).replace("  b\n}", "  b\n  c\n}")).ast!,
    );
    const l = layoutModel(model);
    const c = l.boxes.get("c")!;
    for (const id of ["a", "b"]) {
      expect(l.boxes.get(id)!.w).toBeCloseTo(c.w);
      expect(l.boxes.get(id)!.h).toBeCloseTo(c.h);
    }
    const mutual = buildModel(parse(src(`style transition { min-width: a b }\n`)).ast!);
    const m = layoutModel(mutual.model);
    expect(m.boxes.get("a")!.w).toBeCloseTo(m.boxes.get("b")!.w);
    expect(render(src(`transition z "Z" { min-width: nope 10 }\n`)).diagnostics.map((d) => d.message)).toContain('Unknown node "nope" in min-width');
  });
  it("puts an arc label on a segment that can take its side", () => {
    const { model, layout } = compile(
      pn(`layout {\n  a\n  b\n}\n(a marked) -> [b "send"]\nb.bottom -> a.right "every 5 min" { label: right }\n`),
    );
    const routes = routeEdges(model!, layout!.boxes, layout!.lanes, layout!.headers, layout!.shapes, layout!.radii, layout!.symbols);
    const back = routes.find((r) => r.edge.from.id === "b")!;
    expect(back.anchor.dir.x).toBe(0);
    expect(back.anchor.p.x).toBeGreaterThan(layout!.boxes.get("b")!.x + layout!.boxes.get("b")!.w);
  });
  it("aligns an arc label to a port", () => {
    const src = (at: string) =>
      pn(`layout {\n  a  .\n  .  m\n  b  .\n}\nplace a\ntransition m "M M M M M M M M M M M M M M M M M"\na -> [b "B"] "c" { label: right; align: ${at} }\n`);
    const y = (at: string) => {
      const { model, layout, diagnostics } = compile(src(at));
      expect(diagnostics).toEqual([]);
      const routes = routeEdges(model!, layout!.boxes, layout!.lanes, layout!.headers, layout!.shapes, layout!.radii, layout!.symbols);
      return { y: routes.find((r) => r.edge.label)!.anchor.p.y, m: layout!.boxes.get("m")! };
    };
    const { y: top, m } = y("m.left_25");
    expect(top).toBeCloseTo(m.y + m.h * 0.25);
    expect(y("m.left").y).toBeCloseTo(m.y + m.h / 2);
    expect(errors(src("m_25"))[0]).toContain("needs a side: m.top_25");
    expect(errors(src("q.left_25"))).toEqual(['Unknown node "q" in align']);
  });
  it("fans arcs on a route-y line: a straight one stays straight, labels don't push mates away", () => {
    const src = pn(`layout {
  .  .  p  .  .
  a  b  c  d  e
}
place p
transition a "A"
transition b "B"
transition c "C"
transition d "D"
transition e "E"
p.bottom -> a.top "1" #lead { label: top; align: a.top_75 }
p.bottom -> b.top "2" .fan { label: top; align: b.top_75 }
p.bottom -> c.top "3" .fan
p.bottom -> d.top "4" .fan { label: top; align: d.top_25 }
p.bottom -> e.top "5" .fan { label: top; align: e.top_25 }
style .fan { route-y: lead }
`);
    const { model, layout, diagnostics } = compile(src);
    expect(diagnostics).toEqual([]);
    const routes = routeEdges(model!, layout!.boxes, layout!.lanes, layout!.headers, layout!.shapes, layout!.radii, layout!.symbols);
    const to = (id: string) => routes.find((r) => r.edge.to.id === id)!.points;
    expect(to("c").length).toBe(2);
    const lineY = to("a")[1]!.y;
    for (const id of ["b", "d", "e"]) {
      expect(to(id).length).toBe(4);
      expect(to(id)[1]!.y).toBeCloseTo(lineY);
    }
  });
  it("puts a label beside a vertical arc level with the label it aligns to", () => {
    const src = pn(`layout {
  .  p  .
  a  c  b
}
place p
transition a "A"
transition b "B"
transition c "C"
p.bottom -> a.top "1" #lead { label: top }
p.bottom -> b.top "2" { label: top; route-y: lead }
p.bottom -> c.top "3" { label: right; align: lead }
`);
    const { svg, diagnostics } = render(src);
    expect(diagnostics).toEqual([]);
    const y = (t: string) => new RegExp(`<tspan x="[\\d.]+" y="([\\d.]+)"[^>]*>${t}<`).exec(svg!)![1];
    expect(y("3")).toBe(y("1"));
  });
  it("never routes an arc along a lane divider", () => {
    const { model, layout } = compile(readFileSync(new URL("../examples/fmc-petri.am", import.meta.url), "utf8"));
    const lanes = model!.children.filter((c) => c.kind === "lane").map((c) => layout!.boxes.get(c.id)!).sort((p, q) => p.x - q.x);
    const dividers = lanes.slice(1).map((b, i) => (lanes[i]!.x + lanes[i]!.w + b.x) / 2);
    expect(dividers.length).toBeGreaterThan(0);
    const routes = routeEdges(model!, layout!.boxes, layout!.lanes, layout!.headers, layout!.shapes, layout!.radii, layout!.symbols);
    for (const r of routes)
      for (let i = 0; i + 1 < r.points.length; i++) {
        const [p, q] = [r.points[i]!, r.points[i + 1]!];
        for (const x of dividers) expect(Math.abs(p.x - x) < 1 && Math.abs(q.x - x) < 1).toBe(false);
      }
  });
  it("keeps a transition's aligned top when its row is taller", () => {
    const src = pn(`layout {
  s  .  .
  s  a  b
}
transition s "S" { min-height: 200 }
transition a "A" { align-top: b }
transition b "B\\nB\\nB\\nB"
`);
    const { layout, diagnostics } = compile(src);
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const a = layout!.boxes.get("a")!;
    const b = layout!.boxes.get("b")!;
    expect(a.y).toBeCloseTo(b.y);
    expect(a.h).toBeLessThan(b.h);
  });
});
