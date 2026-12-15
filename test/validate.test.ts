import { describe, expect, it } from "vitest";
import { compile } from "../src/index.js";

const errors = (src: string) =>
  compile(`diagram fmc-block\n${src}`).diagnostics.filter((d) => d.severity === "error").map((d) => d.message);

describe("validation", () => {
  it("accepts a valid diagram", () => {
    expect(errors(`agent a\nagent b\nstorage s\na -> s\na <- s\na <-> s\na -o- b\na -R> b\n`)).toEqual([]);
  });

  it("expands templates with scoped ids and parameters", () => {
    const tpl = `template box(title, kind = "Worker") {\n  layout {\n    w\n  }\n  agent w "{title}: {kind} {other}"\n  w -o- outside #link { align: w }\n}\nagent outside\n`;
    const { model, diagnostics } = compile(
      `diagram fmc-block\nlayout {\n  a b outside\n}\n${tpl}agent a { use box("A") }\nagent b { use box("B", "Server") }\na.w -o- b.w\nstyle a.w { fill: red }\n`,
    );
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(model!.nodes.get("a.w")!.label).toBe("A: Worker {other}");
    expect(model!.nodes.get("b.w")!.label).toBe("B: Server {other}");
    expect(model!.nodes.get("a.w")!.parent!.id).toBe("a");
    expect(model!.nodes.get("a")!.layout!.rows[0]!.cells[0]!.id).toBe("a.w");
    expect(model!.edges[0]!.attrs[0]!.values).toEqual(["a.w"]);
    // Edges inside: local ids renamed, outer ids kept; edge names scoped too.
    expect(model!.edges.map((e) => [e.from.id, e.to.id, e.id])).toEqual([
      ["a.w", "outside", "a.link"],
      ["b.w", "outside", "b.link"],
      ["a.w", "b.w", null],
    ]);
  });

  it("reports template errors", () => {
    const tpl = `template t(x) {\n  agent c "{x}"\n}\n`;
    expect(errors(`${tpl}agent a { use nope("1") }\n`)).toEqual([expect.stringMatching(/Unknown template "nope"/)]);
    expect(errors(`${tpl}agent a { use t() }\n`)).toEqual([expect.stringMatching(/Missing argument "x"/)]);
    expect(errors(`${tpl}agent a { use t("1", "2") }\n`)).toEqual([expect.stringMatching(/takes 1 argument/)]);
    expect(errors(`template r() {\n  agent c { use r() }\n}\nagent a { use r() }\n`)).toEqual([expect.stringMatching(/uses itself/)]);
    expect(errors(`${tpl}${tpl}`)).toEqual([expect.stringMatching(/Duplicate template "t"/)]);
  });

  it("reads the title block: raw values, defaults, position, frame", () => {
    const { model, diagnostics } = compile(
      `diagram fmc-block "Overview"\nagent a\ntitleblock {\n  project: Fleet   Management // comment\n  date: 2026-12-09; version: 1.10\n  description: "Quoted; with semicolon"\n  position: top left\n  frame: off\n  colour: red\n}\n`,
    );
    expect(model!.titleBlock).toEqual({
      fields: { project: "Fleet Management", date: "2026-12-09", version: "1.10", description: "Quoted; with semicolon", diagram: "Overview" },
      vertical: "top",
      horizontal: "left",
      frame: false,
    });
    expect(diagnostics.map((d) => d.message)).toEqual([expect.stringMatching(/Unknown title block field "colour"/)]);
    expect(errors(`agent a\ntitleblock {\n  project: x\n}\ntitleblock {\n  project: y\n}\n`)).toEqual([
      expect.stringMatching(/Duplicate title block/),
    ]);
  });

  it("checks tables", () => {
    expect(errors(`storage s {\n  table {\n    | a | b |\n    |:--|--:|\n    | 1 |\n  }\n}\n`)).toEqual([]);
    expect(errors(`agent a {\n  table {\n    | a |\n  }\n}\n`)).toEqual([expect.stringMatching(/Only storages can have a table/)]);
    expect(errors(`storage s {\n  table {\n    | a |\n    | b |\n    |---|\n  }\n}\n`)).toEqual([
      expect.stringMatching(/separator line .* may only follow the first row/),
    ]);
    expect(errors(`storage s {\n  storage c\n  table {\n    | a |\n  }\n}\n`)).toEqual([expect.stringMatching(/cannot have a table/)]);
    const { model } = compile(`diagram fmc-block\nstorage s {\n  table {\n    | a | b |\n    |:--|-:|\n    | 1 |\n  }\n}\n`);
    expect(model!.nodes.get("s")!.table).toMatchObject({ header: ["a", "b"], align: ["left", "right"], rows: [["1", ""]], columns: 2 });
  });

  it("checks edge names and align references", () => {
    const base = `agent a\nagent b\nagent c\n`;
    expect(errors(`${base}a -o- b #ab\nb -o- c { align: ab }\na -o- c { align: b }\n`)).toEqual([]);
    expect(errors(`${base}a -o- b #a\n`)).toEqual([expect.stringMatching(/Duplicate id "a"/)]);
    expect(errors(`${base}a -o- b { align: nope }\n`)).toEqual([expect.stringMatching(/Unknown id "nope" in align/)]);
    expect(errors(`${base}a -o- b #x { align: y }\nb -o- c #y { align: x }\n`)).toEqual([
      expect.stringMatching(/Circular align/),
      expect.stringMatching(/Circular align/),
    ]);
  });

  it("checks the gap form of edge align (align: <node> <node>)", () => {
    const base = `agent a
agent b
agent c
`;
    const all = (src: string) => compile(`diagram fmc-block\n${base}${src}`).diagnostics.map((d) => d.message);
    expect(all(`a -o- b { align: a c }\n`)).toEqual([]);
    expect(errors(`${base}a -o- b { align: a nope }\n`)).toEqual([expect.stringMatching(/Unknown node "nope" in align/)]);
    expect(errors(`${base}a -o- b #ab\nb -o- c { align: a ab }\n`)).toEqual([expect.stringMatching(/Unknown node "ab" in align \(the gap form takes two nodes/)]);
    expect(errors(`${base}a -o- b { align: a a }\n`)).toEqual([expect.stringMatching(/two different nodes/)]);
    expect(errors(`${base}a -o- b { align: a b c }\n`)).toEqual([expect.stringMatching(/takes an id, or two nodes/)]);
    // Nodes still check their sides.
    expect(compile(`diagram fmc-block\n${base}agent d { align: a c }\n`).diagnostics.map((d) => d.message)).toContainEqual(
      expect.stringMatching(/Invalid side "c" in align/),
    );
  });

  it("warns about node-only attributes on edges", () => {
    const { diagnostics } = compile(`diagram fmc-block\nagent a\nagent b\na -o- b { align-right: b }\n`);
    expect(diagnostics.map((d) => d.message)).toEqual([expect.stringMatching(/"align-right" has no effect on edges/)]);
  });

  it("checks port positions", () => {
    expect(errors(`agent a\nagent b\na.bottom_0 -o- b.top_100\n`)).toEqual([]);
    expect(errors(`agent a\nagent b\na.bottom_120 -o- b\n`)).toEqual([expect.stringMatching(/Port position must be 0–100/)]);
  });

  it("requires access edges between agent and storage", () => {
    expect(errors(`agent a\nagent b\na -> b\n`)).toEqual([expect.stringMatching(/both agents/)]);
    expect(errors(`storage a\nstorage b\na <-> b\n`)).toEqual([expect.stringMatching(/both storages/)]);
  });

  it("normalizes <R- to a reversed -R>", () => {
    const { model, diagnostics } = compile(`diagram fmc-block\nagent a\nagent b\na <R- b "req"\n`);
    expect(diagnostics).toEqual([]);
    expect(model!.edges[0]).toMatchObject({ op: "-R>", from: { id: "b" }, to: { id: "a" }, label: "req" });
  });

  it("requires channels between agents", () => {
    expect(errors(`agent a\nstorage s\na -o- s\n`)).toEqual([expect.stringMatching(/two agents/)]);
    expect(errors(`agent a\nstorage s\ns -R> a\n`)).toEqual([expect.stringMatching(/two agents/)]);
  });

  it("reports unknown and duplicate ids", () => {
    expect(errors(`agent a\na -> nope\n`)).toEqual(['Unknown id "nope"']);
    expect(errors(`agent a\nstorage a\n`)).toEqual(['Duplicate id "a"']);
  });

  it("rejects humans on storages", () => {
    expect(errors(`storage s human\n`)).toEqual([expect.stringMatching(/Only agents/)]);
  });

  it("checks layout consistency", () => {
    expect(errors(`layout {\n  a b\n}\nagent a\n`)).toEqual([expect.stringMatching(/"b" .* not declared/)]);
    expect(errors(`layout {\n  a\n}\nagent a\nagent b\n`)).toEqual([expect.stringMatching(/"b" is missing/)]);
    expect(errors(`layout {\n  a a\n  a .\n}\nagent a\n`)).toEqual([]); // L shape
    expect(errors(`layout {\n  a .\n  . a\n}\nagent a\n`)).toEqual([expect.stringMatching(/connected/)]);
    expect(errors(`layout {\n  a a\n  . a\n}\nagent a { agent x }\n`)).toEqual([expect.stringMatching(/has children/)]);
    expect(errors(`layout {\n  a b\n  a\n}\nagent a\nagent b\n`)).toEqual([expect.stringMatching(/1 cells, expected 2/)]);
  });

  it("warns on unknown attributes", () => {
    const { diagnostics } = compile(`diagram fmc-block\nagent a { colour: red }\n`);
    expect(diagnostics).toEqual([expect.objectContaining({ severity: "warning", message: 'Unknown attribute "colour"' })]);
  });

  it("warns on undefined classes", () => {
    const { diagnostics } = compile(`diagram fmc-block\nagent a .nope\nagent b\na -o- b .gone\n`);
    expect(diagnostics.map((d) => d.message)).toEqual([
      expect.stringMatching(/Unknown class "\.nope"/),
      expect.stringMatching(/Unknown class "\.gone"/),
    ]);
    expect(diagnostics.every((d) => d.severity === "warning")).toBe(true);
  });

  it("warns on invalid label positions", () => {
    const { diagnostics } = compile(`diagram fmc-block\nagent a { label: diagonal }\n`);
    expect(diagnostics).toEqual([expect.objectContaining({ severity: "warning", message: expect.stringMatching(/Invalid label position/) })]);
    expect(compile(`diagram fmc-block\nagent a { label: bottom end }\n`).diagnostics).toEqual([]);
  });

  it("rejects unknown diagram types", () => {
    expect(compile(`diagram sequence\n`).diagnostics[0]!.message).toMatch(/Unknown diagram type/);
  });
});
