import { describe, expect, it } from "vitest";
import { MARK, blocks, braceMatch, bracePairs, buildView, expand, remapRanges, shiftFolds, toDoc, toView, toggleComment } from "../web/src/fold.js";

const DOC = `diagram fmc-block "T"
layout {
  a . b
}
agent a "A {x}" { fill: red }  // not a block: one line
agent b {
  agent c
  table t {
    | { | " |
  }
}
`;

describe("blocks", () => {
  it("finds multi-line blocks, skipping braces in strings, comments and table rows", () => {
    const found = blocks(DOC).map((b) => [b.line, JSON.stringify(DOC.slice(b.start, b.end))]);
    expect(found).toEqual([
      [1, JSON.stringify("\n  a . b\n")],
      [5, JSON.stringify('\n  agent c\n  table t {\n    | { | " |\n  }\n')],
      [7, JSON.stringify('\n    | { | " |\n  ')],
    ]);
  });

  it("matches braces at the cursor, else the innermost around it", () => {
    const pairs = bracePairs(DOC);
    const attr = DOC.indexOf("{ fill");
    expect(braceMatch(pairs, attr)).toMatchObject({ direct: true, pair: { open: attr, close: DOC.indexOf("}", attr) } });
    expect(braceMatch(pairs, attr + 1)).toMatchObject({ direct: true });
    const c = DOC.indexOf("agent c");
    expect(braceMatch(pairs, c)).toMatchObject({ direct: false, pair: { open: DOC.indexOf("{", DOC.indexOf("agent b")) } });
    expect(braceMatch(pairs, 0)).toBeNull();
  });
});

describe("folding", () => {
  const [layout, b] = blocks(DOC);
  const { view, folds } = buildView(DOC, [layout!, b!]);

  it("replaces folded bodies with a marker and back", () => {
    expect(view).toContain(`layout {${MARK}}`);
    expect(view).toContain(`agent b {${MARK}}`);
    expect(expand(view, folds)).toBe(DOC);
  });

  it("maps offsets between view and document", () => {
    const close = DOC.lastIndexOf("}");
    const v = toView(close, folds);
    expect(v.fold).toBeNull();
    expect(view[v.pos]).toBe("}");
    expect(toDoc(v.pos, folds)).toBe(close);
    expect(toView(DOC.indexOf("a . b"), folds).fold).toBe(folds[0]);
  });

  it("moves folds with edits and drops a fold whose marker was deleted", () => {
    const typed = "// x\n" + view;
    expect(expand(typed, shiftFolds(view, typed, folds))).toBe("// x\n" + DOC);
    const at = folds[0]!.at;
    const cut = view.slice(0, at) + view.slice(at + 1);
    expect(shiftFolds(view, cut, folds)).toHaveLength(1);
  });

  it("keeps folds an edit does not touch, unfolds the ones it changes", () => {
    const ranges = [layout!, b!];
    const renamed = DOC.replace('"T"', '"Title"');
    expect(remapRanges(DOC, renamed, ranges).map((r) => renamed.slice(r.start, r.end))).toEqual([
      DOC.slice(layout!.start, layout!.end),
      DOC.slice(b!.start, b!.end),
    ]);
    const inside = DOC.replace("a . b", "a  b");
    expect(remapRanges(DOC, inside, ranges)).toHaveLength(1);
    expect(remapRanges(DOC, inside, ranges, undefined, true)).toHaveLength(2);
    const broken = DOC.replace("layout {", "layout");
    expect(remapRanges(DOC, broken, ranges)).toHaveLength(1);
  });
});

describe("toggleComment", () => {
  const text = "a\n  b\n\n  c\nd";

  it("comments out the selected lines at their common indent, and back in", () => {
    const from = text.indexOf("b");
    const to = text.indexOf("c") + 1;
    const out = toggleComment(text, from, to);
    expect(out.text).toBe("a\n  // b\n\n  // c\nd");
    expect(out.map(from)).toBe(from + 3);
    const back = toggleComment(out.text, out.map(from), out.map(to));
    expect(back.text).toBe(text);
  });

  it("comments mixed lines out, a line at the cursor, and leaves a line after a selection's end alone", () => {
    expect(toggleComment("// a\nb", 0, 6).text).toBe("// // a\n// b");
    expect(toggleComment(text, 0, 0).text).toBe("// a\n  b\n\n  c\nd");
    expect(toggleComment(text, 0, 2).text).toBe("// a\n  b\n\n  c\nd");
    expect(toggleComment("  //x", 3, 3).text).toBe("  x");
  });
});
