import { describe, expect, it } from "vitest";
import { applyEdits } from "../web/src/edit.js";
import { idAt, rename } from "../web/src/rename.js";

const run = (text: string, from: string, to: string) => {
  const r = rename(text, from, to);
  if ("error" in r) throw new Error(r.error);
  return applyEdits(text, r.edits);
};

describe("rename", () => {
  const src = `diagram fmc-petri "Ready test"
layout {
  ready  t
  wait   .
}
// ready is the start
place ready "ready" marked { label: left }
transition t "go to ready" { align-top: ready; min-width: ready 120 }
place wait .ready
style .ready { fill: #ffeeee }
style ready { stroke: red }
ready->t
t -> wait #back
t.left -> ready.right { route-y: back }
`;

  it("renames declarations, layout, edges, ports and id-valued attributes", () => {
    const out = run(src, "ready", "idle");
    expect(out).toContain(`  idle  t\n`);
    expect(out).toContain(`place idle "ready" marked { label: left }`);
    expect(out).toContain(`{ align-top: idle; min-width: idle 120 }`);
    expect(out).toContain(`style idle { stroke: red }`);
    expect(out).toContain(`idle->t\n`);
    expect(out).toContain(`t.left -> idle.right`);
    // Strings, comments and the class .ready stay.
    expect(out).toContain(`// ready is the start`);
    expect(out).toContain(`"go to ready"`);
    expect(out).toContain(`place wait .ready`);
    expect(out).toContain(`style .ready { fill: #ffeeee }`);
  });

  it("renames edge names and their references", () => {
    const out = run(src, "back", "loop");
    expect(out).toContain(`t -> wait #loop`);
    expect(out).toContain(`{ route-y: loop }`);
  });

  it("refuses bad, used or unknown names", () => {
    expect(rename(src, "ready", "t")).toEqual({ error: `"t" is already used` });
    expect(rename(src, "ready", "9x")).toMatchObject({ error: expect.stringContaining("not an id") });
    expect(rename(src, "nope", "x")).toEqual({ error: `"nope" is not a node id or edge name` });
    expect(rename(src, "ready", "style")).toMatchObject({ error: expect.stringContaining("can't be used") });
  });

  it("finds the id at the cursor, not inside strings", () => {
    expect(idAt(src, src.indexOf("ready->t") + 2)?.word).toBe("ready");
    expect(idAt(src, src.indexOf('"go to ready"') + 8)).toBeNull();
  });

  it("qualified ids: renames the part", () => {
    const t = `diagram fmc-block "x"\nagent a "A" {\n  agent b "B"\n}\nstorage s\na.b -> s\n`;
    const out = run(t, "b", "worker");
    expect(out).toContain(`agent worker "B"`);
    expect(out).toContain(`a.worker -> s`);
  });
});
