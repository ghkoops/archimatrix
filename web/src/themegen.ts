/**
 * Theme generator for the editor's theme configurator: palettes from one colour (shades or a
 * colour harmony) or from a pasted colour scale, and the `theme name: parent { … }` source of a
 * draft. Pure functions, no DOM.
 */
import { PALETTE_ROLES, themePreset, type Theme } from "../../src/index.js";
import type { ThemeDecl } from "../../src/syntax/ast.js";
import type { Edit } from "./edit.js";

/** An own theme being configured. Empty keys and missing palette entries inherit from `parent`. */
export interface ThemeDraft {
  name: string;
  parent: string;
  /** Whole-diagram keys (`background`, `font-family`, `roughness`, …) as written, unquoted. */
  keys: Record<string, string>;
  /** Palette colours: roles, their `-soft` tints, own names. */
  palette: Record<string, string>;
  /** Kind blocks of the source's theme (`storage { … }`), kept as written. */
  kinds: string[];
}

export const ROLES = Object.keys(PALETTE_ROLES);

/** Keys the configurator edits, in order; colours first. */
export const COLOR_KEYS = ["background", "fill", "stroke", "color", "subnet-fill"] as const;

export type Harmony = "shades" | "analogous" | "complementary" | "triadic";

export const HARMONIES: Record<Harmony, string> = {
  shades: "Shades of the colour",
  analogous: "Analogous: neighbouring hues",
  complementary: "Complementary: the opposite hue",
  triadic: "Triadic: three hues, evenly spaced",
};

// ------------------------------------------------------------------ colour helpers

type Rgb = [number, number, number];

export function parseHex(c: string): Rgb | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c.trim());
  if (!m) return null;
  const h = m[1]!.length === 3 ? [...m[1]!].map((x) => x + x).join("") : m[1]!;
  return [0, 2, 4].map((i) => Number.parseInt(h.slice(i, i + 2), 16)) as Rgb;
}

const toHex = (rgb: Rgb) => "#" + rgb.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("");

/** Relative luminance (WCAG), 0 black to 1 white. */
export function luminance(c: string): number {
  const rgb = parseHex(c);
  if (!rgb) return 0;
  const [r, g, b] = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export const isDarkColor = (c: string) => luminance(c) < 0.2;

function toHsl(c: string): [number, number, number] {
  const [r, g, b] = (parseHex(c) ?? [0, 0, 0]).map((v) => v / 255) as Rgb;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}

function fromHsl(h: number, s: number, l: number): string {
  h = ((h % 360) + 360) % 360;
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return toHex([f(0) * 255, f(8) * 255, f(4) * 255]);
}

/** Every #rgb / #rrggbb in `text` (CSS variables, lists, …), lower case, in order, without repeats. */
export function parseColorList(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/#([0-9a-f]{6}|[0-9a-f]{3})\b/gi)) {
    const c = toHex(parseHex(m[0])!);
    if (!out.includes(c)) out.push(c);
  }
  return out;
}

// ------------------------------------------------------------------ palettes

/**
 * Roles from a colour scale: [outline, fill] as positions on the scale from its lightest (0) to
 * its darkest (1) colour. On a dark background the scale is turned round: dark fills, light lines.
 */
const SCALE_ROLES: Record<string, [number, number]> = {
  primary: [0.6, 0.1],
  secondary: [0.8, 0],
  tertiary: [0.4, 0.2],
  accent: [0.9, 0.3],
  info: [0.7, 0],
  success: [0.5, 0.2],
  warning: [0.8, 0.3],
  error: [1, 0.4],
  muted: [0.4, 0],
};

/** Status roles in their own hues (green, amber, red), toned like `like`. */
function statusHues(like: string, dark: boolean): Record<string, string> {
  const [, s] = toHsl(like);
  const sat = Math.min(0.85, Math.max(0.5, s));
  const l = dark ? 0.62 : 0.36;
  return { success: fromHsl(140, sat, l), warning: fromHsl(34, Math.max(sat, 0.75), dark ? 0.6 : 0.4), error: fromHsl(2, Math.max(sat, 0.65), dark ? 0.64 : 0.42) };
}

/**
 * The palette from a colour scale (any order: it is sorted by lightness), with `-soft` tints from
 * the scale too. At least 3 colours. `keepStatusHues` gives success, warning and error their own
 * hues instead of shades (their tints are then mixed by the theme).
 */
export function paletteFromScale(colors: string[], dark: boolean, keepStatusHues: boolean): Record<string, string> {
  if (colors.length < 3) throw new Error("A scale needs at least 3 colours");
  const scale = [...colors].sort((a, b) => luminance(b) - luminance(a));
  if (dark) scale.reverse();
  const at = (t: number) => scale[Math.round(t * (scale.length - 1))]!;
  const out: Record<string, string> = {};
  for (const [role, [line, fill]] of Object.entries(SCALE_ROLES)) {
    out[role] = at(line);
    out[`${role}-soft`] = at(fill);
  }
  if (keepStatusHues) {
    for (const [role, c] of Object.entries(statusHues(out.primary!, dark))) {
      out[role] = c;
      delete out[`${role}-soft`];
    }
  }
  return out;
}

/** Eleven shades of `seed`'s hue, light to dark. */
export function shades(seed: string): string[] {
  const [h, s] = toHsl(seed);
  const sat = Math.min(0.9, Math.max(0.12, s));
  return [0.96, 0.89, 0.81, 0.71, 0.61, 0.5, 0.42, 0.34, 0.26, 0.17, 0.1].map((l, i, all) => fromHsl(h, sat * (i === 0 || i === all.length - 1 ? 0.7 : 1), l));
}

/**
 * The palette from one colour: `primary` is the colour itself (toned when it would not read on the
 * background); the other roles are its shades or
 * hues in the given harmony, toned for the background. Tints are left to the theme (mixed from
 * each colour and the background), except for shades, where they come from the scale.
 * `keepStatusHues` applies to shades; the harmonies always give status colours their own hues.
 */
export function paletteFromColor(seed: string, harmony: Harmony, dark: boolean, keepStatusHues: boolean): Record<string, string> {
  const base = toHex(parseHex(seed) ?? [83, 132, 147]);
  const [h, s] = toHsl(base);
  const sat = Math.min(0.85, Math.max(0.45, s));
  const l = dark ? 0.66 : 0.4;
  const tone = (shift: number, satScale = 1, light = l) => fromHsl(h + shift, Math.min(1, sat * satScale), light);
  // The colour itself is primary if it reads on the background; otherwise a lighter / darker tone of it.
  const lum = luminance(base);
  const primary = (dark ? lum > 0.2 : lum < 0.35) ? base : tone(0);
  if (harmony === "shades") return { ...paletteFromScale(shades(base), dark, keepStatusHues), primary };
  const hues: Record<Exclude<Harmony, "shades">, [number, number, number]> = {
    analogous: [30, -30, 180],
    complementary: [0, 180, 165],
    triadic: [120, 240, 60],
  };
  const [second, third, accent] = hues[harmony];
  const out: Record<string, string> = {
    primary,
    // Complementary: the second colour is a deeper shade of the first.
    secondary: harmony === "complementary" ? tone(0, 1, dark ? 0.78 : 0.26) : tone(second),
    tertiary: tone(third, 0.85),
    accent: tone(accent, 1.1, dark ? 0.62 : 0.45),
    info: fromHsl(205, sat, l),
    muted: tone(0, 0.18, dark ? 0.6 : 0.5),
  };
  // With hues of their own, status colours always keep theirs (green, amber, red).
  return { ...out, ...statusHues(base, dark) };
}

// ------------------------------------------------------------------ source

const NAME = /^[A-Za-z_]\w*$/;

/** Why `name` cannot name an own theme, or null. */
export function nameProblem(name: string, builtIn: string[]): string | null {
  if (!NAME.test(name)) return "Letters, digits and _ only, starting with a letter";
  if (builtIn.includes(name)) return `"${name}" is a built-in theme: pick another name`;
  return null;
}

const unquote = (v: string) => v.trim().replace(/^"(.*)"$/s, "$1");

/** The value of an attribute as written: `key: value;` → `value`. */
function rawValue(text: string, loc: ThemeDecl["loc"], key: string): string {
  return unquote(text.slice(loc.start.offset, loc.end.offset).slice(key.length).replace(/^\s*:/, "").replace(/;\s*$/, ""));
}

/** A draft from the source's theme declaration (or a new one based on `parent`). */
export function draftFrom(text: string, decl: ThemeDecl | null, fallbackParent = "default"): ThemeDraft {
  if (!decl) return { name: "my_theme", parent: fallbackParent, keys: {}, palette: {}, kinds: [] };
  const keys: Record<string, string> = {};
  for (const a of decl.attrs) keys[a.key] = rawValue(text, a.loc, a.key);
  const palette: Record<string, string> = {};
  const kinds: string[] = [];
  for (const k of decl.kinds) {
    if (k.name === "palette") for (const a of k.attrs) palette[a.key] = rawValue(text, a.loc, a.key);
    else kinds.push(text.slice(k.loc.start.offset, k.loc.end.offset));
  }
  // A built-in theme with a block (`theme dark { … }`) becomes an own theme based on it.
  return decl.parent ? { name: decl.name, parent: decl.parent, keys, palette, kinds } : { name: "my_theme", parent: decl.name, keys, palette, kinds };
}

const quoteIfNeeded = (key: string, v: string) => (key === "font-family" ? `"${v.replace(/"/g, "")}"` : v);

/** The palette entries that differ from the parent theme's (case-insensitive). */
export function changedPalette(draft: ThemeDraft, parent: Theme | null): [string, string][] {
  const base = parent?.palette ?? {};
  return Object.entries(draft.palette).filter(([k, v]) => v && v.toLowerCase() !== base[k]?.toLowerCase());
}

/** `theme name: parent { … }`: only what differs from the parent, then the kept kind blocks. */
export function themeSource(draft: ThemeDraft): string {
  const parent = themePreset(draft.parent);
  const lines: string[] = [];
  for (const [k, v] of Object.entries(draft.keys)) if (v.trim()) lines.push(`  ${k}: ${quoteIfNeeded(k, v.trim())}`);
  const pal = changedPalette(draft, parent);
  if (pal.length) {
    // Roles in their order, each followed by its tint; own names after them.
    const order = (k: string) => {
      const i = ROLES.indexOf(k.replace(/-soft$/, ""));
      return (i < 0 ? ROLES.length : i) * 2 + (k.endsWith("-soft") ? 1 : 0);
    };
    pal.sort(([a], [b]) => order(a) - order(b));
    lines.push("  palette {", ...pal.map(([k, v]) => `    ${k}: ${v}`), "  }");
  }
  for (const k of draft.kinds) lines.push(`  ${k.trim()}`);
  const head = `theme ${draft.name}: ${draft.parent}`;
  return lines.length ? `${head} {\n${lines.join("\n")}\n}` : head;
}

/** Edits that put the draft into the source: replace its theme declaration, or add one after the header. */
export function themeEdits(text: string, decl: ThemeDecl | null, draft: ThemeDraft): Edit[] {
  const src = themeSource(draft);
  if (decl) return [{ start: decl.loc.start.offset, end: decl.loc.end.offset, text: src }];
  const header = /^[ \t]*diagram\b[^\n]*(\n|$)/m.exec(text);
  const at = header ? header.index + header[0].length : 0;
  const nl = header && !header[1] ? "\n" : "";
  return [{ start: at, end: at, text: `${nl}${src}\n` }];
}
