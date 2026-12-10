import { describe, expect, it } from "vitest";
import { parse } from "../src/index.js";

const strip = (v: unknown): unknown =>
  JSON.parse(JSON.stringify(v, (k, x) => (k === "loc" || k === "idLoc" ? undefined : x)));

describe("parser", () => {
  it("parses header, nodes, flags and blocks", () => {
    const { ast, diagnostics } = parse(`diagram fmc-block "T"
agent a "Alpha" human stacked { fill: #fff; stroke-width: 2 }
storage s
`);
    expect(diagnostics).toEqual([]);
    expect(strip(ast)).toMatchObject({
      type: "fmc-block",
      title: "T",
      body: [
        {
          kind: "node",
          nodeKind: "agent",
          id: "a",
          label: "Alpha",
          flags: ["human", "stacked"],
          body: [
            { kind: "attr", key: "fill", values: ["#fff"] },
            { kind: "attr", key: "stroke-width", values: [2] },
          ],
        },
        { kind: "node", nodeKind: "storage", id: "s", label: null, flags: [] },
      ],
    });
  });

  it("parses the layout matrix with empty cells and comments", () => {
    const { ast } = parse(`diagram fmc-block
layout {
  a . b   // first row

  c c c
}
`);
    const layout = ast!.body[0] as any;
    expect(layout.rows.map((r: any) => r.cells.map((c: any) => c.id))).toEqual([
      ["a", null, "b"],
      ["c", "c", "c"],
    ]);
  });

  it.each(["->", "<-", "<->", "-o-", "-R>", "<R-"])("parses edge operator %s", (op) => {
    const { ast, diagnostics } = parse(`diagram fmc-block\na.bottom ${op} b "lbl" { stroke: red }\n`);
    expect(diagnostics).toEqual([]);
    expect(strip(ast!.body[0])).toEqual({
      kind: "edge",
      from: { id: "a", side: "bottom", offset: null },
      op,
      to: { id: "b", side: null, offset: null },
      label: "lbl",
      id: null,
      classes: [],
      classLocs: [],
      attrs: [{ kind: "attr", key: "stroke", values: ["red"] }],
    });
  });

  it("parses edges without spaces around the operator", () => {
    const { ast } = parse(`diagram fmc-block\na->b\nc-o-d\n`);
    expect(ast!.body.map((s: any) => s.op)).toEqual(["->", "-o-"]);
  });

  it("parses sizing and style", () => {
    const { ast } = parse(`diagram fmc-block
sizing { cell 100x50 gap 10 20 columns 80 120 padding 4 }
style agent { font: "Inter" 12 }
style db { fill: #eee }
`);
    expect(strip(ast!.body)).toEqual([
      {
        kind: "sizing",
        props: [
          { name: "cell", width: 100, height: 50 },
          { name: "gap", column: 10, row: 20 },
          { name: "columns", sizes: [80, 120] },
          { name: "padding", value: 4 },
        ],
      },
      { kind: "style", selector: "agent", attrs: [{ kind: "attr", key: "font", values: ["Inter", 12] }] },
      { kind: "style", selector: { id: "db" }, attrs: [{ kind: "attr", key: "fill", values: ["#eee"] }] },
    ]);
  });

  it("parses nested nodes", () => {
    const { ast } = parse(`diagram fmc-block
agent outer "Outer" {
  layout {
    inner
  }
  agent inner "Inner"
  inner -o- other
}
`);
    const outer = ast!.body[0] as any;
    expect(outer.body.map((s: any) => s.kind)).toEqual(["layout", "node", "edge"]);
  });

  it("reports syntax errors with location", () => {
    const { ast, diagnostics } = parse(`diagram fmc-block\na => b\n`);
    expect(ast).toBeNull();
    expect(diagnostics[0]!.message).toMatch(/edge operator/);
    expect(diagnostics[0]!.range!.start).toMatchObject({ line: 2, column: 3 });
  });

  it("separates attributes on one line with ; (like CSS)", () => {
    const ok = parse(`diagram fmc-block\nagent a {\n  fill: red; stroke: blue;\n  color: green\n}\na -o- b { label: left center; align: a }\n`);
    expect(ok.diagnostics).toEqual([]);
    expect((ok.ast!.body[0] as any).body.map((x: any) => x.key)).toEqual(["fill", "stroke", "color"]);
    expect((ok.ast!.body[1] as any).attrs.map((x: any) => x.values)).toEqual([["left", "center"], ["a"]]);

    const bad = parse(`diagram fmc-block\na -o- b { label: left center align: a }\n`);
    expect(bad.diagnostics[0]!.message).toBe('Missing ";" before the next attribute');
  });

  it("parses tables: verbatim cells, escaped pipes, blank lines", () => {
    const { ast, diagnostics } = parse(
      `diagram fmc-block\nstorage s {\n  table {\n    | a | b \\| c |\n\n    |---|--:|\n    | http://x | {y} |\n  }\n}\n`,
    );
    expect(diagnostics).toEqual([]);
    const table = (ast!.body[0] as any).body[0];
    expect(table.kind).toBe("table");
    expect(table.rows.map((r: any) => r.cells)).toEqual([["a", "b | c"], ["---", "--:"], ["http://x", "{y}"]]);
  });

  it("accepts -r> and <r- as -R> and <R-", () => {
    const { ast, diagnostics } = parse(`diagram fmc-block\na -r> b\na <r- b\n`);
    expect(diagnostics).toEqual([]);
    expect(ast!.body.map((s: any) => s.op)).toEqual(["-R>", "<R-"]);
  });

  it("parses ports with a position and qualified ids", () => {
    const { ast, diagnostics } = parse(`diagram fmc-block\na.bottom_25 -> s.b.top\ns.bottom_x -> b\n`);
    expect(diagnostics).toEqual([]);
    expect(ast!.body[0]).toMatchObject({ from: { id: "a", side: "bottom", offset: 25 }, to: { id: "s.b", side: "top", offset: null } });
    // `bottom_x` is not a port, so it is a child id.
    expect(ast!.body[1]).toMatchObject({ from: { id: "s.bottom_x", side: null } });
  });

  it("parses an edge name before the classes", () => {
    const { ast, diagnostics } = parse(`diagram fmc-block\na -R> b "ssh" #ssh .x { align: c }\n`);
    expect(diagnostics).toEqual([]);
    expect(ast!.body[0]).toMatchObject({ id: "ssh", classes: ["x"], attrs: [{ key: "align", values: ["c"] }] });
  });

  it.each(["left", "right", "top", "bottom"])("parses human %s", (side) => {
    const { ast } = parse(`diagram fmc-block\nagent a "A" human ${side} stacked\n`);
    expect(ast!.body[0]).toMatchObject({ flags: ["human", "stacked"], humanSide: side });
  });

  it("parses classes on nodes, edges and style selectors", () => {
    const { ast, diagnostics } = parse(
      `diagram fmc-block\nstyle .hot-path { stroke: red }\nagent a "A" human .hot-path stacked .x\na.bottom -> b "l" .hot-path { stroke-width: 2 }\n`,
    );
    expect(diagnostics).toEqual([]);
    expect(ast!.body[0]).toMatchObject({ kind: "style", selector: { class: "hot-path" } });
    expect(ast!.body[1]).toMatchObject({ flags: ["human", "stacked"], classes: ["hot-path", "x"] });
    expect(ast!.body[2]).toMatchObject({ from: { id: "a", side: "bottom" }, classes: ["hot-path"] });
  });

  it("rejects keywords as ids", () => {
    expect(parse(`diagram fmc-block\nagent layout\n`).ast).toBeNull();
  });
});
