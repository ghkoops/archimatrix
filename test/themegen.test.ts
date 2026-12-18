import { describe, expect, it } from "vitest";
import { render } from "../src/index.js";
import { parse } from "../src/syntax/parser.js";
import type { ThemeDecl } from "../src/syntax/ast.js";
import { applyEdits } from "../web/src/edit.js";
import { ROLES, draftFrom, luminance, nameProblem, paletteFromColor, paletteFromScale, parseColorList, shades, themeEdits, themeSource } from "../web/src/themegen.js";

const SCALE = `#CDDEE3 #EFF4F6 #CEDEE3 #ADC9D1 #8DB3BF #6C9DAC #538493 #406772 #2E4952 #1C2C31 #0F171A`;
const decl = (text: string) => parse(text).ast?.body.find((s): s is ThemeDecl => s.kind === "theme") ?? null;

describe("theme generator", () => {
  it("reads colours from any text, without repeats", () => {
    expect(parseColorList("--a: #CDDEE3;\n--b: #fff; #cddee3 text #12345")).toEqual(["#cddee3", "#ffffff"]);
  });

  it("maps a pasted scale onto the roles, light fills and dark lines", () => {
    const p = paletteFromScale(parseColorList(SCALE), false, false);
    expect(p.primary).toBe("#538493");
    expect(["#cddee3", "#cedee3"]).toContain(p["primary-soft"]);
    expect(p.error).toBe("#0f171a");
    expect(p["secondary-soft"]).toBe("#eff4f6");
    for (const r of ROLES.filter((r) => r !== "transient")) expect(luminance(p[r]!)).toBeLessThan(luminance(p[`${r}-soft`]!));
  });

  it("turns the scale round on dark backgrounds", () => {
    const p = paletteFromScale(parseColorList(SCALE), true, false);
    for (const r of ["primary", "error", "info"]) expect(luminance(p[r]!)).toBeGreaterThan(luminance(p[`${r}-soft`]!));
  });

  it("can keep green, amber and red for the status roles", () => {
    const p = paletteFromScale(parseColorList(SCALE), false, true);
    expect(p["error-soft"]).toBeUndefined();
    const [r, g] = [Number.parseInt(p.error!.slice(1, 3), 16), Number.parseInt(p.error!.slice(3, 5), 16)];
    expect(r).toBeGreaterThan(g);
  });

  it("needs three colours for a scale", () => {
    expect(() => paletteFromScale(["#000000", "#ffffff"], false, false)).toThrow(/at least 3/);
  });

  it("generates every role from one colour, in each harmony", () => {
    expect(shades("#538493")).toHaveLength(11);
    for (const h of ["shades", "analogous", "complementary", "triadic"] as const) {
      const p = paletteFromColor("#538493", h, false, true);
      expect(p.primary).toBe("#538493");
      for (const r of ROLES.filter((r) => r !== "transient")) expect(p[r], `${h} ${r}`).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it("checks own theme names", () => {
    expect(nameProblem("corp", ["dark"])).toBeNull();
    expect(nameProblem("dark", ["dark"])).toMatch(/built-in/);
    expect(nameProblem("1x", ["dark"])).toMatch(/Letters/);
  });

  it("writes only what differs from the parent, and keeps kind blocks", () => {
    const text = 'diagram fmc-block\ntheme corp: dark {\n  font-family: "Inter"\n  storage { fill: #3b2f00 }\n  palette { brand: #00a884 }\n}\nagent a\n';
    const d = draftFrom(text, decl(text));
    expect(d).toMatchObject({ name: "corp", parent: "dark", keys: { "font-family": "Inter" }, palette: { brand: "#00a884" }, kinds: ["storage { fill: #3b2f00 }"] });
    d.palette.primary = "#58a6ff"; // dark's own primary: not written
    d.palette.error = "#ff0000";
    d.keys["font-scale"] = "1.2";
    const out = applyEdits(text, themeEdits(text, decl(text), d));
    expect(out).toBe(
      'diagram fmc-block\ntheme corp: dark {\n  font-family: "Inter"\n  font-scale: 1.2\n  palette {\n    error: #ff0000\n    brand: #00a884\n  }\n  storage { fill: #3b2f00 }\n}\nagent a\n',
    );
    const r = render(out);
    expect(r.diagnostics).toEqual([]);
    expect(r.theme?.palette?.error).toBe("#ff0000");
  });

  it("adds a theme after the header, and turns a built-in theme with a block into an own one", () => {
    const plain = "diagram fmc-block\nagent a\n";
    const d = draftFrom(plain, null, "pastel");
    expect(applyEdits(plain, themeEdits(plain, null, d))).toBe("diagram fmc-block\ntheme my_theme: pastel\nagent a\n");
    const builtIn = "diagram fmc-block\ntheme dark { font-scale: 1.1 }\nagent a\n";
    const d2 = draftFrom(builtIn, decl(builtIn));
    expect(themeSource(d2)).toBe("theme my_theme: dark {\n  font-scale: 1.1\n}");
  });
});

describe("theme generator on dark backgrounds", () => {
  it("lightens a dark base colour so primary reads on the background", () => {
    const p = paletteFromColor("#3b0a8a", "triadic", true, true);
    expect(p.primary).not.toBe("#3b0a8a");
    expect(luminance(p.primary!)).toBeGreaterThan(0.2);
  });
});
