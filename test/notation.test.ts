import { expect, it } from "vitest";
import { applyEdits } from "../web/src/edit.js";
import { toggleNotation } from "../web/src/notation.js";

const run = (src: string, from: number, to = from) => {
  const r = toggleNotation(src, from, to);
  if ("error" in r) return r.error;
  return applyEdits(src, r.edits);
};

it("expands a chain with inline nodes, ports, conditions and styles", () => {
  const src = `diagram fmc-petri\n(start marked) -> [t "T" { fill: red }].top "go" #g .x -> () -> [u "U"]\n`;
  expect(run(src, src.indexOf("start"))).toBe(
    `diagram fmc-petri\nplace start marked\ntransition t "T" { fill: red }\nplace p1\ntransition u "U"\nstart -> t.top "go" #g .x\nt -> p1\np1 -> u\n`,
  );
});

it("expands a list and keeps indentation and comments", () => {
  const src = `diagram fmc-block\nagent a\nagent b\nagent c {\n  agent d\n  a, b -> d // both\n}\n`;
  expect(run(src, src.indexOf("a, b"))).toBe(`diagram fmc-block\nagent a\nagent b\nagent c {\n  agent d\n  a -> d\n  b -> d // both\n}\n`);
});

it("expands the innermost chain at the cursor", () => {
  const src = `diagram fmc-petri\n(s) -> [sub "S" {\n  [a "A"] -> () -> [b "B"]\n}]\n`;
  expect(run(src, src.indexOf("[a"))).toBe(`diagram fmc-petri\n(s) -> [sub "S" {\n  transition a "A"\n  place p1\n  transition b "B"\n  a -> p1\n  p1 -> b\n}]\n`);
});

it("collapses arcs into a chain and inlines Petri declarations", () => {
  const src = `diagram fmc-petri\nplace start marked\ntransition t "T"\nplace done\nstart -> t { stroke: red }\nt -> done "ok"\n`;
  expect(run(src, src.indexOf("place start"), src.length)).toBe(`diagram fmc-petri\n(start marked) -> [t "T"] { stroke: red } -> (done) "ok"\n`);
  // Style after the last node would apply to every arc: that arc stays on its own.
  const own = `diagram fmc-petri\nplace a\ntransition t "T"\nplace b\na -> t\nt -> b { stroke: red }\n`;
  expect(run(own, own.indexOf("a -> t"), own.length)).toMatch(/Nothing to collapse/);
});

it("round-trips", () => {
  const src = `diagram fmc-petri\n(a marked) -> [t "T"].top "c" -> (b) -> [u "U"]\n`;
  const long = run(src, 20);
  expect(long).not.toContain("->  ");
  expect(run(long, long.indexOf("place a"), long.length)).toBe(src);
});

it("keeps different arc styles apart and refuses what would change the diagram", () => {
  const src = `diagram fmc-block\nagent a\nagent b\nagent c\na -> b { stroke: red }\nb -> c\n`;
  expect(run(src, src.indexOf("a -> b"), src.length)).toBe(`diagram fmc-block\nagent a\nagent b\nagent c\na -> b { stroke: red } -> c\n`);
  expect(run(`diagram fmc-block\nagent a\nagent b\na -> b\n`, 40)).toMatch(/Nothing to collapse/);
});

it("gives anonymous places names when expanding and takes them away again", () => {
  const src = `diagram fmc-petri\n[a "A"] -> () -> [b "B"]\n`;
  const long = run(src, 20);
  expect(long).toBe(`diagram fmc-petri\ntransition a "A"\nplace p1\ntransition b "B"\na -> p1\np1 -> b\n`);
  expect(run(long, long.indexOf("transition a"), long.length)).toBe(src);
});
