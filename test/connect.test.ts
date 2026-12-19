import { describe as group, expect, it } from "vitest";
import { render } from "../src/index.js";
import { describe } from "../web/src/sourcemap.js";
import { CONNECTIONS, NODE_KINDS, opsBetween } from "../web/src/connect.js";
import { addEdge, addNode, applyEdits } from "../web/src/edit.js";

/** A diagram with one node of `kind`, then a new node and edge added like the canvas does. */
function connect(type: string, kind: string, op: string, toKind: string): string {
  let text = `diagram ${type}\n${kind} a\n`;
  const map = describe(text).map!;
  text = applyEdits(text, addNode(text, map, { kind: toKind, id: "b", label: "B", parent: null }));
  return applyEdits(text, addEdge(text, describe(text).map!, { from: "a", op, to: "b" }));
}

group("connection rules", () => {
  for (const [type, kinds] of Object.entries(CONNECTIONS)) {
    for (const [kind, list] of Object.entries(kinds)) {
      for (const c of list) {
        it(`${type}: ${kind} ${c.op} ${c.toKind}`, () => {
          const text = connect(type, kind, c.op, c.toKind);
          const errors = render(text).diagnostics.filter((d) => d.severity === "error");
          expect(errors.map((e) => e.message), text).toEqual([]);
        });
      }
    }
  }

  it("lists node kinds for every diagram type", () => {
    for (const type of Object.keys(CONNECTIONS)) expect(NODE_KINDS[type]?.length).toBeGreaterThan(0);
  });

  it("finds the operators between two kinds", () => {
    expect(opsBetween("fmc-block", "agent", "storage").map((c) => c.op)).toEqual(["->", "<-", "<->"]);
    expect(opsBetween("fmc-block", "storage", "storage")).toEqual([]);
  });
});
