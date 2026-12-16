import { describe, expect, it } from "vitest";
import { linesToText, rawToText, textToLines, textToRaw } from "../web/src/richedit.js";

describe("label editor conversions", () => {
  it("decodes and encodes source strings", () => {
    expect(rawToText(String.raw`User\n(via \"Panel\") a\\b`)).toBe('User\n(via "Panel") a\\b');
    expect(textToRaw('User\n(via "Panel") a\\b')).toBe(String.raw`User\n(via \"Panel\") a\\b`);
  });

  it("round-trips Markdown through styled runs", () => {
    for (const text of ["plain", "**bold** and *it*", "a `code` b", "two\nlines", "- item\n- **b**", "***both***"]) {
      expect(textToLines(linesToText(textToLines(text))).map((l) => l.map((r) => [r.text, !!r.bold, !!r.italic, !!r.code]))).toEqual(
        textToLines(text).map((l) => l.map((r) => [r.text, !!r.bold, !!r.italic, !!r.code])),
      );
    }
  });

  it("escapes literal markers in plain text, keeps list markers, keeps spaces outside markers", () => {
    expect(linesToText([[{ text: "2*3 = a_b" }]])).toBe(String.raw`2\*3 = a\_b`);
    expect(linesToText([[{ text: "* item" }]])).toBe("* item");
    expect(linesToText([[{ text: "a " }, { text: "bold ", bold: true }, { text: "c" }]])).toBe("a **bold** c");
    expect(linesToText([[{ text: "x", bold: true, italic: true }]])).toBe("***x***");
  });
});
