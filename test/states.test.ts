import { describe, expect, it } from "vitest";
import { compile, format, render, renderAscii, routeEdges } from "../src/index.js";

const sizing = "sizing { cell 100x50 gap 40 40 padding 0 }\n";
const errors = (src: string) =>
  compile(src).diagnostics.filter((d) => d.severity === "error").map((d) => d.message);
const warnings = (src: string) =>
  compile(src).diagnostics.filter((d) => d.severity === "warning").map((d) => d.message);

const routed = (src: string) => {
  const { model, layout, diagnostics } = compile(src);
  expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  return { layout: layout!, routes: routeEdges(model!, layout!.boxes, layout!.lanes, layout!.headers, layout!.shapes, layout!.radii) };
};

describe("fmc-state", () => {
  it("draws a start state with a second, thinner outline inside", () => {
    const src = (attrs: string) =>
      `diagram fmc-state\n${sizing}layout {\n  s a\n}\nstate s "Init" { start: true${attrs} }\nstate a "A"\ns -> a\n`;
    const rounded = render(src(""));
    expect(rounded.diagnostics).toEqual([]);
    expect(rounded.svg).toContain('<rect x="4" y="4" width="92" height="42" rx="21" fill="none"');
    const circles = [...render(src("; shape: circle")).svg!.matchAll(/<circle cx="([\d.]+)" cy="([\d.]+)" r="([\d.]+)"([^>]*)>/g)];
    expect(circles.length).toBe(2);
    expect(Number(circles[1]![3]) + 4).toBe(Number(circles[0]![3]));
    expect(circles[1]![4]).toContain('fill="none" stroke="#1f2328" stroke-width="1"');
    // Only one outline on other states.
    expect(rounded.svg!.match(/<rect /g)!.length).toBe(1 + 2 + 1);
  });

  it("marks start states via classes and style rules", () => {
    expect(warnings(`diagram fmc-state\nstyle .start { start: true }\nstate a .start\n`)).toEqual([]);
    expect(warnings(`diagram fmc-state\nstate a\nstyle a { start: yes }\n`)).toEqual([]);
  });

  it("draws circles as squares centered in their cell", () => {
    const { layout } = routed(`diagram fmc-state\n${sizing}layout {\n  s a\n}\nstate s { start: true }\nstate a { shape: circle }\ns -> a\n`);
    expect(layout.boxes.get("a")).toEqual({ x: 140 + 25, y: 0, w: 50, h: 50 });
    expect(layout.radii.get("a")).toBe(25);
    expect(layout.boxes.get("s")).toEqual({ x: 0, y: 0, w: 100, h: 50 });
  });

  it("applies style state { shape: circle } to all states", () => {
    const { layout } = routed(`diagram fmc-state\n${sizing}style state { shape: circle }\nlayout {\n  a b\n}\nstate a { start: true }\nstate b\na -> b\n`);
    expect(layout.boxes.get("b")!.w).toBe(layout.boxes.get("b")!.h);
  });

  it("routes self-loops around the top right corner by default", () => {
    const { routes } = routed(`diagram fmc-state\n${sizing}layout {\n  s a\n}\nstate s { start: true }\nstate a\ns -> a\na -> a "tick"\n`);
    const loop = routes.find((r) => r.edge.from.id === "a" && r.edge.to.id === "a")!;
    const a = { x: 140, y: 0, w: 100, h: 50 };
    const [first, last] = [loop.points[0]!, loop.points[loop.points.length - 1]!];
    // Leaves on the right, enters from the top.
    expect(loop.points[1]!.x).toBeGreaterThan(a.x + a.w);
    expect(last.y).toBeGreaterThanOrEqual(a.y);
    expect(loop.points[loop.points.length - 2]!.y).toBeLessThan(a.y);
    expect(first.x).toBeLessThanOrEqual(a.x + a.w);
    expect(loop.labelSide).toBeDefined();
  });

  it("follows the ports of a self-loop", () => {
    const { routes } = routed(`diagram fmc-state\n${sizing}layout {\n  s a\n}\nstate s { start: true }\nstate a\ns -> a\na.bottom -> a.bottom\n`);
    const loop = routes.find((r) => r.edge.from.id === "a" && r.edge.to.id === "a")!;
    expect(loop.points.length).toBe(4);
    expect(Math.max(...loop.points.map((p) => p.y))).toBeGreaterThan(50);
  });

  it("draws opposite edges side by side", () => {
    const { routes } = routed(`diagram fmc-state\n${sizing}layout {\n  s a b\n}\nstate s { start: true }\nstate a\nstate b\ns -> a\na -> b "go"\nb -> a "back"\n`);
    const go = routes.find((r) => r.edge.label === "go")!;
    const back = routes.find((r) => r.edge.label === "back")!;
    expect(go.points[0]!.y).not.toBe(back.points[0]!.y);
    expect(Math.abs(go.points[0]!.y - back.points[0]!.y)).toBe(10);
    // Labels go outside the pair.
    expect(go.labelSide!.y).toBe(-back.labelSide!.y);
  });

  it("reports wrong node kinds, operators and flags", () => {
    expect(errors(`diagram fmc-state\nstate s { start: true }\nagent x\n`)).toEqual([expect.stringContaining('"agent" belongs to block diagrams')]);
    expect(errors(`diagram fmc-block\nstate x\n`)).toEqual([expect.stringContaining("diagram fmc-state")]);
    expect(errors(`diagram fmc-state\nstate s { start: true }\nstate a\ns <- a\n`)).toEqual([expect.stringContaining('use "->", not "<-" (write a -> s)')]);
    expect(errors(`diagram fmc-state\nstate s { start: true }\nstate a human\n`)).toEqual([expect.stringContaining('"human" is not available')]);
  });

  it("warns without a start place and about invalid shapes", () => {
    expect(warnings(`diagram fmc-state\nstate a\n`)).toEqual([expect.stringContaining("No start state")]);
    expect(warnings(`diagram fmc-state\nstate s { start: true }\nstate a { shape: square }\n`)).toEqual([expect.stringContaining('Invalid shape "square"')]);
    expect(warnings(`diagram fmc-block\nagent a { shape: circle }\n`)).toEqual([expect.stringContaining('"shape" only applies')]);
    expect(warnings(`diagram fmc-block\nagent a { start: true }\n`)).toEqual([expect.stringContaining('"start" only applies')]);
  });

  it("lays out sub-states inside a state", () => {
    const src =
      `diagram fmc-state\nlayout {\n  idle run\n}\nstate idle { start: true }\n` +
      `state run "Run" { shape: circle\n  layout {\n    a b\n  }\n  state a { start: true }\n  state b\n  a -> b\n  b -> b\n}\nidle -> run\nb -> idle\n`;
    const { layout, routes } = routed(src);
    const run = layout.boxes.get("run")!;
    for (const id of ["a", "b"]) {
      const c = layout.boxes.get(id)!;
      expect(c.x).toBeGreaterThan(run.x);
      expect(c.x + c.w).toBeLessThan(run.x + run.w);
    }
    // Rounded box (not a circle), label on top centered; the loop stays inside the parent.
    expect(run.w).not.toBe(run.h);
    const loop = routes.find((r) => r.edge.from.id === "b" && r.edge.to.id === "b")!;
    expect(Math.max(...loop.points.map((p) => p.x))).toBeLessThan(run.x + run.w);
    expect(warnings(src)).toEqual([expect.stringContaining("drawn as a rounded box")]);
  });

  it("aligns circles within their whole cell, not just the circle", () => {
    const src =
      `diagram fmc-state\n${sizing}style state { shape: circle }\nlayout {\n  a .\n  b b\n}\n` +
      `state a { start: true }\nstate b { align: a left right }\na -> b\n`;
    const { layout } = routed(src);
    expect(compile(src).diagnostics).toEqual([]);
    expect(layout.boxes.get("b")!.x).toBe(layout.boxes.get("a")!.x);
  });

  it("centers a box on another node with align center / middle, keeping its size", () => {
    const base = (attrs: string) =>
      `diagram fmc-state\n${sizing}layout {\n  a . .\n  b b b\n}\nstate a { start: true }\nstate b { ${attrs} }\na -> b\n`;
    const { layout } = routed(base("align: a center"));
    const a = layout.boxes.get("a")!;
    const b = layout.boxes.get("b")!;
    expect(b.x + b.w / 2).toBe(a.x + a.w / 2);
    // Shrinks evenly to stay in its cell (starts at the cell's left edge).
    expect(b.x).toBe(0);
    expect(b.y).toBe(90);
    expect(compile(base("align-center: a")).diagnostics).toEqual([]);
    const circle = routed(base("align: a center; shape: circle")).layout.boxes.get("b")!;
    expect(circle.x + circle.w / 2).toBe(50);
    expect(circle.w).toBe(50);
  });

  it("moves into the empty cells beside it to center / middle on a taller or wider node", () => {
    // `a` sits in row 0 only; the cell below it is empty, so it can center on `run` (rows 0–1).
    const src =
      `diagram fmc-state\n${sizing}layout {\n  a run\n  . run\n  x .\n}\n` + `state a { start: true; align-middle: run }\nstate run\nstate x\na -> run\n`;
    expect(compile(src).diagnostics).toEqual([]);
    const { layout } = routed(src);
    const a = layout.boxes.get("a")!;
    const run = layout.boxes.get("run")!;
    expect(a.y + a.h / 2).toBe(run.y + run.h / 2);
    expect(a.h).toBe(50); // keeps its own size
    // A taken cell below stops it: `a` cannot reach the middle of `run` then.
    const blocked = src.replace("  . run\n", "  y run\n") + "state y\n";
    expect(warnings(blocked)).toEqual([expect.stringContaining('cannot center on "run"')]);
  });

  it("warns when the center lies outside the cell area", () => {
    const src = `diagram fmc-state\n${sizing}layout {\n  a b\n}\nstate a { start: true }\nstate b { align: a center }\na -> b\n`;
    expect(warnings(src)).toEqual([expect.stringContaining('cannot center on "a"')]);
  });

  it("keeps variant to block diagrams", () => {
    const msg = expect.stringContaining('"variant" (dashed outline: structure variance) only exists in block diagrams');
    expect(errors(`diagram fmc-state\nstate a variant { start: true }\n`)).toEqual([msg]);
    expect(errors(`diagram fmc-er\nentity a variant\n`)).toEqual([msg]);
    expect(errors(`diagram fmc-petri\nplace p variant\n`)).toEqual([msg]);
    expect(errors(`diagram fmc-block\nstorage s variant\n`)).toEqual([]);
    expect(errors(`diagram fmc-block\nagent a variant\n`)).toEqual(['Only storages can be variant ("a" is an agent)']);
  });

  it("still rejects self-loops in block diagrams", () => {
    expect(errors(`diagram fmc-block\nagent a\nstorage d\na -> a\n`)).toEqual([expect.stringContaining("to itself")]);
  });

  it("keeps state usable as an id in block diagrams", () => {
    const src = `diagram fmc-block\nlayout {\n  state end\n}\nagent state\nstorage end\nstate -> end\nstyle state { fill: #eee }\n`;
    expect(compile(src).diagnostics).toEqual([]);
    expect(render(src).svg).toContain('fill="#eee"');
  });

  it("formats and renders ASCII", () => {
    const src = `diagram fmc-state\nlayout {\n  s a\n}\nstate s "S" { start: true }\nstate a "A"\ns -> a\n`;
    expect(format(src).text).not.toBeNull();
    const text = renderAscii(src).text!;
    // Start state: `=` lines; others `-`.
    expect(text).toContain(".=");
    expect(text).toContain(".-");
  });
});
