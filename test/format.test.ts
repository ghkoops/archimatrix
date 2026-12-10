import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { format, parse } from "../src/index.js";

const examples = new URL("../examples/", import.meta.url);

describe("format", () => {
  it("aligns layout matrices into columns", () => {
    const { text } = format(`diagram fmc-block
layout {
 a . longname
   longername b c
}
agent a
agent b
agent c
agent longname
agent longername
`);
    expect(text).toContain(
      ["layout {", "  a           .  longname", "  longername  b  c", "}"].join("\n"),
    );
  });

  it("aligns table rows into columns", () => {
    const { text } = format(`diagram fmc-block\nstorage s {\ntable {\n| id | name |\n|:-:|-:|\n| 1 | a \\| b |\n}\n}\n`);
    expect(text).toContain(
      ["  table {", "    | id  | name   |", "    | :-: | -----: |", "    | 1   | a \\| b |", "  }"].join("\n"),
    );
  });

  it("writes -r> and <r- in uppercase", () => {
    const { text } = format(`diagram fmc-block\nagent a\nagent b\na -r> b "x"\nb <r- a\na -r> b {\n  stroke: red\n}\n`);
    expect(text).toContain('a -R> b "x"\nb <R- a\na -R> b {');
  });

  it("indents blocks, aligns declarations and edges, keeps comments", () => {
    const { text } = format(`diagram   fmc-block   "T"
// header comment
agent a "A"   human     // the user
  storage   database "DB"
storage s {
agent inner


}
a->database // write
a   <->   s "x  y"
`);
    expect(text).toBe(`diagram fmc-block "T"
// header comment
agent   a        "A" human  // the user
storage database "DB"
storage s {
  agent inner
}
a ->  database  // write
a <-> s "x  y"
`);
  });

  it("is idempotent and keeps the diagram unchanged for all examples", () => {
    for (const f of readdirSync(examples).filter((f) => f.endsWith(".am"))) {
      const src = readFileSync(new URL(f, examples), "utf8");
      const once = format(src).text!;
      expect(once, f).not.toBeNull();
      expect(format(once).text, f).toBe(once);
      const strip = (s: string) =>
        JSON.stringify(parse(s).ast, (k, v) => (k === "loc" || k === "idLoc" || k === "classLocs" ? undefined : v));
      expect(strip(once), f).toBe(strip(src));
    }
  });

  it("refuses invalid input", () => {
    const { text, diagnostics } = format(`diagram fmc-block\na => b\n`);
    expect(text).toBeNull();
    expect(diagnostics[0]!.severity).toBe("error");
  });
});
