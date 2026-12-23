import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AmError, render, renderSvg } from "../src/index.js";

const examples = new URL("../examples/", import.meta.url);

describe("renderSvg", () => {
  it.each(readdirSync(examples).filter((f) => f.endsWith(".am")))("renders example %s", (file) => {
    const src = readFileSync(new URL(file, examples), "utf8");
    const { svg, diagnostics } = render(src);
    expect(diagnostics).toEqual([]);
    expect(svg).toMatchSnapshot();
  });

  it("draws FMC notation", () => {
    const svg = renderSvg(`diagram fmc-block
layout {
  a . b
  s . .
}
agent a human
agent b stacked
storage s variant
a -R> b "req"
a <-> s
`);
    expect(svg).toContain('class="am-human"');
    expect(svg.match(/<rect[^>]*stroke-dasharray="6 4"/g)).toHaveLength(1);
    expect(svg.match(/<circle[^>]*r="8"/g)).toHaveLength(1); // channel circle
    expect(svg).toContain(">R</text>");
    expect(svg).toContain(">req</tspan>");
    expect(svg).toMatch(/data-id="b"[^>]*><rect[^>]*\/><rect/); // stacked = two rects
  });

  it("positions the human figure relative to the label", () => {
    const pos = (side: string) => {
      const svg = renderSvg(`diagram fmc-block\nagent a "Admin" human ${side}\n`);
      const head = svg.match(/class="am-human"><circle cx="([\d.]+)" cy="([\d.]+)"/)!;
      const text = svg.match(/<tspan x="([\d.]+)" y="([\d.]+)"/)!;
      return { fx: +head[1]!, fy: +head[2]!, tx: +text[1]!, ty: +text[2]! };
    };
    const left = pos("left");
    expect(left.fx).toBeLessThan(left.tx);
    const right = pos("right");
    expect(right.fx).toBeGreaterThan(right.tx);
    const top = pos("top");
    expect(top.fy).toBeLessThan(top.ty);
    const bottom = pos("bottom");
    expect(bottom.fy).toBeGreaterThan(bottom.ty - 12);
    expect(pos("")).toEqual(top); // default
  });

  it("scales the human figure with human-size", () => {
    const radius = (src: string) => +renderSvg(src).match(/class="am-human"><circle[^>]* r="([\d.]+)"/)![1]!;
    const base = radius(`diagram fmc-block\nagent a human\n`);
    expect(radius(`diagram fmc-block\nagent a human { human-size: 80 }\n`)).toBeCloseTo(base * 2, 1);
    expect(radius(`diagram fmc-block\nagent a human\nstyle agent { human-size: 20 }\n`)).toBeCloseTo(base / 2, 1);
  });

  it("rounds edge bends unless corner-radius is 0", () => {
    const src = `diagram fmc-block\nlayout {\n  a .\n  . s\n}\nagent a\nstorage s\na.right -> s.top`;
    expect(renderSvg(`${src}\n`)).toMatch(/class="am-edge"[^>]*><path d="[^"]*Q/);
    expect(renderSvg(`${src} { corner-radius: 0 }\n`)).not.toMatch(/class="am-edge"[^>]*><path d="[^"]*Q/);
  });

  it("uses the same smaller default font for all edge labels", () => {
    const size = (op: string, extra = "") =>
      +renderSvg(`diagram fmc-block\nagent a\nagent b\na ${op} b "lbl"${extra}\n`).match(/font-size="([\d.]+)"[^>]*><tspan[^>]*>lbl/)![1]!;
    expect(size("-R>")).toBe(size("-o-"));
    expect(size("-R>")).toBeLessThan(13); // node labels are 13
    expect(size("<R-")).toBe(size("-R>"));
    expect(size("-R>", " { font-size: 14 }")).toBe(14);
  });

  it("places the R marker with r-marker, and off the line on a bend", () => {
    const src = (attrs: string) =>
      `diagram fmc-block\nlayout {\n  . b\n  a .\n}\nagent a\nagent b\na.right -R> b.bottom { channel-at: bend${attrs} }\n`;
    // The R glyph's x relative to the channel circle's center.
    const rOffset = (attrs: string) => {
      const svg = renderSvg(src(attrs));
      const cx = Number(/<circle cx="([\d.]+)"/.exec(svg)![1]);
      const rx = Number(/<text x="([\d.]+)"[^>]*>R<\/text>/.exec(svg)![1]);
      return rx - cx;
    };
    expect(rOffset("")).toBeGreaterThan(0); // default: right, the line runs left and up
    expect(rOffset("; r-marker: left")).toBeLessThan(0);
    // Beside the vertical segment (marker right), the arrow follows it: up, towards b.
    const svg = renderSvg(src(""));
    const tip = /R<\/text><path d="M([\d.]+) ([\d.]+) L([\d.]+) ([\d.]+)/.exec(svg)!.slice(1).map(Number);
    expect(tip[1]).toBeLessThan(tip[3]!); // tip above the base corner
  });

  it("draws the title block in a free corner, or grows the sheet", () => {
    const base = `diagram fmc-block "T"\nlayout {\n  a b .\n  c . .\n}\nagent a\nagent b\nagent c\n`;
    const size = (svg: string) => /viewBox="([-\d.]+) ([-\d.]+) ([\d.]+) ([\d.]+)"/.exec(svg)!.slice(1).map(Number);
    const plain = size(renderSvg(base));
    // Lower right is empty: the block fits inside (the sheet only gains its margin).
    const free = renderSvg(`${base}titleblock {\n  project: P\n}\n`);
    expect(free).toContain('class="am-titleblock"');
    // `\\n` breaks the line, quoted or not; `\\\\n` stays literal.
    const lines = (value: string) => renderSvg(`${base}titleblock {\n  description: ${value}\n}\n`);
    expect(lines("one\\ntwo")).toMatch(/>one<\/tspan><tspan[^>]*>two<\/tspan>/);
    expect(lines("one \\n two")).toBe(lines('"one\\ntwo"'));
    expect(lines("one\\\\ntwo")).toContain(">one\\ntwo<");
    expect(free).toContain(">PROJECT<");
    expect(size(free)[3]).toBe(plain[3]! + 16);
    // An edge through the corner: the sheet grows downwards.
    const busy = renderSvg(`${base}b.right -o- c.right\ntitleblock {\n  project: P\n}\n`);
    expect(size(busy)[3]).toBeGreaterThan(plain[3]! + 16);
    // Frame on by default, off on request.
    const frames = (svg: string) => (svg.match(/<rect[^>]*fill="none"[^>]*stroke-width="1.5"/g) ?? []).length;
    expect(frames(free)).toBe(2); // sheet frame + block border
    expect(frames(renderSvg(`${base}titleblock {\n  project: P; frame: off\n}\n`))).toBe(1);
  });

  it("applies classes between kind and id styles", () => {
    const svg = renderSvg(`diagram fmc-block
style agent { fill: #111111 }
style .a { fill: #222222; stroke: #333333 }
style .b { fill: #444444 }
style y { fill: #555555 }
agent x .a .b
agent y .a { stroke: #666666 }
x -o- y .a
`);
    expect(svg).toMatch(/data-id="x"[^>]*><rect[^>]*fill="#444444" stroke="#333333"/); // later class wins
    expect(svg).toMatch(/data-id="y"[^>]*><rect[^>]*fill="#555555" stroke="#666666"/); // id, then inline win
    expect(svg).toMatch(/class="am-edge"[^>]*><path[^>]*stroke="#333333"/);
  });

  it("applies corner-radius to nodes", () => {
    const rx = (decl: string) => renderSvg(`diagram fmc-block\n${decl}\n`).match(/<rect[^>]* rx="([\d.]+)"/)?.[1];
    expect(rx(`storage s { corner-radius: 1 }`)).toBe("1");
    expect(Number(rx(`storage s`))).toBeGreaterThan(20); // pill by default
    expect(rx(`agent a`)).toBeUndefined(); // agents angular by default
    expect(rx(`agent a { corner-radius: 6 }`)).toBeUndefined(); // never on agents
  });

  it("escapes text", () => {
    expect(renderSvg(`diagram fmc-block "<&>"\nagent a "x < y"\n`)).toContain("x &lt; y");
  });

  it("throws AmError with diagnostics", () => {
    expect(() => renderSvg(`diagram fmc-block\nagent a\na -> a\n`)).toThrowError(AmError);
  });

  it("is deterministic", () => {
    const src = readFileSync(new URL("webshop.am", examples), "utf8");
    expect(renderSvg(src)).toBe(renderSvg(src));
  });
});

describe("title", () => {
  const src = (extra: string) => `diagram fmc-block "My Title"\nagent a\n${extra}`;
  it("hides the drawn title with style title { display: none }", () => {
    const shown = render(src(""));
    const hidden = render(src("style title { display: none }\n"));
    expect(hidden.diagnostics).toEqual([]);
    expect(shown.svg).toMatch(/<text[^>]*>[^<]*<tspan[^>]*>My Title|>My Title</);
    // Still the SVG <title>, but not drawn, and no space reserved for it.
    expect(hidden.svg).toContain("<title>My Title</title>");
    expect(hidden.svg!.split("My Title").length).toBe(2);
    const h = (svg: string) => Number(/viewBox="[-\d.]+ [-\d.]+ [\d.]+ ([\d.]+)"/.exec(svg)![1]);
    expect(h(hidden.svg!)).toBeLessThan(h(shown.svg!));
  });

  it("styles the title and warns about other attributes", () => {
    const { svg, diagnostics } = render(src("style title { color: #c00; font-size: 22; fill: red }\n"));
    expect(svg).toContain('font-size="22"');
    expect(svg).toContain('fill="#c00"');
    expect(diagnostics.map((d) => d.message)).toEqual([expect.stringContaining('"fill" has no effect on the title')]);
    expect(render(src("agent b { display: none }\n")).diagnostics.map((d) => d.message)).toEqual([
      expect.stringContaining('"display" only applies to the title'),
    ]);
  });

  it("keeps a node called title stylable", () => {
    expect(render(`diagram fmc-block "T"\nagent title\nstyle title { fill: #eee }\n`).svg).toContain('fill="#eee"');
  });
});

describe("shared channels", () => {
  const src = (extra = "", arcs = "a -- ch\nb -- ch\nch -- t\n") =>
    `diagram fmc-block\nlayout {\n  a  .   t\n  .  ch  .\n  b  .   .\n}\nagent a\nagent b\nagent t\nchannel ch "torrent"${extra}\n${arcs}`;

  it("draws one channel circle joined to every agent, without arrowheads", () => {
    const { svg, diagnostics } = render(src());
    expect(diagnostics).toEqual([]);
    expect(svg!.match(/<circle/g)).toHaveLength(1);
    expect(svg).toContain('class="am-channel"');
    expect(svg!.match(/class="am-edge"/g)).toHaveLength(3);
    expect(svg).toContain(">torrent</tspan>");
    expect(svg).not.toContain(">R</text>");
  });

  it("styles all channel nodes with style channel", () => {
    const { svg, diagnostics } = render(src() + "style channel { stroke: #c0392b; font-size: 14 }\n");
    expect(diagnostics).toEqual([]);
    expect(svg).toMatch(/<circle[^>]*stroke="#c0392b"/);
  });

  it("draws the R marker for a responder", () => {
    const { svg, diagnostics } = render(src(" { responder: t }"));
    expect(diagnostics).toEqual([]);
    expect(svg!.match(/>R<\/text>/g)).toHaveLength(1);
  });

  it("checks channel arcs and the responder", () => {
    const msgs = (extra: string, arcs?: string) => render(src(extra, arcs)).diagnostics.map((d) => d.message);
    expect(msgs(" { responder: nope }")).toEqual([expect.stringMatching(/responder "nope" is not connected to channel "ch"/)]);
    expect(msgs("", "a -- ch\n")).toEqual([expect.stringMatching(/Channel "ch" connects only one agent/)]);
    expect(msgs("", "a -- ch\nb -- ch\na -o- ch\n")).toContainEqual(expect.stringMatching(/Connect agents to channel "ch" with "--"/));
    expect(msgs("", "a -- ch\nb -- ch\na -- b\n")).toContainEqual(expect.stringMatching(/except between an agent and a channel node/));
    expect(render(`diagram fmc-block\nagent a\nagent b\nstorage s\nchannel ch\na -- ch\nb -- ch\ns -- ch\n`).diagnostics.map((d) => d.message)).toContainEqual(
      expect.stringMatching(/Channel "ch" can only connect agents, but "s" is a storage/),
    );
    expect(render(`diagram fmc-block\nagent a { responder: b }\nagent b\n`).diagnostics.map((d) => d.message)).toEqual([
      expect.stringMatching(/"responder" only applies to channel nodes/),
    ]);
    expect(render(`diagram fmc-state\nchannel c\n`).diagnostics.map((d) => d.message)).toContainEqual(expect.stringMatching(/"channel" belongs to block diagrams/));
  });

  it("dashes node outlines with stroke-dasharray", () => {
    const src = (value: string, flag = "") =>
      `diagram fmc-block\nagent a .unclear\nstorage s ${flag} .unclear\na <-> s\nstyle .unclear { stroke-dasharray: ${value} }\n`;
    const dashes = (svg: string) => [...svg.matchAll(/<rect[^>]*stroke-dasharray="([^"]*)"/g)].map((m) => m[1]);
    const { svg, diagnostics } = render(src("8 5"));
    expect(diagnostics).toEqual([]);
    expect(dashes(svg!)).toEqual(["8 5", "8 5"]);
    expect(dashes(renderSvg(src("20")))).toEqual(["20", "20"]);
    // Wins over the default dashes of `variant`.
    expect(dashes(renderSvg(src("3 2", "variant")))).toEqual(["3 2", "3 2"]);
    expect(dashes(renderSvg(src("none", "variant")))).toEqual([]);
    expect(render(`diagram fmc-block\nagent a { stroke-dasharray: 8 5 }\n`).diagnostics).toEqual([]);
    expect(render(`diagram fmc-block\nagent a\nstorage s\na <-> s { stroke-dasharray: 8 5 }\n`).diagnostics.map((d) => d.message)).toEqual([
      `"stroke-dasharray" only applies to nodes`,
    ]);
  });

  it("fills channel circles", () => {
    const circle = (src: string) => /<circle[^>]*fill="([^"]*)"/.exec(renderSvg(`diagram fmc-block\n${src}`))![1];
    const edge = "agent a\nagent b\na -R> b";
    expect(circle(`${edge}\n`)).toBe("#ffffff");
    expect(circle(`theme dark\n${edge}\n`)).not.toBe("#ffffff");
    expect(circle(`theme dark\n${edge} { fill: #ffffff }\n`)).toBe("#ffffff");
    expect(circle(`${edge} .unclear\nstyle .unclear { fill: transient-soft }\n`)).toBe("#c0c0c0");
    expect(circle(`agent a\nagent b\nchannel c { fill: #abcdef }\na -- c\nc -- b\n`)).toBe("#abcdef");
  });

  it("scopes the responder inside templates", () => {
    const { diagnostics } = render(
      `diagram fmc-block\nlayout {\n  n\n}\ntemplate t() {\n  layout {\n    a ch b\n  }\n  agent a\n  agent b\n  channel ch { responder: b }\n  a -- ch\n  ch -- b\n}\nagent n { use t() }\n`,
    );
    expect(diagnostics).toEqual([]);
  });
});
