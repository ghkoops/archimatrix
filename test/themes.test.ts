import { describe, expect, it } from "vitest";
import { PALETTE_ROLES, THEMES, compile, render, themePreset } from "../src/index.js";
import { applyEdits, setTheme, themeLine } from "../web/src/edit.js";
import { complete, setPalette } from "../web/src/complete.js";

const SRC = (theme = "") => `diagram fmc-petri "T"
${theme}
place p marked
transition t "T"
transition s "Subnet" {
  transition u "U"
}
p -> t
`;

describe("themes", () => {
  it("draws with the theme the source names", () => {
    const { svg, diagnostics } = render(SRC("theme dark"));
    expect(diagnostics).toEqual([]);
    expect(svg).toContain('fill="#0d1117"');
    expect(svg).toContain(`fill="${themePreset("dark")!.subnetFill}"`);
    expect(render(SRC()).svg).not.toContain("#0d1117");
  });

  it("renders every built-in theme without diagnostics", () => {
    for (const t of THEMES) expect(render(SRC(`theme ${t.name}`)).diagnostics, t.name).toEqual([]);
  });

  it("applies the overrides of a theme block over the preset", () => {
    const { theme, diagnostics } = compile(SRC('theme pastel { background: #fafafa; font-scale: 2; line-scale: 2; font-family: "Inter"; stroke: #123456 }'));
    expect(diagnostics).toEqual([]);
    const base = themePreset("pastel")!;
    expect(theme.background).toBe("#fafafa");
    expect(theme.styles.transition!.fontSize).toBeCloseTo(base.styles.transition!.fontSize * 2);
    expect(theme.styles.place!.strokeWidth).toBeCloseTo(base.styles.place!.strokeWidth * 2);
    expect(theme.styles.edge.fontFamily).toBe("Inter");
    expect(theme.styles.agent.stroke).toBe("#123456");
  });

  it("keeps style rules above the theme", () => {
    const { svg } = render(SRC("theme dark\nstyle transition { fill: #ff0000 }"));
    expect(svg).toContain('fill="#ff0000"');
  });

  it("reports unknown themes, unknown keys and misplaced theme lines", () => {
    const unknown = compile(SRC("theme nope"));
    expect(unknown.diagnostics.map((d) => d.message)).toEqual([expect.stringContaining('Unknown theme "nope"')]);
    expect(unknown.diagnostics[0]!.range?.start.line).toBe(2);
    expect(compile(SRC("theme dark { glow: 3 }")).diagnostics.map((d) => d.message)).toEqual([expect.stringContaining('Unknown theme attribute "glow"')]);
    expect(compile(SRC("theme dark { line-scale: -1 }")).diagnostics[0]!.severity).toBe("warning");
    expect(compile(SRC("theme dark\ntheme print")).diagnostics.map((d) => d.message)).toContain("Duplicate theme");
    expect(compile(SRC().replace('transition u "U"', 'transition u "U"\n  theme dark')).diagnostics.map((d) => d.message)).toContain("The theme is set at the top level");
  });

  it("lets themeName replace the source's theme, keeping its overrides", () => {
    const { theme } = compile(SRC("theme dark { background: #010101 }"), { themeName: "blueprint" });
    expect(theme.name).toBe("blueprint");
    expect(theme.background).toBe("#010101");
    expect(compile(SRC(), { themeName: "nope" }).diagnostics[0]!.message).toContain('Unknown theme "nope"');
  });

  it("makes an own theme from a built-in one, with styles per kind", () => {
    const own = `theme corp: dark {
  background: #101820
  line-scale: 2
  transition { fill: #3b2f00; stroke-width: 1.5 }
  edge { stroke: #ffcc00 }
}`;
    const { theme, diagnostics } = compile(SRC(own));
    expect(diagnostics).toEqual([]);
    const dark = themePreset("dark")!;
    expect(theme.name).toBe("corp");
    expect(theme.background).toBe("#101820");
    expect(theme.styles.transition!.fill).toBe("#3b2f00");
    // Kind styles are scaled like the rest.
    expect(theme.styles.transition!.strokeWidth).toBe(3);
    expect(theme.styles.edge.stroke).toBe("#ffcc00");
    expect(theme.styles.place!.fill).toBe(dark.styles.place!.fill);
    expect(render(SRC(own)).svg).toContain('fill="#3b2f00"');
    // No spaces around the colon, kinds on one line.
    expect(compile(SRC("theme corp:pastel { place { fill: #ff0000 } }")).theme.styles.place!.fill).toBe("#ff0000");
  });

  it("reports mistakes in own themes", () => {
    const messages = (t: string) => compile(SRC(t)).diagnostics.map((d) => d.message);
    expect(messages("theme corp")[0]).toMatch(/Unknown theme "corp".*theme corp: dark/);
    expect(messages("theme dark: pastel")[0]).toMatch(/"dark" is a built-in theme/);
    expect(messages("theme corp: nope")[0]).toMatch(/Unknown theme "nope"/);
    expect(messages("theme corp: dark { blob { fill: red } }")[0]).toMatch(/Unknown element kind "blob"/);
    expect(messages("theme corp: dark { place { flil: red } }")[0]).toMatch(/Unknown attribute "flil"/);
  });

  it("lets themeName replace the built-in theme an own theme starts from", () => {
    const { theme, diagnostics } = compile(SRC("theme corp: dark { place { fill: #ff0000 } }"), { themeName: "blueprint" });
    expect(diagnostics).toEqual([]);
    expect(theme.name).toBe("corp");
    expect(theme.background).toBe(themePreset("blueprint")!.background);
    expect(theme.styles.place!.fill).toBe("#ff0000");
  });
});

describe("hand-drawn lines (roughness)", () => {
  it("redraws outlines as pen strokes and keeps fills exact", () => {
    const exact = render(SRC()).svg!;
    const { svg, diagnostics } = render(SRC("theme sketch"));
    expect(diagnostics).toEqual([]);
    if (!svg) throw new Error("no svg");
    // Every outlined shape became a stroke-only path; the fill stays as its own, outline-free shape.
    expect(svg).toMatch(/<path d="M[^"]+C[^"]+" [^>]*fill="none" stroke-linecap="round"/);
    expect(svg).toMatch(/<rect [^>]*stroke="none"\/>/);
    expect(svg).not.toMatch(/<rect [^>]*stroke="#4a3b2a"/);
    // Text is untouched and the result is the same every time.
    expect(svg.match(/<text/g)!.length).toBe(exact.match(/<text/g)!.length);
    expect(render(SRC("theme sketch")).svg).toBe(svg);
  });

  it("is a theme key for every theme", () => {
    expect(render(SRC("theme dark { roughness: 2 }")).svg).toMatch(/fill="none" stroke-linecap="round"/);
    expect(render(SRC("theme sketch { roughness: 0 }")).svg).not.toMatch(/fill="none" stroke-linecap="round"/);
    expect(compile(SRC("theme dark { roughness: lots }")).diagnostics[0]!.message).toMatch(/roughness takes a number/);
  });
});

describe("palettes", () => {
  const BLOCK = (theme = "", extra = "") => `diagram fmc-block "P"
${theme}
${extra}
agent a "A" .primary
storage s "S" .error
agent b "B" { stroke: accent; fill: accent-soft }
a -> s .warning
`;
  const rect = (svg: string, i: number) => svg.match(/<rect [^>]*>/g)![i + 1]!;

  it("gives every built-in theme every role and a soft tint of each", () => {
    for (const t of THEMES) {
      const p = themePreset(t.name)!.palette!;
      for (const r of Object.keys(PALETTE_ROLES)) {
        expect(p[r], `${t.name} ${r}`).toMatch(/^#[0-9a-f]{6}$/);
        expect(p[`${r}-soft`], `${t.name} ${r}-soft`).toMatch(/^#[0-9a-f]{6}$/);
      }
    }
  });

  it("styles palette classes with a soft fill and a strong outline, per theme", () => {
    for (const t of ["default", "dark"]) {
      const { svg, diagnostics } = render(BLOCK(`theme ${t}`));
      expect(diagnostics, t).toEqual([]);
      const p = themePreset(t)!.palette!;
      expect(rect(svg!, 0)).toContain(`fill="${p["primary-soft"]}" stroke="${p.primary}"`);
      expect(rect(svg!, 1)).toContain(`stroke="${p.error}"`);
      expect(rect(svg!, 2)).toContain(`fill="${p["accent-soft"]}" stroke="${p.accent}"`);
      expect(svg).toContain(`stroke="${p.warning}"`);
    }
  });

  it("leaves a class the diagram defines itself alone", () => {
    const { svg } = render(BLOCK("", "style .primary { stroke: #123456 }"));
    expect(rect(svg!, 0)).toContain('fill="#ffffff" stroke="#123456"');
  });

  it("takes own colours and overrides in the theme's palette block", () => {
    const own = "theme corp: pastel {\n  palette { primary: #ff0000; brand: #00aa88 }\n  storage { fill: brand-soft; stroke: brand }\n  stroke: primary\n}";
    const { theme, diagnostics } = compile(BLOCK(own, "agent c .brand"));
    expect(diagnostics).toEqual([]);
    expect(theme.palette!.primary).toBe("#ff0000");
    expect(theme.palette!["primary-soft"]).toMatch(/^#ff/);
    expect(theme.styles.storage.fill).toBe(theme.palette!["brand-soft"]);
    expect(theme.styles.storage.stroke).toBe("#00aa88");
    expect(theme.styles.agent.stroke).toBe("#ff0000");
    expect(compile(BLOCK(`theme corp: dark { palette { primary: "not a colour" } }`)).diagnostics[0]!.message).toMatch(/not a colour/);
    expect(compile(BLOCK("", "agent c .nonsense")).diagnostics[0]!.message).toMatch(/Unknown class ".nonsense".*palette colour/);
  });

  it("suggests palette colours, role classes and palette roles", () => {
    setPalette(themePreset("dark")!.palette!);
    const items = (src: string) => complete(src, src.length)?.items ?? [];
    const fill = items("diagram fmc-block\nagent a { fill: ");
    expect(fill.find((i) => i.label === "primary")).toMatchObject({ color: "#58a6ff" });
    expect(fill.map((i) => i.label)).toContain("error-soft");
    expect(items('diagram fmc-block\nagent a "A" ').map((i) => i.label)).toContain(".error");
    expect(items("diagram fmc-block\ntheme corp: dark {\n  palette { pri").map((i) => i.label)).toContain("primary");
    expect(items("diagram fmc-block\ntheme corp: dark {\n  ").map((i) => i.label)).toContain("palette");
    expect(items("diagram fmc-block\ntheme corp: dark { stroke: ").map((i) => i.label)).toContain("accent");
    setPalette({});
  });
});

describe("theme line in the editor", () => {
  const text = 'diagram fmc-block "X"\nagent a\n';
  it("adds, renames and removes the theme line", () => {
    const dark = applyEdits(text, setTheme(text, "dark"));
    expect(dark).toBe('diagram fmc-block "X"\ntheme dark\nagent a\n');
    expect(themeLine(dark)?.name).toBe("dark");
    expect(applyEdits(dark, setTheme(dark, "sketch"))).toBe('diagram fmc-block "X"\ntheme sketch\nagent a\n');
    expect(applyEdits(dark, setTheme(dark, "default"))).toBe(text);
    expect(setTheme(text, "default")).toEqual([]);
  });

  it("keeps the overrides when switching", () => {
    const t = 'diagram fmc-block\ntheme dark { font-scale: 1.2 }\nagent a\n';
    expect(applyEdits(t, setTheme(t, "default"))).toBe('diagram fmc-block\ntheme default { font-scale: 1.2 }\nagent a\n');
  });

  it("switches the built-in theme an own theme starts from, keeping its name and block", () => {
    const t = "diagram fmc-block\ntheme corp: dark { agent { fill: #224 } }\nagent a\n";
    expect(themeLine(t)).toMatchObject({ name: "corp", parent: "dark", block: true });
    expect(applyEdits(t, setTheme(t, "pastel"))).toBe("diagram fmc-block\ntheme corp: pastel { agent { fill: #224 } }\nagent a\n");
    expect(applyEdits(t, setTheme(t, "default"))).toBe("diagram fmc-block\ntheme corp: default { agent { fill: #224 } }\nagent a\n");
    expect(setTheme(t, "dark")).toEqual([]);
  });

  it("suggests parents, kinds and kind attributes in own themes", () => {
    const labels = (src: string) => complete(src, src.length)?.items.map((i) => i.label) ?? [];
    expect(labels("diagram fmc-block\ntheme corp: ")).toEqual(THEMES.map((t) => t.name));
    expect(labels("diagram fmc-block\ntheme corp:")).toEqual(THEMES.map((t) => t.name));
    expect(labels("diagram fmc-block\ntheme corp: dark {\n  ")).toEqual(expect.arrayContaining(["background", "storage", "edge"]));
    expect(labels("diagram fmc-block\ntheme corp: dark {\n  storage { stroke-w")).toContain("stroke-width");
    expect(labels("diagram fmc-block\ntheme corp: dark {\n  storage {\n    fi")).toContain("fill");
    expect(labels("diagram fmc-block\ntheme corp: dark { storage { fi")).toContain("fill");
  });

  it("suggests theme names and keys", () => {
    const names = complete("diagram fmc-block\ntheme ", 24)!;
    expect(names.items.map((i) => i.label)).toEqual(THEMES.map((t) => t.name));
    const line = "diagram fmc-block\ntheme dark { font";
    expect(complete(line, line.length)!.items.map((i) => i.label)).toContain("font-scale");
  });
});
