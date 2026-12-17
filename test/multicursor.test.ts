import { describe, expect, it } from "vitest";
import { MARK } from "../web/src/fold.js";
import { blockPaste, box, copyText, edit, lineCol, move, pasteOp, posOf, type Sel } from "../web/src/multicursor.js";

const TEXT = "place a\nplace bb\nx\nplace ccc";
const carets = (sels: Sel[]) => sels.map((s) => (s.anchor === s.head ? `${s.head}` : `${s.anchor}-${s.head}`));

describe("box selection", () => {
  it("makes one selection per line over the same columns, clamped to short lines", () => {
    const sels = box(TEXT, { line: 0, col: 2 }, { line: 3, col: 5 });
    expect(sels.map((s) => TEXT.slice(s.anchor, s.head))).toEqual(["ace", "ace", "", "ace"]);
    expect(lineCol(TEXT, sels[2]!.head)).toEqual({ line: 2, col: 1 });
  });

  it("goes up as well as down, and a zero-width box is a column of cursors", () => {
    expect(carets(box(TEXT, { line: 1, col: 0 }, { line: 0, col: 0 }))).toEqual(["0", "8"]);
  });
});

describe("editing at every cursor", () => {
  it("types at each cursor, replacing each selection", () => {
    const sels = box(TEXT, { line: 0, col: 0 }, { line: 1, col: 5 });
    const r = edit(TEXT, sels, { kind: "insert", text: "transition" });
    expect(r.text).toBe("transition a\ntransition bb\nx\nplace ccc");
    expect(r.sels.map((s) => lineCol(r.text, s.head))).toEqual([
      { line: 0, col: 10 },
      { line: 1, col: 10 },
    ]);
  });

  it("deletes before / after each cursor without joining lines", () => {
    const sels = box(TEXT, { line: 0, col: 0 }, { line: 2, col: 0 });
    expect(edit(TEXT, sels, { kind: "backspace" }).text).toBe(TEXT);
    expect(edit(TEXT, sels, { kind: "delete" }).text).toBe("lace a\nlace bb\n\nplace ccc");
    const ends = sels.map((s) => ({ anchor: posOf(TEXT, lineCol(TEXT, s.head).line, 99), head: posOf(TEXT, lineCol(TEXT, s.head).line, 99) }));
    expect(edit(TEXT, ends, { kind: "delete" }).text).toBe(TEXT);
    expect(edit(TEXT, ends, { kind: "backspace" }).text).toBe("place \nplace b\n\nplace ccc");
  });

  it("never removes a fold marker", () => {
    const t = `a {${MARK}}\nb {${MARK}}`;
    const sels = [3, 9].map((p) => ({ anchor: p, head: p })); // just before each marker
    expect(edit(t, sels, { kind: "delete" }).text).toBe(t);
  });

  it("pastes one line per cursor when the counts match", () => {
    const sels = box(TEXT, { line: 0, col: 6 }, { line: 1, col: 6 });
    expect(edit(TEXT, sels, pasteOp("1\n2\n", sels)).text).toBe("place 1a\nplace 2bb\nx\nplace ccc");
    expect(edit(TEXT, sels, pasteOp("z", sels)).text).toBe("place za\nplace zbb\nx\nplace ccc");
  });

  it("copies one line per selection", () => {
    expect(copyText(TEXT, box(TEXT, { line: 0, col: 0 }, { line: 1, col: 5 }))).toBe("place\nplace");
  });
});

describe("moving cursors", () => {
  it("moves and extends within the line, Home goes to the first word", () => {
    const sels = box(TEXT, { line: 0, col: 1 }, { line: 1, col: 1 });
    expect(carets(move(TEXT, sels, "left", false))).toEqual(["0", "8"]);
    expect(carets(move(TEXT, move(TEXT, sels, "home", false), "left", false))).toEqual(["0", "8"]);
    expect(carets(move(TEXT, sels, "end", true))).toEqual(["1-7", "9-16"]);
    const indented = "  ab\n  cd";
    expect(carets(move(indented, [{ anchor: 4, head: 4 }], "home", false))).toEqual(["2"]);
  });

  it("merges cursors that meet", () => {
    expect(carets(move(TEXT, [{ anchor: 0, head: 0 }, { anchor: 1, head: 1 }], "left", false))).toEqual(["0"]);
  });
});

describe("blockPaste", () => {
  const paste = (text: string, pos: number, rows: string[]) => {
    const { edits, caret } = blockPaste(text, pos, rows);
    const out = [...edits].sort((a, b) => b.start - a.start).reduce((s, e) => s.slice(0, e.start) + e.text + s.slice(e.end), text);
    return { out, caret };
  };
  it("puts each row into the next line at the cursor's column", () => {
    const { out, caret } = paste("ab cd\nef gh\nij kl\n", 3, ["X", "Y"]);
    expect(out).toBe("ab Xcd\nef Ygh\nij kl\n");
    expect(caret).toBe(11);
  });
  it("pads short lines and adds lines only past the end", () => {
    expect(paste("abcd\nx\n", 3, ["1", "2", "3"]).out).toBe("abc1d\nx  2\n   3");
    expect(paste("abcd", 2, ["1", "2"]).out).toBe("ab1cd\n  2");
  });
});
