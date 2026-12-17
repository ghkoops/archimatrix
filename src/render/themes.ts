import type { Attr, Range, ThemeKind } from "../syntax/ast.js";
import { error, warning, type Diagnostic } from "../diagnostics.js";
import { applyAttrs, defaultTheme, type Style, type Theme } from "./theme.js";

type Kind = keyof Theme["styles"];
const NODE_KINDS: Kind[] = ["agent", "storage", "channel", "state", "entity", "relation", "transition", "place", "nop"];
const ALL_KINDS: Kind[] = [...NODE_KINDS, "lane", "edge"];

/** The element kinds a theme can style one by one (`storage { fill: … }` in its block). */
export const THEME_KINDS: readonly string[] = ALL_KINDS;

/** What a preset changes, over the default theme. */
interface Preset {
  description: string;
  background?: string;
  subnetFill?: string;
  /** For every node kind, every kind (`all`, edges and lanes too), or one kind. */
  nodes?: Partial<Style>;
  all?: Partial<Style>;
  kinds?: Partial<Record<Kind, Partial<Style>>>;
  /** Multiply font sizes / line widths. */
  fontScale?: number;
  lineScale?: number;
  /** Hand-drawn outlines (see `Theme.roughness`). */
  roughness?: number;
  /** The theme's colour roles (see `PALETTE_ROLES`). */
  palette: Palette;
  /** How much of a role goes into its `-soft` tint (default: 0.13 on light, 0.24 on dark backgrounds). */
  softMix?: number;
}

/**
 * Colour roles every built-in theme defines. Each also has a `-soft` variant (`primary-soft`), a
 * light (on dark themes: dark) tint for fills, mixed from the role and the background.
 */
export const PALETTE_ROLES: Record<string, string> = {
  primary: "main colour: the key elements",
  secondary: "second colour: supporting elements",
  tertiary: "third colour: a further group",
  accent: "stands out: highlights, the path to look at",
  info: "informational, neutral notes",
  success: "success, healthy, done",
  warning: "warning, degraded, needs attention",
  error: "error, failure, critical",
  muted: "de-emphasised: optional, external, legacy",
  transient: "changes at run time: parts created, removed or reconnected (structure variance)",
};

type Role = keyof typeof PALETTE_ROLES;
/** Every role; a preset may also fix a role's `-soft` tint instead of mixing it. */
type Palette = Record<Role, string> & Partial<Record<`${Role}-soft`, string>>;

const SANS = "Helvetica, Arial, sans-serif";
const INTER = "Inter, Segoe UI, Helvetica, Arial, sans-serif";
const MONO = "ui-monospace, JetBrains Mono, Menlo, Consolas, monospace";
const SERIF = "Georgia, Times New Roman, serif";
// Handwriting: web fonts if installed, then the handwriting fonts macOS and Windows ship.
// Unquoted: resvg (PNG) skips some stacks of quoted names; multi-word names are valid CSS as they are.
const HAND = "Virgil, Kalam, Patrick Hand, Noteworthy, Segoe Print, Bradley Hand, Ink Free, Comic Sans MS, cursive";

/** Built-in themes: `theme <name>`. */
const PRESETS: Record<string, Preset> = {
  default: {
    description: "Black lines on white, Helvetica (the FMC reference sheets)",
    // Every role from one blue-grey shade scale (100 #eff4f6 … 1000 #0f171a): roles differ in
    // outline and fill strength, not in hue. Structure variance (transient) is black on grey.
    palette: {
      primary: "#538493", // shade-600
      "primary-soft": "#cddee3", // complementary-1
      secondary: "#2e4952", // shade-800
      "secondary-soft": "#eff4f6", // shade-100
      tertiary: "#8db3bf", // shade-400
      "tertiary-soft": "#cedee3", // shade-200
      accent: "#1c2c31", // shade-900
      "accent-soft": "#adc9d1", // shade-300
      info: "#406772", // shade-700
      "info-soft": "#eff4f6", // shade-100
      success: "#6c9dac", // shade-500
      "success-soft": "#cedee3", // shade-200
      warning: "#2e4952", // shade-800
      "warning-soft": "#adc9d1", // shade-300
      error: "#0f171a", // shade-1000
      "error-soft": "#8db3bf", // shade-400
      muted: "#8db3bf", // shade-400
      "muted-soft": "#eff4f6", // shade-100
      transient: "#000000", // structure variance: black outline on a grey fill
      "transient-soft": "#c0c0c0",
    },
  },
  print: {
    description: "Pure black on white with heavier lines and a serif font, for paper",
    palette: { primary: "#1e3a8a", secondary: "#4c1d95", tertiary: "#134e4a", accent: "#7c2d12", info: "#0c4a6e", success: "#14532d", warning: "#78350f", error: "#7f1d1d", muted: "#737373", transient: "#a3a3a3" },
    all: { stroke: "#000000", color: "#000000", fontFamily: SERIF },
    subnetFill: "#f0f0f0",
    lineScale: 1.25,
  },
  mono: {
    description: "Greys and a monospace font, like a technical drawing",
    palette: { primary: "#1a1a1a", secondary: "#404040", tertiary: "#5c5c5c", accent: "#000000", info: "#4a4a4a", success: "#333333", warning: "#6b6b6b", error: "#0d0d0d", muted: "#9a9a9a", transient: "#c0c0c0" },
    background: "#ffffff",
    subnetFill: "#ececec",
    nodes: { fill: "#f6f6f6" },
    all: { stroke: "#3a3a3a", color: "#222222", fontFamily: MONO },
    kinds: { place: { fill: "#ffffff" }, edge: { stroke: "#555555" } },
    fontScale: 0.92,
  },
  pastel: {
    description: "Soft colours per element kind, Inter",
    palette: { primary: "#2563eb", secondary: "#7c3aed", tertiary: "#0d9488", accent: "#db2777", info: "#0284c7", success: "#16a34a", warning: "#d97706", error: "#dc2626", muted: "#64748b", transient: "#c4c4cc" },
    subnetFill: "#eef2f7",
    all: { fontFamily: INTER, color: "#1e293b", stroke: "#334155" },
    kinds: {
      agent: { fill: "#dbeafe", stroke: "#1d4ed8" },
      storage: { fill: "#fef3c7", stroke: "#b45309" },
      channel: { fill: "#ffffff", stroke: "#1d4ed8" },
      state: { fill: "#ede9fe", stroke: "#6d28d9" },
      entity: { fill: "#dcfce7", stroke: "#15803d" },
      relation: { fill: "#ffffff", stroke: "#15803d" },
      transition: { fill: "#e0f2fe", stroke: "#0369a1" },
      place: { fill: "#ffffff", stroke: "#be123c" },
      nop: { stroke: "#0369a1" },
      lane: { stroke: "#94a3b8" },
      edge: { stroke: "#475569", color: "#334155" },
    },
  },
  blueprint: {
    description: "White lines on blueprint blue, monospace",
    palette: { primary: "#ffffff", secondary: "#bfdbfe", tertiary: "#99f6e4", accent: "#fde047", info: "#7dd3fc", success: "#86efac", warning: "#fcd34d", error: "#fca5a5", muted: "#8fb3d9", transient: "#c0cad8" },
    softMix: 0.14,
    background: "#1d3b5e",
    subnetFill: "#25496f",
    nodes: { fill: "#1d3b5e" },
    all: { stroke: "#e6f0ff", color: "#f4f8ff", fontFamily: MONO },
    kinds: { lane: { stroke: "#8fb3d9" }, edge: { stroke: "#cfe0f5" } },
    fontScale: 0.92,
  },
  dark: {
    description: "Light lines on a dark background",
    palette: { primary: "#58a6ff", secondary: "#bc8cff", tertiary: "#39c5cf", accent: "#f78166", info: "#79c0ff", success: "#3fb950", warning: "#d29922", error: "#f85149", muted: "#8b949e", transient: "#6e7681" },
    background: "#0d1117",
    subnetFill: "#1c2330",
    nodes: { fill: "#161b22" },
    all: { stroke: "#c9d1d9", color: "#e6edf3", fontFamily: INTER },
    kinds: { lane: { stroke: "#6e7681" }, edge: { stroke: "#8b949e", color: "#c9d1d9" }, place: { fill: "#0d1117" } },
  },
  sketch: {
    description: "Hand-drawn: wobbly pen lines, warm paper and a handwriting font",
    palette: { primary: "#2f5d8a", secondary: "#7a4e8c", tertiary: "#3d7a6b", accent: "#c8553d", info: "#3b7ea1", success: "#5a8a3a", warning: "#c98a1b", error: "#b23a2e", muted: "#8a7a66", transient: "#b8ae9c" },
    softMix: 0.17,
    background: "#fbf7ee",
    subnetFill: "#f1e9d8",
    nodes: { fill: "#fffdf7" },
    all: { stroke: "#4a3b2a", color: "#3b2f22", fontFamily: HAND },
    kinds: { lane: { stroke: "#a08a6c" } },
    lineScale: 1.15,
    roughness: 1,
  },
  bold: {
    description: "Thick lines and larger text, for slides",
    palette: { primary: "#2563eb", secondary: "#9333ea", tertiary: "#0891b2", accent: "#ea580c", info: "#0284c7", success: "#16a34a", warning: "#f59e0b", error: "#dc2626", muted: "#6b7280", transient: "#b0b0b0" },
    all: { fontFamily: SANS },
    lineScale: 1.6,
    fontScale: 1.15,
  },
};

/** Names and descriptions of the built-in themes, `default` first. */
export const THEMES: { name: string; description: string }[] = Object.entries(PRESETS).map(([name, p]) => ({ name, description: p.description }));

/** Keys a `theme <name> { … }` block takes: they apply to every element kind. */
export const THEME_KEYS: Record<string, string> = {
  background: "canvas colour",
  fill: "node fill",
  stroke: "line colour (nodes, edges, lanes)",
  color: "text colour",
  "font-family": "font of every label",
  "font-scale": "multiply every font size, e.g. 1.2",
  "line-scale": "multiply every line width, e.g. 1.5",
  "subnet-fill": "fill of Petri subnets",
  roughness: "hand-drawn lines: 0 exact, 1 steady hand, 3 hasty",
};

const cloneStyles = (t: Theme): Theme["styles"] =>
  Object.fromEntries(Object.entries(t.styles).map(([k, s]) => [k, { ...s }])) as Theme["styles"];

/** Scale font sizes and line widths; rounded to keep the SVG tidy. */
function scale(styles: Theme["styles"], font: number, line: number) {
  for (const s of Object.values(styles)) {
    if (!s) continue;
    if (font !== 1) s.fontSize = Math.round(s.fontSize * font * 10) / 10;
    if (line !== 1) s.strokeWidth = Math.round(s.strokeWidth * line * 100) / 100;
  }
}

const hex = (c: string): [number, number, number] | null => {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c);
  if (!m) return null;
  const h = m[1]!.length === 3 ? [...m[1]!].map((x) => x + x).join("") : m[1]!;
  return [0, 2, 4].map((i) => Number.parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
};

/** `c` mixed into `bg` by `t` (0–1); null unless both are #rgb / #rrggbb. */
function mix(c: string, bg: string, t: number): string | null {
  const a = hex(c);
  const b = hex(bg);
  if (!a || !b) return null;
  return "#" + a.map((v, i) => Math.round(b[i]! + (v - b[i]!) * t).toString(16).padStart(2, "0")).join("");
}

const isDark = (bg: string) => {
  const c = hex(bg);
  return !!c && 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] < 128;
};

/**
 * The full palette: the given colours (names may refer to other names), plus a `-soft` tint of
 * each that has none of its own: the colour mixed into the background, a little stronger on dark
 * backgrounds so the tint still shows.
 */
function completePalette(base: Record<string, string>, background: string, softMix?: number): Record<string, string> {
  const resolved: Record<string, string> = {};
  for (const [k, v] of Object.entries(base)) resolved[k] = base[v] ?? v;
  const out = { ...resolved };
  for (const [k, v] of Object.entries(resolved)) {
    if (k.endsWith("-soft") || out[`${k}-soft`]) continue;
    out[`${k}-soft`] = mix(v, background, softMix ?? (isDark(background) ? 0.24 : 0.13)) ?? v;
  }
  return out;
}

const COLOR_FIELDS = ["fill", "stroke", "color", "iconColor"] as const;

/** Palette names in a theme's colours replaced by their values. */
function resolvePalette(theme: Theme) {
  const p = theme.palette ?? {};
  for (const s of Object.values(theme.styles)) {
    if (!s) continue;
    for (const f of COLOR_FIELDS) {
      const v = s[f];
      if (v && p[v]) s[f] = p[v];
    }
  }
  theme.background = p[theme.background] ?? theme.background;
  theme.subnetFill = p[theme.subnetFill] ?? theme.subnetFill;
}

/** The default theme with preset `name` applied; null for an unknown name. */
export function preset(name: string): Theme | null {
  const p = PRESETS[name];
  if (!p) return null;
  const styles = cloneStyles(defaultTheme);
  for (const k of ALL_KINDS) {
    const s = styles[k];
    if (!s) continue;
    Object.assign(s, p.all, NODE_KINDS.includes(k) ? p.nodes : undefined, p.kinds?.[k]);
  }
  scale(styles, p.fontScale ?? 1, p.lineScale ?? 1);
  const background = p.background ?? defaultTheme.background;
  return {
    name,
    background,
    subnetFill: p.subnetFill ?? defaultTheme.subnetFill,
    ...(p.roughness ? { roughness: p.roughness } : {}),
    palette: completePalette(p.palette, background, p.softMix),
    styles,
  };
}

const COLOR = /^(#[0-9a-fA-F]{3,8}|[a-zA-Z][\w-]*|(rgb|hsl)a?\(.*\))$/;

/**
 * The theme of a diagram: the preset `name` (null = `default`) with the block's overrides on top:
 * first the keys for every kind, then the styles of single kinds (`kinds`); `font-scale` and
 * `line-scale` scale the result. Unknown names are errors, unknown keys and bad values warnings.
 */
export function buildTheme(name: string | null, overrides: Attr[] = [], diagnostics: Diagnostic[] = [], at?: Range, kindStyles: ThemeKind[] = []): Theme {
  let theme = preset(name ?? "default");
  if (!theme) {
    diagnostics.push(error(`Unknown theme "${name}". Built-in themes: ${THEMES.map((t) => t.name).join(", ")}`, at));
    theme = preset("default")!;
  }
  const kinds = Object.values(theme.styles).filter((s): s is Style => !!s);
  // The palette: the preset's colours (without its derived tints), then the block's `palette { … }`.
  const base: Record<string, string> = { ...PRESETS[theme.name ?? "default"]!.palette };
  for (const k of kindStyles.filter((k) => k.name === "palette")) {
    for (const a of k.attrs) {
      const v = a.values.map(String).join(" ");
      if (!/^[a-zA-Z][\w-]*$/.test(a.key)) diagnostics.push(warning(`"${a.key}" is not a palette name`, a.loc));
      else if (!COLOR.test(v)) diagnostics.push(warning(`"${v}" is not a colour (palette ${a.key})`, a.loc));
      else base[a.key] = v;
    }
  }
  let font = 1;
  let line = 1;
  for (const a of overrides) {
    const v = a.values.map(String).join(" ");
    const color = () => {
      if (COLOR.test(v)) return true;
      diagnostics.push(warning(`"${v}" is not a colour (${a.key})`, a.loc));
      return false;
    };
    const num = () => {
      const x = Number(a.values[0]);
      if (a.values.length === 1 && x > 0) return x;
      diagnostics.push(warning(`${a.key} takes a positive number, e.g. ${a.key}: 1.25`, a.loc));
      return null;
    };
    switch (a.key) {
      case "background":
        if (color()) theme.background = v;
        break;
      case "subnet-fill":
        if (color()) theme.subnetFill = v;
        break;
      case "roughness": {
        const x = Number(a.values[0]);
        if (a.values.length === 1 && x >= 0 && x <= 10) theme.roughness = x;
        else diagnostics.push(warning(`roughness takes a number from 0 (exact lines) to 10, e.g. roughness: 1`, a.loc));
        break;
      }
      case "fill":
        if (color()) for (const k of NODE_KINDS) if (theme.styles[k]) theme.styles[k]!.fill = v;
        break;
      case "stroke":
        if (color()) for (const s of kinds) s.stroke = v;
        break;
      case "color":
        if (color()) for (const s of kinds) s.color = v;
        break;
      case "font-family":
        for (const s of kinds) s.fontFamily = v;
        break;
      case "font-scale":
        font = num() ?? font;
        break;
      case "line-scale":
        line = num() ?? line;
        break;
      default:
        diagnostics.push(warning(`Unknown theme attribute "${a.key}". Known: ${Object.keys(THEME_KEYS).join(", ")}; style single kinds with style rules`, a.loc));
    }
  }
  for (const k of kindStyles) {
    if (k.name === "palette") continue;
    const kind = k.name as Kind;
    const style = ALL_KINDS.includes(kind) ? theme.styles[kind] : undefined;
    if (!style) {
      diagnostics.push(warning(`Unknown element kind "${k.name}" in the theme. Kinds: ${ALL_KINDS.join(", ")}, or palette`, k.nameLoc));
      continue;
    }
    theme.styles[kind] = applyAttrs(style, k.attrs, diagnostics, kind === "edge" ? "edge" : kind === "lane" ? null : "node");
  }
  theme.palette = completePalette(base, base[theme.background] ?? theme.background, PRESETS[theme.name ?? "default"]!.softMix);
  resolvePalette(theme);
  scale(theme.styles, font, line);
  return theme;
}

/** A theme as the source declares it (`theme <name> [: <parent>] { … }`). */
export interface ThemeSpec {
  name: string;
  nameLoc?: Range;
  parent: string | null;
  parentLoc?: Range | null;
  attrs: Attr[];
  kinds: ThemeKind[];
}

/**
 * The theme a declaration describes. `theme dark { … }` adjusts a built-in theme; `theme corp:
 * dark { … }` is an own theme named `corp`, made from `dark`. `base` replaces the built-in theme
 * it starts from (the CLI's `--theme`), keeping the name and the block.
 */
export function themeOf(spec: ThemeSpec | null, diagnostics: Diagnostic[] = [], base?: string): Theme {
  if (!spec) return buildTheme(base ?? null, [], diagnostics);
  const builtIn = spec.parent ?? spec.name;
  if (spec.parent !== null && PRESETS[spec.name]) {
    diagnostics.push(error(`"${spec.name}" is a built-in theme: give your own theme another name (theme my_${spec.name}: ${spec.parent})`, spec.nameLoc));
  } else if (spec.parent === null && !PRESETS[spec.name] && base === undefined) {
    diagnostics.push(error(`Unknown theme "${spec.name}". Built-in themes: ${THEMES.map((t) => t.name).join(", ")}; to make your own, name the theme it starts from: theme ${spec.name}: dark { … }`, spec.nameLoc));
    return buildTheme(null, spec.attrs, diagnostics, undefined, spec.kinds);
  }
  // A base from outside the source is reported without a source position.
  const theme = base !== undefined ? buildTheme(base, spec.attrs, diagnostics, undefined, spec.kinds) : buildTheme(builtIn, spec.attrs, diagnostics, spec.parentLoc ?? spec.nameLoc, spec.kinds);
  if (spec.parent !== null) theme.name = spec.name;
  return theme;
}
