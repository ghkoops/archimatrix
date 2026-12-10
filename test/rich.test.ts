import { describe, expect, it } from "vitest";
import { parseInline, wrapRich } from "../src/render/rich.js";
import { estimateTextWidth } from "../src/render/text.js";
import { defaultTheme, renderSvg } from "../src/index.js";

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
