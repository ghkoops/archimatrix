import { describe as group, expect, it } from "vitest";
import { parse } from "../src/index.js";
import {
  addClass,
  attrValue,
  setFlag,
  removeClass,
  applyEdits,
  cellsOf,
  deleteNode,
  duplicateNode,
  layoutOf,
  moveInGrid,
  resizeInGrid,
  readGrid,
  setAttr,
  setLabel,
  trimGrid,
  writeGrid,
  stripTrailing,
} from "../web/src/edit.js";
import { describe } from "../web/src/sourcemap.js";

const SRC = `diagram fmc-block "T"
layout {
  a1  .  s1
  a2  .  s2
}
agent a1 "A"
agent a2
storage s1 "S" { fill: #eee }
storage s2 "S2" {
  stroke: red
}
a1 <- s1 "read"
a2 -> s2
style s1 { color: blue }
`;

const map = (text: string) => describe(text).map!;
const node = (text: string, id: string) => map(text).nodes.find((n) => n.id === id)!;
const decl = (text: string, id: string) => {
  const n = node(text, id);
  return { from: n.idEnd, end: n.end, attrs: n.attrs };
};
const parses = (text: string) => expect(parse(text).diagnostics.filter((d) => d.severity === "error")).toEqual([]);

group("context menu edits", () => {
  it("sets, replaces and removes a label", () => {
    const n = node(SRC, "a2");
    const added = applyEdits(SRC, setLabel(SRC, n.idEnd, 'Say "hi"'));
    expect(added).toContain('agent a2 "Say \\"hi\\""\n');
    parses(added);
    const replaced = applyEdits(SRC, setLabel(SRC, node(SRC, "a1").idEnd, "B\\nC"));
    expect(replaced).toContain('agent a1 "B\\nC"\n');
    const removed = applyEdits(SRC, setLabel(SRC, node(SRC, "a1").idEnd, null));
    expect(removed).toContain("agent a1\n");
    const empty = applyEdits(SRC, setLabel(SRC, node(SRC, "a2").idEnd, ""));
    expect(empty).toContain('agent a2 ""\n');
    parses(empty);
  });

  it("sets attributes inline, in a block, and in a new block; removes them", () => {
    expect(applyEdits(SRC, setAttr(SRC, decl(SRC, "s1"), "fill", "#abc"))).toContain('storage s1 "S" { fill: #abc }');
    expect(applyEdits(SRC, setAttr(SRC, decl(SRC, "s1"), "stroke", "red"))).toContain('storage s1 "S" { fill: #eee; stroke: red }');
    expect(applyEdits(SRC, setAttr(SRC, decl(SRC, "a1"), "fill", "#fff"))).toContain('agent a1 "A" { fill: #fff }');
    expect(applyEdits(SRC, setAttr(SRC, decl(SRC, "s2"), "fill", "#fff"))).toContain('storage s2 "S2" {\n  stroke: red\n  fill: #fff\n}');
    // Removing the only attribute drops the block.
    expect(applyEdits(SRC, setAttr(SRC, decl(SRC, "s1"), "fill", null))).toContain('storage s1 "S"\n');
    expect(applyEdits(SRC, setAttr(SRC, decl(SRC, "s2"), "stroke", null))).toContain('storage s2 "S2"\na1');
    // Edges: the block follows the label.
    const e = map(SRC).edges[0]!;
    const out = applyEdits(SRC, setAttr(SRC, { from: e.after, end: e.end, attrs: e.attrs }, "stroke", "red"));
    expect(out).toContain('a1 <- s1 "read" { stroke: red }');
    parses(out);
  });

  it("puts an arc condition after an inline node's port", () => {
    const src = `diagram fmc-petri\n(p).bottom -> [t "T"].top\n`;
    const out = applyEdits(src, setLabel(src, map(src).edges[0]!.after, "3"));
    expect(out).toBe(`diagram fmc-petri\n(p).bottom -> [t "T"].top "3"\n`);
    parses(out);
  });

  it("moves a node in its layout matrix, swaps single cells, grows the matrix", () => {
    const m = map(SRC);
    const { layout } = layoutOf(m, node(SRC, "s1"))!;
    const grid = readGrid(SRC, layout);
    expect(grid).toEqual([
      ["a1", ".", "s1"],
      ["a2", ".", "s2"],
    ]);
    const moved = moveInGrid(grid, cellsOf(layout, "s1"), "s1", [0, 1]);
    expect(moved).toEqual([
      ["a1", "s1", "."],
      ["a2", ".", "s2"],
    ]);
    expect(moveInGrid(grid, cellsOf(layout, "s1"), "s1", [1, 2])).toEqual([
      ["a1", ".", "s2"],
      ["a2", ".", "s1"],
    ]);
    const grown = moveInGrid(grid, cellsOf(layout, "s1"), "s1", [2, 3]) as string[][];
    const text = applyEdits(SRC, writeGrid(SRC, layout, trimGrid(grown, 2, 3)));
    expect(text).toContain("layout {\n  a1  .  .   .\n  a2  .  s2  .\n  .   .  .   s1\n}");
    parses(text);
    // Moving back trims what was added.
    expect(trimGrid(moveInGrid(grown, [[2, 3]], "s1", [0, 2]) as string[][], 2, 3)).toEqual(grid);
  });

  it("resizes a node: grows over empty cells, shrinks, refuses taken cells", () => {
    const { layout } = layoutOf(map(SRC), node(SRC, "s1"))!;
    const grid = readGrid(SRC, layout);
    const grown = resizeInGrid(grid, cellsOf(layout, "s1"), "s1", [0, 1], [0, 2]) as string[][];
    expect(grown).toEqual([
      ["a1", "s1", "s1"],
      ["a2", ".", "s2"],
    ]);
    // Shrink back to the right cell (corners in any order).
    const g2 = [
      ["a1", "s1", "s1"],
      ["a2", ".", "s2"],
    ];
    expect(
      resizeInGrid(
        g2,
        [
          [0, 1],
          [0, 2],
        ],
        "s1",
        [0, 2],
        [0, 2],
      ),
    ).toEqual(grid);
    // Down into a new row.
    // Down into a new row: the grid grows.
    expect(resizeInGrid(grid, cellsOf(layout, "s1"), "s1", [0, 1], [2, 1])).toEqual([
      ["a1", "s1", "."],
      ["a2", "s1", "s2"],
      [".", "s1", "."],
    ]);
    expect(resizeInGrid(grid, cellsOf(layout, "s1"), "s1", [0, 2], [1, 2])).toBe('The cell is taken by "s2"');
    const text = applyEdits(SRC, writeGrid(SRC, layout, grown));
    expect(text).toContain("layout {\n  a1  s1  s1\n  a2  .   s2\n}");
    parses(text);
  });

  it("refuses a cell taken by a spanning node", () => {
    const src = SRC.replace("a1  .  s1", "a1  a1  s1");
    const { layout } = layoutOf(map(src), node(src, "s1"))!;
    expect(moveInGrid(readGrid(src, layout), cellsOf(layout, "s1"), "s1", [0, 1])).toBe('The cell is taken by "a1"');
  });

  it("deletes a node with its edges, layout cell and style rule", () => {
    const out = applyEdits(SRC, deleteNode(SRC, map(SRC), "s1"));
    expect(out).not.toMatch(/\bs1\b/);
    expect(out).toContain("layout {\n  a1  .  .\n  a2  .  s2\n}");
    parses(out);
  });

  it("duplicates a node into a free cell with a fresh id", () => {
    const dup = duplicateNode(SRC, map(SRC), "a1")!;
    expect(dup.id).toBe("a3");
    const out = applyEdits(SRC, dup.edits);
    expect(out).toContain('agent a1 "A"\nagent a3 "A"\n');
    expect(out).toContain("layout {\n  a1  a3  s1\n  a2  .   s2\n}");
    parses(out);
  });

  it("duplicates a compound node with fresh ids inside", () => {
    const src = `diagram fmc-block "T"
layout {
  b
}
agent b "B" {
  layout {
    w  q
  }
  agent w "W" { fill: #abcdef }
  storage q "Q"
  w -> q #wq
}
`;
    const dup = duplicateNode(src, map(src), "b")!;
    const out = applyEdits(src, dup.edits);
    expect(out).toContain('agent b_2 "B" {\n  layout {\n    w_2  q_2\n  }\n  agent w_2 "W" { fill: #abcdef }\n  storage q_2 "Q"\n  w_2 -> q_2 #wq_2\n}');
    expect(out).toContain("layout {\n  b  b_2\n}");
    parses(out);
    expect(describe(out).map!.nodes.map((n) => n.id)).toEqual(expect.arrayContaining(["b_2", "w_2", "q_2"]));
  });
});

group("lanes in the diagram's layout", () => {
  const LANES = `diagram fmc-petri
layout {
  a  .  b
}
lane l "L" {
  place a
}
lane m "M" {
  transition b
}
`;

  it("places a lane's node in the diagram's layout", () => {
    expect(node(LANES, "a").layoutOwner).toBeNull();
    const where = layoutOf(map(LANES), node(LANES, "a"))!;
    expect(where.placed).toBe(true);
    expect(where.layout.owner).toBeNull();
  });

  it("duplicates a lane's node into the lane and a free cell of the diagram's layout", () => {
    const dup = duplicateNode(LANES, map(LANES), "a")!;
    const out = applyEdits(LANES, dup.edits);
    expect(out).toContain(`lane l "L" {\n  place a\n  place ${dup.id}\n}`);
    expect(out).toContain(`layout {\n  a  ${dup.id}  b\n}`);
    parses(out);
  });
});

group("stripTrailing", () => {
  it("removes whitespace at line ends, keeping what is before `keep` and mapping offsets", () => {
    const text = "a  \nb \t\n  \nc";
    const out = stripTrailing(text);
    expect(out.text).toBe("a\nb\n\nc");
    expect(out.map(text.indexOf("b"))).toBe(2);
    expect(out.map(text.indexOf("c"))).toBe(5);
    const kept = stripTrailing(text, 2);
    expect(kept.text).toBe("a \nb\n\nc");
    expect(kept.map(2)).toBe(2);
  });
});

group("compact sequence rows", () => {
  it("finds each label string and its own block; the last block is the node's", () => {
    const src = `diagram fmc-petri "x"\ntransition t "A" { icon: x } () "B" "C" { fill: red }\n`;
    const n = describe(src).map!.nodes.find((x) => x.id === "t")!;
    expect(n.labels.map((l) => l.raw)).toEqual(["A", "B", "C"]);
    expect(n.labels[0]!.block && src.slice(n.labels[0]!.block.open, n.labels[0]!.block.close + 1)).toBe("{ icon: x }");
    expect(n.labels[1]!.block).toBeNull();
    expect(n.labels[2]!.block).toBeNull();
    expect(n.labelAttrs[0]!.map((a) => a.key)).toEqual(["icon"]);
  });

  it("adds, changes and removes a row's icon", () => {
    const src = `diagram fmc-petri "x"\ntransition t "A" "B"\n`;
    const map = () => describe(cur).map!.nodes.find((x) => x.id === "t")!;
    let cur = src;
    const set = (i: number, v: string | null) => {
      const n = map();
      const l = n.labels[i]!;
      const decl = l.block ? { from: l.end, end: l.block.close + 1, attrs: n.labelAttrs[i] ?? [] } : { from: l.end, end: l.end, attrs: [] };
      cur = applyEdits(cur, setAttr(cur, decl, "icon", v));
    };
    set(0, "cloud");
    expect(cur).toContain(`"A" { icon: cloud } "B"`);
    set(0, "database");
    expect(cur).toContain(`"A" { icon: database } "B"`);
    set(0, null);
    expect(cur).toBe(src);
  });
});

group("matrix rows / columns added with +", () => {
  it("moves into an added row above and column on the left; unused ones are dropped", async () => {
    const { padGrid, unpadGrid, moveInGrid } = await import("../web/src/edit.js");
    const g = [
      ["a", "b"],
      [".", "c"],
    ];
    const pad = { top: 1, left: 1, bottom: 1, right: 1 };
    const p = padGrid(g, pad);
    expect(p).toEqual([
      [".", ".", ".", "."],
      [".", "a", "b", "."],
      [".", ".", "c", "."],
      [".", ".", ".", "."],
    ]);
    // c (at 1,1 → padded 2,2) moves to the new top-left corner.
    const moved = moveInGrid(p, [[2, 2]], "c", [0, 0]) as string[][];
    expect(unpadGrid(moved, pad, 2, 2)).toEqual([
      ["c", ".", "."],
      [".", "a", "b"],
    ]);
    // Moved into the original area: the added rows / columns go again.
    const back = moveInGrid(p, [[2, 2]], "c", [2, 1]) as string[][];
    expect(unpadGrid(back, pad, 2, 2)).toEqual([
      ["a", "b"],
      ["c", "."],
    ]);
  });

  it("keeps empty leading rows / columns that were already there", async () => {
    const { padGrid, unpadGrid } = await import("../web/src/edit.js");
    const g = [
      [".", "."],
      [".", "a"],
    ];
    const pad = { top: 1, left: 0, bottom: 0, right: 0 };
    expect(unpadGrid(padGrid(g, pad), pad, 2, 2)).toEqual(g);
  });
});

group("setAttr removal", () => {
  it("removing the first of two inline attributes leaves no double space", () => {
    const t = `diagram fmc-petri "R"\ntransition u "second" { align-top: t; min-width: t }\n`;
    const n = map(t).nodes.find((x) => x.id === "u")!;
    const d = { from: n.idEnd, end: n.end, attrs: n.attrs };
    expect(applyEdits(t, setAttr(t, d, "align-top", null))).toContain(`"second" { min-width: t }`);
    expect(applyEdits(t, setAttr(t, d, "min-width", null))).toContain(`"second" { align-top: t }`);
  });
});

group("classes", () => {
  const add = (t: string, id: string, name: string) => {
    const n = map(t).nodes.find((x) => x.id === id)!;
    return applyEdits(t, addClass(t, { from: n.idEnd, end: n.end, classes: n.classes }, name));
  };
  it("adds after the last class, before the own block, or at the end", () => {
    expect(add(`diagram fmc-petri "x"\ntransition t "T" .a { fill: red }\n`, "t", "b")).toContain(`transition t "T" .a .b { fill: red }`);
    expect(add(`diagram fmc-petri "x"\ntransition t "T" { fill: red }\n`, "t", "b")).toContain(`transition t "T" .b { fill: red }`);
    expect(add(`diagram fmc-petri "x"\nplace p marked\n`, "p", "b")).toContain(`place p marked .b\n`);
    // Compact sequence: a row's block stays the row's; the class goes before the node's own block.
    const seq = add(`diagram fmc-petri "x"\ntransition t "A" { icon: cloud } "B" { fill: red }\n`, "t", "c");
    expect(seq).toContain(`"A" { icon: cloud } "B" .c { fill: red }`);
    // Inline node: inside the brackets.
    expect(add(`diagram fmc-petri "x"\nplace p\np -> [t "T"]\n`, "t", "c")).toContain(`p -> [t "T" .c]`);
  });
  it("removes a class with its space; the result still parses the same", () => {
    const t = `diagram fmc-petri "x"\nstyle .a { fill: red }\nstyle .b { fill: blue }\ntransition t "T" .a .b { stroke: red }\n`;
    const n = map(t).nodes.find((x) => x.id === "t")!;
    const out = applyEdits(t, removeClass(t, n.classes[0]!));
    expect(out).toContain(`transition t "T" .b { stroke: red }`);
    expect(map(out).nodes.find((x) => x.id === "t")!.classes.map((c) => c.name)).toEqual(["b"]);
  });
});

group("flags", () => {
  const toggle = (t: string, id: string, flag: string, on: boolean) => {
    const n = map(t).nodes.find((x) => x.id === id)!;
    return applyEdits(t, setFlag(t, { from: n.idEnd, end: n.end }, flag, on));
  };
  it("adds after the labels and flags, before classes and the own block", () => {
    expect(toggle(`diagram fmc-petri "x"\nplace p "idle" .c { capacity: 2 }\n`, "p", "marked", true)).toContain(`place p "idle" marked .c { capacity: 2 }`);
    expect(toggle(`diagram fmc-petri "x"\nplace p\n`, "p", "marked", true)).toContain(`place p marked\n`);
    expect(toggle(`diagram fmc-block "x"\nagent a "A" human left { fill: red }\n`, "a", "stacked", true)).toContain(`agent a "A" human left stacked { fill: red }`);
    expect(toggle(`diagram fmc-petri "x"\ntransition t "A" { icon: cloud } "B" { fill: red }\n`, "t", "stacked", true)).toContain(`"B" stacked { fill: red }`);
    expect(toggle(`diagram fmc-petri "x"\nplace q\nq -> (p "P")\n`, "p", "marked", true)).toContain(`(p "P" marked)`);
  });
  it("removes a flag (human with its side); stack and return exclude each other", () => {
    expect(toggle(`diagram fmc-block "x"\nagent a "A" human left stacked\n`, "a", "human", false)).toContain(`agent a "A" stacked\n`);
    expect(toggle(`diagram fmc-petri "x"\nplace p "idle" marked stack\n`, "p", "return", true)).toContain(`place p "idle" marked return\n`);
    // A flag word inside a label is not a flag.
    expect(toggle(`diagram fmc-petri "x"\nplace p "marked"\n`, "p", "marked", false)).toContain(`place p "marked"\n`);
  });
});

group("attrValue", () => {
  it("leaves out the separating ;", () => {
    const t = `diagram fmc-petri "x"\ntransition u "second" { align-top: t; min-width: t }\n`;
    const n = map(t).nodes.find((x) => x.id === "u")!;
    expect(n.attrs.map((a) => attrValue(t, a))).toEqual(["t", "t"]);
  });
});
