import { describe as group, expect, it } from "vitest";
import { render } from "../src/index.js";
import { describe } from "../web/src/sourcemap.js";
import { addEdge, addInside, deleteNode, groupProblem, moveToScope, addLayout, addNode, applyEdits, edgeDecl, nodeDecl, readGrid, reverseEdge, setAlign, setAttr, setAttrs, setEdgeEnd, setEdgeOp, writeGrid, type Edit } from "../web/src/edit.js";

const map = (t: string) => describe(t).map!;
const run = (t: string, edits: (t: string) => Edit[]) => applyEdits(t, edits(t));

group("canvas editing: adding", () => {
  it("declares a node after its siblings and places it in the matrix", () => {
    const t = 'diagram fmc-block\nlayout {\n  a  b\n}\nagent a\nstorage b\na -> b\n';
    const m = map(t);
    const grid = readGrid(t, m.layouts[0]!);
    grid[0]!.push("c");
    const out = applyEdits(t, [...addNode(t, m, { kind: "agent", id: "c", label: "New", parent: null }), ...writeGrid(t, m.layouts[0]!, grid), ...addEdge(t, m, { from: "c", op: "-o-", to: "a" })]);
    expect(out).toBe('diagram fmc-block\nlayout {\n  a  b  c\n}\nagent a\nstorage b\nagent c "New"\na -> b\nc -o- a\n');
    expect(render(out).svg).toBeTruthy();
  });

  it("declares inside a compound node, and into an empty diagram", () => {
    const t = 'diagram fmc-block\nagent p {\n  agent q\n}\n';
    expect(run(t, (x) => addNode(x, map(x), { kind: "storage", id: "s", label: null, parent: "p" }))).toBe('diagram fmc-block\nagent p {\n  agent q\n  storage s\n}\n');
    const e = "diagram fmc-block\n";
    expect(run(e, (x) => addNode(x, map(x), { kind: "agent", id: "a", label: "A", parent: null }))).toBe('diagram fmc-block\nagent a "A"\n');
  });
});

group("canvas editing: edges", () => {
  const t = "diagram fmc-block\nagent a\nagent b\nstorage s\na -> s\nb <R- a\n";
  it("changes the operator, also on an edge written backwards", () => {
    expect(run(t, (x) => setEdgeOp(x, map(x).edges[0]!, "<->"))).toContain("a <-> s");
    // Model: a -R> b, written `b <R- a`. Making it a channel keeps the written order.
    expect(run(t, (x) => setEdgeOp(x, map(x).edges[1]!, "-o-"))).toContain("b -o- a");
    expect(run(t, (x) => setEdgeOp(x, map(x).edges[1]!, "-R>"))).toContain("b <R- a");
  });

  it("reverses an edge", () => {
    expect(run(t, (x) => reverseEdge(x, map(x).edges[0]!))).toContain("s -> a");
  });

  it("sets, moves and removes ports, and re-targets an end", () => {
    const a = run(t, (x) => setEdgeEnd(x, map(x).edges[0]!, 0, null, "bottom", 25));
    expect(a).toContain("a.bottom_25 -> s");
    const b = run(a, (x) => setEdgeEnd(x, map(x).edges[0]!, 1, null, "top", 50));
    expect(b).toContain("a.bottom_25 -> s.top");
    expect(run(b, (x) => setEdgeEnd(x, map(x).edges[0]!, 0, null, null, null))).toContain("a -> s.top");
    expect(run(t, (x) => setEdgeEnd(x, map(x).edges[0]!, 0, "b", "right", null))).toContain("b.right -> s");
  });

  it("sets a route through the edge's attributes", () => {
    expect(run(t, (x) => setAttr(x, edgeDecl(map(x).edges[0]!), "route-y", "a s"))).toContain("a -> s { route-y: a s }");
  });
});

group("canvas editing: alignment", () => {
  it("replaces every align attribute with one, and removes them all", () => {
    const t = "diagram fmc-block\nagent a { align-top: b; fill: #fff; align-bottom: b }\nagent b\n";
    const node = () => map(t).nodes.find((n) => n.id === "a")!;
    expect(applyEdits(t, setAlign(t, node(), "b middle"))).toContain("agent a { align: b middle; fill: #fff }");
    expect(applyEdits(t, setAlign(t, node(), null))).toContain("agent a { fill: #fff }");
    const only = "diagram fmc-block\nagent a { align: b top }\nagent b\n";
    expect(applyEdits(only, setAlign(only, map(only).nodes[0]!, null))).toContain("agent a\n");
    const none = "diagram fmc-block\nagent a\nagent b\n";
    expect(applyEdits(none, setAlign(none, map(none).nodes[0]!, "b top"))).toContain("agent a { align: b top }");
  });
});

group("canvas editing: new layout matrix", () => {
  it("adds one after the diagram line, or first in a node's block", () => {
    const t = 'diagram fmc-block ""\nagent a\nstorage s\na -> s\n';
    const out = applyEdits(t, addLayout(t, map(t), null, [["a", ".", "s"]]));
    expect(out).toBe('diagram fmc-block ""\nlayout {\n  a  .  s\n}\nagent a\nstorage s\na -> s\n');
    expect(render(out).diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const n = "diagram fmc-block\nagent c { agent d\n  agent e }\n";
    const nested = applyEdits(n, addLayout(n, map(n), "c", [["d"], ["e"]]));
    expect(nested).toBe("diagram fmc-block\nagent c {\n  layout {\n    d\n    e\n  }\n  agent d\n  agent e }\n");
    expect(render(nested).diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  });
});

group("canvas editing: size", () => {
  const node = (t: string) => nodeDecl(map(t).nodes[0]!);
  it("sets width and height in one block, and removes both", () => {
    const t = 'diagram fmc-block\nagent a "A"\n';
    const both = applyEdits(t, setAttrs(t, node(t), [["min-width", "160"], ["min-height", "b"]]));
    expect(both).toContain('agent a "A" { min-width: 160; min-height: b }');
    const changed = applyEdits(both, setAttrs(both, node(both), [["min-width", "200"], ["min-height", "90"]]));
    expect(changed).toContain('agent a "A" { min-width: 200; min-height: 90 }');
    expect(applyEdits(both, setAttrs(both, node(both), [["min-width", null], ["min-height", null]]))).toContain('agent a "A"\n');
    const one = 'diagram fmc-block\nagent a "A" { fill: #fff }\n';
    expect(applyEdits(one, setAttrs(one, node(one), [["min-width", "120"], ["min-height", "60"]]))).toContain("{ fill: #fff; min-width: 120; min-height: 60 }");
  });
});

group("geometry", () => {
  it("gives every scope's tracks, matching the boxes of the nodes in them", () => {
    const r = render("diagram fmc-block\nlayout {\n  a  .  b\n  .  c  .\n}\nagent a\nagent b\nagent c\n");
    const g = r.layout!.grids.get(null)!;
    expect(g.x).toHaveLength(3);
    expect(g.y).toHaveLength(2);
    const c = r.layout!.boxes.get("c")!;
    expect(c.x).toBeGreaterThanOrEqual(g.x[1]!);
    expect(c.x + c.w).toBeLessThanOrEqual(g.x[1]! + g.w[1]! + 0.01);
    expect(c.y).toBeGreaterThanOrEqual(g.y[1]!);
    expect(r.routes).toEqual([]);
    const e = render("diagram fmc-block\nagent a\nstorage s\na -> s\n");
    expect(e.routes[0]!.index).toBe(0);
    expect(e.routes[0]!.points.length).toBeGreaterThanOrEqual(2);
  });
});

group("canvas geometry helpers", async () => {
  const { trackAt, nearestSide, sidePoint } = await import("../web/src/canvasedit.js");
  it("finds the track at a position, gaps split halfway", () => {
    const starts = [0, 120, 240];
    const sizes = [100, 100, 100];
    expect(trackAt(starts, sizes, 20, 50)).toBe(0);
    expect(trackAt(starts, sizes, 20, 109)).toBe(0);
    expect(trackAt(starts, sizes, 20, 111)).toBe(1);
    expect(trackAt(starts, sizes, 20, -11)).toBe(-1);
    expect(trackAt(starts, sizes, 20, 400)).toBe(3);
  });

  it("finds the nearest side and the percentage along it", () => {
    const b = { x: 0, y: 0, w: 200, h: 100 };
    expect(nearestSide(b, { x: 50, y: 98 })).toEqual({ side: "bottom", t: 25 });
    expect(nearestSide(b, { x: 197, y: 75 })).toEqual({ side: "right", t: 75 });
    expect(sidePoint(b, "bottom", 25)).toEqual({ x: 50, y: 100 });
  });
});

group("canvas editing: groups", () => {
  const errors = (t: string) => render(t).diagnostics.filter((d) => d.severity === "error").map((d) => d.message);
  const add = (t: string, parent: string, kind = "agent") => {
    const r = addInside(t, map(t), parent, kind);
    if (typeof r === "string") throw new Error(r);
    const out = applyEdits(t, r.edits);
    expect(errors(out)).toEqual([]);
    return out;
  };
  const move = (t: string, id: string, target: string | null, at: [number, number] | null = null) => {
    const r = moveToScope(t, map(t), id, target, at);
    if (typeof r === "string") throw new Error(r);
    const out = applyEdits(t, r);
    expect(errors(out)).toEqual([]);
    return out;
  };
  const HEAD = "diagram fmc-block\n";

  it("turns a node into a group, whatever its block looks like", () => {
    const inner = "  layout {\n    agent1\n  }\n  agent agent1\n}\n";
    expect(add(`${HEAD}agent a "A" // note\n`, "a")).toBe(`${HEAD}agent a "A" {\n${inner.slice(0, -1)} // note\n`);
    expect(add(`${HEAD}agent a "A" { fill: #fff; stroke: red }\n`, "a")).toBe(`${HEAD}agent a "A" {\n  fill: #fff; stroke: red\n${inner}`);
    expect(add(`${HEAD}agent a {\n  fill: #fff\n}\n`, "a")).toBe(`${HEAD}agent a {\n  fill: #fff\n${inner}`);
    expect(add(`${HEAD}agent a { }\n`, "a")).toBe(`${HEAD}agent a {\n${inner}`);
  });

  it("adds to a group: a free cell, else a new row; without a matrix only the declaration", () => {
    const one = add(`${HEAD}agent a\n`, "a");
    const two = add(one, "a", "storage");
    expect(two).toContain("  layout {\n    agent1\n    storage1\n  }\n  agent agent1\n  storage storage1\n}");
    expect(add(`${HEAD}agent a {\n  agent b\n}\n`, "a")).toBe(`${HEAD}agent a {\n  agent b\n  agent agent1\n}\n`);
    expect(add(`${HEAD}agent a { agent b }\n`, "a")).toBe(`${HEAD}agent a {\n  agent b\n  agent agent1\n}\n`);
  });

  const G = `${HEAD}layout {\n  g  c\n}\nagent g "G" {\n  layout {\n    a\n    s\n  }\n  agent a "A" {\n    align: s left\n    fill: #fff\n  }\n  storage s\n}\nagent c\na -> s\nc -> s\n`;
  it("moves nodes out of and into a group, with their edges", () => {
    const out = move(G, "a", null);
    expect(out).toBe(`${HEAD}layout {\n  g  c  a\n}\nagent g "G" {\n  layout {\n    .\n    s\n  }\n  storage s\n}\nagent c\nagent a "A" {\n  fill: #fff\n}\na -> s\nc -> s\n`);
    const back = move(out, "a", "g");
    expect(back).toContain('  layout {\n    a\n    s\n  }\n  storage s\n  agent a "A" {\n    fill: #fff\n  }\n}\nagent c\na -> s');
    expect(move(G, "c", "g", [0, 1])).toContain("    a  c\n    s  .\n");
    expect(move(G, "c", "g", [-1, 0])).toContain("    c\n    a\n    s\n");
    // Into a plain node: it becomes a group.
    expect(move(G, "s", "c")).toContain("agent c {\n  layout {\n    s\n  }\n  storage s\n}\n");
  });

  it("makes a group that lost its last node a plain node", () => {
    const t = `${HEAD}agent g "G" {\n  layout {\n    a\n  }\n  agent a\n}\nstorage s\na -> s\n`;
    expect(applyEdits(t, deleteNode(t, map(t), "a"))).toBe(`${HEAD}agent g "G"\nstorage s\n`);
    expect(move(t, "a", null)).toBe(`${HEAD}agent g "G"\nstorage s\nagent a\na -> s\n`);
    const styled = t.replace("  layout", "  fill: #fff\n  layout");
    expect(applyEdits(styled, deleteNode(styled, map(styled), "a"))).toBe(`${HEAD}agent g "G" {\n  fill: #fff\n}\nstorage s\n`);
    const inline = `${HEAD}agent g { agent a }\nagent b\n`;
    expect(move(inline, "a", null)).toBe(`${HEAD}agent g\nagent b\nagent a\n`);
    expect(move(inline, "a", "b")).toContain("agent g\nagent b {\n");
  });

  it("refuses where nodes can't be nested", () => {
    const why = (t: string, id: string) => groupProblem(t, map(t), id);
    expect(why(`${HEAD}storage s {\n  table {\n    | x |\n  }\n}\n`, "s")).toMatch(/table/);
    expect(why(`${HEAD}agent a\nagent b\nchannel c\na -- c\nb -- c\n`, "c")).toMatch(/channel/);
    expect(why('diagram fmc-petri\ntransition t "1" "2"\n', "t")).toMatch(/sequence/);
    expect(why("diagram fmc-petri\nplace p marked\n", "p")).toMatch(/marked/);
    const tpl = `${HEAD}template x() {\n  layout {\n    a\n  }\n  agent a\n}\nagent n { use x() }\n`;
    expect(why(tpl, "n")).toMatch(/template/);
    expect(why(tpl, "n.a")).toMatch(/template/);
    expect(moveToScope(tpl, map(tpl), "n.a", null)).toMatch(/template/);
    expect(moveToScope(G, map(G), "g", "s")).toMatch(/inside/);
    expect(moveToScope(G, map(G), "a", null, [0, 1])).toMatch(/taken/);
  });
});
