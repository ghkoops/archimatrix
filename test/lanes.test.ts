import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildModel, layoutModel, parse, render } from "../src/index.js";
import type { Box } from "../src/layout/grid.js";

const build = (src: string) => {
  const { ast, diagnostics } = parse(src);
  expect(diagnostics).toEqual([]);
  const { model, diagnostics: d } = buildModel(ast!);
  const layoutDiagnostics: { message: string }[] = [];
  const layout = layoutModel(model, {}, layoutDiagnostics as never);
  return { model, layout, diagnostics: [...d, ...layoutDiagnostics].map((x) => x.message) };
};
const errors = (src: string) =>
  render(src)
    .diagnostics.filter((d) => d.severity === "error")
    .map((d) => d.message);
const right = (b: Box) => b.x + b.w;
const bottom = (b: Box) => b.y + b.h;

const sheet = readFileSync(new URL("../examples/petri-lanes.am", import.meta.url), "utf8");

describe("lanes in the diagram's layout", () => {
  it("are the areas around their nodes' cells, like on the reference sheet", () => {
    const { model, layout, diagnostics } = build(sheet);
    expect(diagnostics).toEqual([]);
    expect(["browser", "server", "child"].map((id) => model.nodes.get(id)!.group)).toEqual([true, true, true]);
    const [browser, server, child] = ["browser", "server", "child"].map((id) => layout.boxes.get(id)!);
    // Web Browser on the left, full height; Master Server above Child Server on the right.
    expect(right(browser!)).toBeLessThanOrEqual(server!.x);
    expect(server!.x).toBeCloseTo(child!.x);
    expect(bottom(server!)).toBeCloseTo(child!.y);
    expect(browser!.y).toBeCloseTo(server!.y);
    expect(bottom(browser!)).toBeCloseTo(bottom(child!));
    // Each lane holds its nodes.
    for (const lane of ["browser", "server", "child"]) {
      const area = layout.boxes.get(lane)!;
      for (const n of model.nodes.get(lane)!.children) {
        const b = layout.boxes.get(n.id)!;
        expect(b.x >= area.x && right(b) <= right(area) && b.y >= area.y && bottom(b) <= bottom(area)).toBe(true);
      }
    }
  });

  it("share rows: nodes in one row of different lanes are level", () => {
    const { layout } = build(sheet);
    const mid = (id: string) => layout.boxes.get(id)!.y + layout.boxes.get(id)!.h / 2;
    expect(mid("send")).toBeCloseTo(mid("accept"));
    expect(mid("wait")).toBeCloseTo(mid("c_work"));
  });

  it("draw one dashed divider between neighbouring lanes", () => {
    const svg = render(sheet).svg!;
    const dashed = [...svg.matchAll(/<line [^>]*stroke-dasharray="8 5"/g)];
    // browser | server (vertical), server / child (horizontal).
    expect(dashed).toHaveLength(2);
  });

  it("make room for the title above the first row", () => {
    const { layout } = build(sheet);
    const child = layout.boxes.get("child")!;
    const start = layout.boxes.get("c_start")!;
    // The title (one line, ~12px plus padding) fits between the divider and the first node.
    expect(start.y - child.y).toBeGreaterThan(20);
  });

  it("pick their dividers with border and stroke-dasharray", () => {
    const src = sheet.replace('lane child "Child Server" {', 'lane child "Child Server" {\n  border: none').replace('lane server "Master Server" {', 'lane server "Master Server" {\n  border: all\n  stroke-dasharray: none');
    const svg = render(src).svg!;
    const lines = [...svg.matchAll(/<g data-id="server"[\s\S]*?<\/g>/g)][0]![0].match(/<line /g) ?? [];
    expect(lines).toHaveLength(4);
    expect(/<g data-id="server"[\s\S]*?<\/g>/.exec(svg)![0]).not.toContain("stroke-dasharray");
    expect(/<g data-id="child"[\s\S]*?<\/g>/.exec(svg)![0]).not.toContain("<line");
  });

  it("may not overlap, and no foreign node may sit in a lane's area", () => {
    const overlap = 'diagram fmc-petri\nlayout {\n  a  b\n  c  d\n}\nlane l "L" {\n  place a\n  place d\n}\nlane m "M" {\n  transition b\n}\nplace c\n';
    const e = errors(overlap);
    expect(e.join("\n")).toContain('Lanes "l" and "m" overlap');
    expect(e.join("\n")).toContain('"c" sits in the area of lane "l"');
  });

  it("report nodes missing from the layout around them", () => {
    const e = errors('diagram fmc-petri\nlayout {\n  a\n}\nlane l "L" {\n  place a\n  transition t\n}\n');
    expect(e.join()).toContain(`"t" is missing from the layout of diagram (lane "l" places its nodes there)`);
  });

  it("can't nest inside a lane of the layout", () => {
    const e = errors('diagram fmc-petri\nlayout {\n  a  b\n}\nlane l "L" {\n  place a\n  lane m "M" {\n    transition b\n  }\n}\n');
    expect(e.join()).toContain(`Lane "m" is inside lane "l"`);
  });

  it("keep chains, subnets and align", () => {
    const src = `diagram fmc-petri
layout {
  s  .    .
  t  sub  q
}
lane a "A" {
  (s) -> [t "T"]
}
lane b "B" {
  transition sub "Sub" {
    [x "X"] -> () -> [y "Y"]
  }
  place q { align: y middle }
}
t -> x
`;
    const { model, layout, diagnostics } = build(src);
    expect(diagnostics).toEqual([]);
    const mid = (id: string) => layout.boxes.get(id)!.y + layout.boxes.get(id)!.h / 2;
    // Chain nodes in a lane, a subnet with its own column, a place aligned with a node inside it.
    expect(model.nodes.get("t")!.parent!.id).toBe("a");
    expect(mid("t")).toBeCloseTo(mid("sub"));
    expect(mid("q")).toBeCloseTo(mid("y"));
  });

  it("leave lanes with their own layout as they were", () => {
    const { model, layout } = build(readFileSync(new URL("../examples/petri.am", import.meta.url), "utf8"));
    expect(model.nodes.get("browser")!.group).toBe(false);
    expect(layout.boxes.get("browser")).toBeDefined();
  });
});
