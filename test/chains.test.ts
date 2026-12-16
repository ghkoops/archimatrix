import { describe, expect, it } from "vitest";
import { buildModel, format, layoutModel, parse, render } from "../src/index.js";

const model = (src: string) => {
  const { ast, diagnostics } = parse(src);
  expect(diagnostics).toEqual([]);
  return buildModel(ast!);
};
const arcs = (src: string) => model(src).model.edges.map((e) => `${e.from.id}${e.op}${e.to.id}${e.label ? ` "${e.label}"` : ""}`);
const errors = (src: string) =>
  render(src)
    .diagnostics.filter((d) => d.severity === "error")
    .map((d) => d.message);

describe("arc chains", () => {
  it("makes one arc per hop, with each hop's label", () => {
    expect(arcs('diagram fmc-petri\nplace a\ntransition t\nplace b\ntransition u\na -> t "go" -> b -> u\n')).toEqual(['a->t "go"', "t->b", "b->u"]);
  });

  it("makes arcs for every pair of a list (fork and join)", () => {
    expect(arcs("diagram fmc-petri\nplace a\nplace b\ntransition t\nplace c\nplace d\na, b -> t -> c, d\n")).toEqual(["a->t", "b->t", "t->c", "t->d"]);
  });

  it("gives { } and classes after the last hop to every arc, after an inner hop to that one", () => {
    const { model: m } = model("diagram fmc-petri\nplace a\ntransition t\nplace b\na -> t { weight: 3 } -> b .x { stroke: red }\n");
    expect(m.edges.map((e) => [e.classes, e.attrs.map((a) => `${a.key}:${a.values.join(" ")}`)])).toEqual([
      [["x"], ["stroke:red", "weight:3"]],
      [["x"], ["stroke:red"]],
    ]);
  });

  it("keeps a plain a -> b an ordinary edge", () => {
    const { ast } = parse("diagram fmc-block\nagent a\nagent b\na -> b\n");
    expect(ast!.body.find((s) => s.kind === "edge")).not.toHaveProperty("chain");
  });

  it("refuses a name on a list's arcs", () => {
    expect(parse("diagram fmc-petri\na, b -> t #n\n").diagnostics[0]?.message).toMatch(/can't share the name "n"/);
  });
});

describe("inline declarations", () => {
  it("declares places, transitions and NOPs where they are used, with label, flags, classes and { }", () => {
    const { model: m } = model('diagram fmc-petri\n(p "idle" marked .c { capacity: 2 }) -> [t "Go" { fill: red }] -> (q) -> [n nop]\n');
    const p = m.nodes.get("p")!;
    expect([p.kind, p.label, p.flags, p.classes, p.attrs.map((a) => a.key)]).toEqual(["place", "idle", ["marked"], ["c"], ["capacity"]]);
    expect([m.nodes.get("t")!.kind, m.nodes.get("t")!.label, m.nodes.get("n")!.kind]).toEqual(["transition", "Go", "nop"]);
    expect(m.edges.map((e) => `${e.from.id}->${e.to.id}`)).toEqual(["p->t", "t->q", "q->n"]);
    expect(render('diagram fmc-petri\n(p "idle" marked) -> [t "Go"] -> (q)\n').diagnostics).toEqual([]);
  });

  it("is formatted as written (spaced, not aligned)", () => {
    const src = 'diagram fmc-petri\n\n(p   "idle") ->   [t "Go"]\nplace q\ntransition u\nq -> u\n';
    expect(format(src).text).toBe('diagram fmc-petri\n\n(p "idle") -> [t "Go"]\nplace      q\ntransition u\nq -> u\n');
  });
});

describe("compact sequences with places", () => {
  it("draws a place (with a token when marked) between two transitions", () => {
    const src = 'diagram fmc-petri\n(a) -> [t "T1" () "T2" (marked) "T3"] -> (b)\n';
    const { model: m } = model(src);
    expect(m.nodes.get("t")!.sequence).toEqual(["T1", { place: true, marked: false }, "T2", { place: true, marked: true }, "T3"]);
    const { svg, diagnostics } = render(src);
    expect(diagnostics).toEqual([]);
    const t = /<g data-id="t"[^]*?<\/g>/.exec(svg!)![0];
    expect(t.match(/<rect/g)).toHaveLength(3);
    expect(t.match(/<circle/g)).toHaveLength(3); // two places, one token
  });

  it("works in a transition declaration too, and refuses places at the ends or with an id", () => {
    expect(render('diagram fmc-petri\ntransition t "A" () "B"\n').diagnostics).toEqual([]);
    expect(errors('diagram fmc-petri\ntransition t () "A"\n')).toEqual([expect.stringMatching(/between two labels/)]);
    expect(parse('diagram fmc-petri\n[t "A" (p) "B"] -> (q)\n').diagnostics[0]?.message).toMatch(/has no id/);
  });
});

describe("Petri nets without a layout", () => {
  it("stack a scope's nodes in one column; lanes still go side by side", () => {
    const src = 'diagram fmc-petri\nlane l "L" {\n  (a) -> [t "T"] -> (b)\n}\nlane m "M" {\n  (c) -> [u "U"]\n}\n';
    const { model: m } = model(src);
    const { boxes } = layoutModel(m);
    const at = (id: string) => boxes.get(id)!;
    const [a, t, b] = [at("a"), at("t"), at("b")];
    expect(a.x + a.w / 2).toBeCloseTo(t.x + t.w / 2);
    expect(a.y).toBeLessThan(t.y);
    expect(t.y).toBeLessThan(b.y);
    expect(boxes.get("m")!.x).toBeGreaterThan(boxes.get("l")!.x);
  });
});

describe("anonymous places", () => {
  it("are declared with (), (marked), (\"note\" …) in a chain", () => {
    const { model: m } = model('diagram fmc-petri\n(a) -> [t "T"] -> () -> [u "U"] -> ("done" marked)\n');
    const anon = [...m.nodes.values()].filter((n) => n.anonymous);
    expect(anon.map((n) => [n.kind, n.label, n.flags])).toEqual([
      ["place", "", []],
      ["place", "done", ["marked"]],
    ]);
    expect(m.edges.map((e) => `${e.from.id}->${e.to.id}`)).toEqual(["a->t", "t->()1", "()1->u", "u->()2"]);
    expect(render('diagram fmc-petri\n(a) -> [t "T"] -> () -> [u "U"]\n').diagnostics).toEqual([]);
  });

  it("can't go into a layout", () => {
    expect(errors('diagram fmc-petri\nlayout {\n  a\n  t\n}\n(a) -> [t "T"] -> ()\n')).toEqual([expect.stringMatching(/anonymous place \(\) can't go into the layout/)]);
  });
});

describe("chains over several lines", () => {
  const src = 'diagram fmc-petri\n\nlane l "L" {\n(a)\n-> [t "T"]   // first\n      -> ()\n   -> [u "U"] ->\n("done")\n  (b),\n(c) -> [j "J"]\n}\nx ->\n  y\nplace x\ntransition y\n';
  const out = 'diagram fmc-petri\n\nlane l "L" {\n  (a)\n    -> [t "T"]  // first\n    -> ()\n    -> [u "U"] ->\n    ("done")\n  (b),\n    (c) -> [j "J"]\n}\nx ->\n  y\nplace      x\ntransition y\n';

  it("break before or after an operator and after a comma", () => {
    const { model: m } = model(src);
    expect(m.edges.map((e) => `${e.from.id}->${e.to.id}`)).toEqual(["a->t", "t->()1", "()1->u", "u->()2", "b->j", "c->j", "x->y"]);
    expect(render(src).diagnostics).toEqual([]);
  });

  it("are formatted with the later lines one level deeper", () => {
    expect(format(src).text).toBe(out);
    expect(format(out).text).toBe(out);
  });
});
