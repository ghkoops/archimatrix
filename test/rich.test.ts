import { describe, expect, it } from "vitest";
import { parseInline, wrapRich } from "../src/render/rich.js";
import { estimateTextWidth } from "../src/render/text.js";
import { defaultTheme, render, renderSvg } from "../src/index.js";

const s = defaultTheme.styles.agent;

describe("inline markdown", () => {
  it("parses bold, italic and code", () => {
    expect(parseInline("a **b** *c* _d_ `e*f`")).toEqual([
      { text: "a " },
      { text: "b", bold: true },
      { text: " " },
      { text: "c", italic: true },
      { text: " " },
      { text: "d", italic: true },
      { text: " " },
      { text: "e*f", code: true },
    ]);
  });

  it("keeps unclosed markers, snake_case and escapes literal", () => {
    expect(parseInline("2 * 3")).toEqual([{ text: "2 * 3" }]);
    expect(parseInline("snake_case_name")).toEqual([{ text: "snake_case_name" }]);
    expect(parseInline("\\*not italic\\*")).toEqual([{ text: "*not italic*" }]);
  });

  it("turns list lines into bullets / numbers with hanging indent", () => {
    const lines = wrapRich("Steps:\n- one two three four\n2. next", 60, s, estimateTextWidth);
    expect(lines[0]).toMatchObject({ list: false, indent: 0 });
    expect(lines[1]!.runs[0]!.text.startsWith("• ")).toBe(true);
    expect(lines[2]).toMatchObject({ list: true });
    expect(lines[2]!.indent).toBeGreaterThan(0); // wrapped continuation
    expect(lines.at(-1)!.runs[0]!.text.startsWith("2. ")).toBe(true);
  });

  it("renders styled tspans", () => {
    const svg = renderSvg('diagram fmc-block\nagent a "**B** *i* `c`"\n');
    expect(svg).toContain('<tspan font-weight="bold">B</tspan>');
    expect(svg).toContain('<tspan font-style="italic">i</tspan>');
    expect(svg).toMatch(/<tspan font-family="[^"]*monospace">c<\/tspan>/);
  });
});

describe("text-align", () => {
  const list = '"Uploads\\n* Photos\\n* PDFs\\n(malware checked)"';
  const text = (src: string) => {
    const { svg, diagnostics } = render(`diagram fmc-block\nlayout {\n  u\n}\nstorage u ${src}\n`);
    return { anchor: /<text[^>]*text-anchor="(\w+)"/.exec(svg!)![1], xs: [...svg!.matchAll(/<tspan x="([\d.]+)"/g)].map((m) => Number(m[1])), diagnostics, svg: svg! };
  };

  it("lines a label up inside its block, lists included", () => {
    const auto = text(list);
    const [left, center, right] = ["left", "center", "right"].map((a) => text(`${list} { text-align: ${a} }`));
    expect(auto.anchor).toBe("start");
    expect(left!.svg).toBe(auto.svg);
    expect(center!.anchor).toBe("middle");
    expect(right!.anchor).toBe("end");
    // The block stays where it is: its center is halfway between its left and right edge.
    expect(center!.xs[0]).toBeCloseTo((left!.xs[0]! + right!.xs[0]!) / 2, 1);
    // u is alone in the diagram, so the centered text sits on the storage's middle.
    const [, x, w] = /<rect x="([\d.]+)" y="[\d.]+" width="([\d.]+)"[^>]*rx/.exec(center!.svg)!;
    expect(center!.xs[0]).toBeCloseTo(Number(x) + Number(w) / 2, 1);
  });

  it("warns about other values", () => {
    expect(text(`${list} { text-align: justify }`).diagnostics.map((d) => d.message)).toContain('Invalid text-align "justify" (expected: left|center|right)');
  });
});
