import { describe, expect, it } from "vitest";
import { compile, format, render, renderAscii } from "../src/index.js";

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

  it("checks subnet borders", () => {
    const sub = (kind: string, inner: string) =>
      pn(`layout {\n  x s\n}\n${kind === "transition" ? "place" : "transition"} x\n${kind} s "Sub" {\n  layout {\n    i\n  }\n  ${inner} i\n}\nx -> i\n`);
    expect(errors(sub("transition", "transition"))).toEqual([]);
    expect(errors(sub("place", "place"))).toEqual([]);
    // A transition outside, a place inside a transition-bordered subnet: bipartite, but the border is wrong.
    const wrong = pn(`layout {\n  x s\n}\ntransition x\ntransition s "Sub" {\n  layout {\n    i\n  }\n  place i\n}\nx -> i\n`);
    expect(errors(wrong)).toEqual([expect.stringContaining('"s" is transition-bordered')]);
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
