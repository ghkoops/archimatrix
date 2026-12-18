import { describe, expect, it } from "vitest";
import { pdfText } from "../web/src/pdftext.js";

describe("PDF export text", () => {
  it("keeps what the built-in PDF fonts can draw, and replaces the rest", () => {
    expect(pdfText("Größe – “ok” … €5")).toBe("Größe – “ok” … €5");
    expect(pdfText("a → b ✓ ≤ 3")).toBe("a -> b v <= 3");
    expect(pdfText("日本 🙂")).toBe("?? ?");
  });
});
