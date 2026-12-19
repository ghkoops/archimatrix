import { parse } from "./syntax/parser.js";
import { buildModel, type Model, type ModelNode, type TitleBlock, styleScopes } from "./model.js";
import { AmError, error, hasErrors, warning, type Diagnostic } from "./diagnostics.js";
import { iconBox, isCircle, sequenceLayout, isSmall, layoutModel, type Box, type LayoutOptions, type LayoutResult } from "./layout/grid.js";
import { lucideIcon, iconSvg } from "./icons.js";
import { routeEdges, type RoutedEdge } from "./layout/route.js";
import { applyAttrs, defaultTheme, resolveStyle, type Style, type Theme } from "./render/theme.js";
import { themeOf } from "./render/themes.js";
import { sketchSvg } from "./render/sketch.js";
import { drawTitleBlock, measureTitleBlock, type TitleBlockLayout } from "./render/titleblock.js";
import { ASCII_MEASURE, asciiArt } from "./render/ascii.js";
import { estimateTextWidth } from "./render/text.js";
import { attrs, esc, textBlock } from "./render/svg.js";
import { lineWidth, plainText, parseInline, wrapRich } from "./render/rich.js";
import { diagramTypeNames, getDiagramType, registerDiagramType, type RenderContext } from "./diagrams/registry.js";
import { fmcBlock } from "./diagrams/fmc-block/index.js";
import { fmcState } from "./diagrams/fmc-state/index.js";
import { fmcEr } from "./diagrams/fmc-er/index.js";
import { fmcPetri } from "./diagrams/fmc-petri/index.js";

registerDiagramType(fmcBlock);
registerDiagramType(fmcState);
registerDiagramType(fmcEr);
registerDiagramType(fmcPetri);

export interface SizeOptions {
  /**
   * Output size in px. With only `width` or only `height` the other follows the aspect ratio;
   * with both the diagram fits inside (aspect ratio kept). `scale` multiplies the natural size.
   * The drawing itself is unchanged (the SVG's viewBox stays); only its displayed size changes.
   */
  width?: number;
  height?: number;
  scale?: number;
}

export interface ImageOptions {
  /**
   * Turns the `image:` value of a node into the picture's address, e.g. a local file into a
   * data URI (the CLI does this). Return null to leave it out. Default: used as it is.
   */
  resolveImage?: (href: string) => string | null;
}

export interface ThemeOptions {
  /**
   * A built-in theme by name (`dark`, `blueprint`, …; see `THEMES`), used instead of the one the
   * source names with `theme <name>` or starts its own theme from (`theme corp: <name>`); the
   * source's block (`theme x { … }`) still applies.
   * An explicit `theme` object wins over both.
   */
  themeName?: string;
  /**
   * The canvas colour, instead of the theme's: e.g. `transparent` (or `none`) to show the page
   * behind the diagram. Everything else keeps the theme's colours; tints are still mixed from the
   * theme's own background, so pick a theme that suits the page (`themeName: "dark"` on dark pages).
   */
  background?: string;
}

export type RenderOptions = LayoutOptions & SizeOptions & ImageOptions & ThemeOptions;

/** Displayed size for a natural size `w`×`h`. */
export function outputSize(w: number, h: number, o: SizeOptions = {}): { width: number; height: number } {
  const k =
    o.width && o.height ? Math.min(o.width / w, o.height / h) :
    o.width ? o.width / w :
    o.height ? o.height / h :
    (o.scale ?? 1);
  return { width: Math.round(w * k), height: Math.round(h * k) };
}

export interface CompileResult {
  model: Model | null;
  layout: LayoutResult | null;
  diagnostics: Diagnostic[];
  /** The theme the diagram is drawn with (see `RenderOptions.themeName`). */
  theme: Theme;
}

/** The theme for `model`: `options.theme`, else the named built-in theme plus the source's overrides. */
function themeFor(model: Model, options: RenderOptions, diagnostics: Diagnostic[]): Theme {
  if (options.theme) return options.theme;
  return themeOf(model.theme, diagnostics, options.themeName);
}

/** Parse, validate and lay out a diagram. Never throws on invalid input. */
export function compile(source: string, options: RenderOptions = {}): CompileResult {
  const { ast, diagnostics } = parse(source);
  if (!ast) return { model: null, layout: null, diagnostics, theme: options.theme ?? defaultTheme };

  const { model, diagnostics: modelDiags } = buildModel(ast);
  diagnostics.push(...modelDiags);

  const type = getDiagramType(model.type);
  if (!type) {
    diagnostics.push(
      error(`Unknown diagram type "${model.type}". Supported: ${diagramTypeNames().join(", ")}`, ast.loc),
    );
    return { model, layout: null, diagnostics, theme: options.theme ?? defaultTheme };
  }
  diagnostics.push(...type.validate(model));
  diagnostics.push(...checkPositionAttrs(model));

  const theme = themeFor(model, options, diagnostics);
  // Report unknown style attributes once.
  // Rules for edges only (`style edge`, `style <edge name>`, a class only edges use) are checked as edge attributes.
  const edgeNames = new Set(model.edges.flatMap((e) => (e.id === null ? [] : [e.id])));
  const edgeClasses = new Set(model.edges.flatMap((e) => e.classes));
  const nodeClasses = new Set([...model.nodes.values()].flatMap((n) => n.classes));
  const ruleTarget = (sel: (typeof model.styles)[number]["selector"]): "node" | "edge" | null =>
    sel === "edge" || (typeof sel === "object" && "id" in sel && edgeNames.has(sel.id)) ||
    (typeof sel === "object" && "class" in sel && edgeClasses.has(sel.class) && !nodeClasses.has(sel.class))
      ? "edge"
      : null;
  for (const r of model.styles) applyAttrs(theme.styles.agent, r.attrs, diagnostics, ruleTarget(r.selector));
  for (const nd of model.nodes.values()) applyAttrs(theme.styles.agent, nd.attrs, diagnostics, "node");
  for (const e of model.edges) applyAttrs(theme.styles.edge, e.attrs, diagnostics, "edge");

  const layout = layoutModel(model, { ...options, theme }, diagnostics);
  diagnostics.push(...checkIcons(model, layout));
  diagnostics.sort((a, b) => (a.range?.start.offset ?? Infinity) - (b.range?.start.offset ?? Infinity));
  return { model, layout, diagnostics, theme };
}

/** What `render` returns: the SVG (null on errors), and for editors the layout and edge paths. */
export interface RenderResult {
  svg: string | null;
  diagnostics: Diagnostic[];
  theme: Theme;
  /** Boxes and matrix geometry; null on errors. */
  layout: LayoutResult | null;
  /** Each edge's path by its index in the model (SVG `data-edge`); empty on errors. */
  routes: { index: number; points: { x: number; y: number }[] }[];
}

/** Render to SVG. Returns diagnostics instead of throwing; `svg` is null on errors. */
export function render(source: string, options: RenderOptions = {}): RenderResult {
  const { model, layout, diagnostics, theme } = compile(source, options);
  if (!model || !layout || hasErrors(diagnostics)) return { svg: null, diagnostics, theme, layout: null, routes: [] };
  const out: { routes?: RoutedEdge[] } = {};
  const svg = toSvg(model, layout, { ...options, theme }, out);
  const routes = (out.routes ?? []).map((r) => ({ index: model.edges.indexOf(r.edge), points: r.points.map((p) => ({ x: p.x, y: p.y })) }));
  return { svg, diagnostics, theme, layout, routes };
}

/**
 * Render to ASCII art (plain text; the title block is left out). Layout and routing are the
 * same as for SVG, with text measured in characters. `text` is null on errors.
 */
export function renderAscii(source: string, options: Omit<RenderOptions, "measureText"> = {}): { text: string | null; diagnostics: Diagnostic[] } {
  const { model, layout, diagnostics, theme } = compile(source, { ...options, measureText: ASCII_MEASURE });
  if (!model || !layout || hasErrors(diagnostics)) return { text: null, diagnostics };
  const routes = routeEdges(model, layout.boxes, layout.lanes, layout.headers, layout.shapes, layout.radii, layout.symbols);
  return { text: asciiArt(model, layout, routes, theme), diagnostics };
}

/** Render to SVG or throw an `AmError` carrying all diagnostics. */
export function renderSvg(source: string, options: RenderOptions = {}): string {
  const { svg, diagnostics } = render(source, options);
  if (svg === null) throw new AmError(diagnostics);
  return svg;
}

/** FMC "more of the same": three dots centered on `x`, `y`. */
function ellipsisDots(e: { x: number; y: number; dir: "horizontal" | "vertical" | "down" | "up" }, color: string): string {
  // Unit step between dots; diagonals keep the same 7px spacing.
  const d = 7 / Math.SQRT2;
  const [sx, sy] = ({ horizontal: [7, 0], vertical: [0, 7], down: [d, d], up: [d, -d] } as const)[e.dir];
  return [-1, 0, 1].map((k) => `<circle${attrs({ cx: e.x + k * sx, cy: e.y + k * sy, r: 2, fill: color })}/>`).join("");
}

/** Clearance between the title block and the diagram; canvas margin around frame/block. */
const TITLE_BLOCK_GAP = 12;
const SHEET_MARGIN = 8;

/**
 * Put the title block into its corner of the drawing. If the corner isn't free, the
 * drawing grows (downwards for a bottom block, upwards for a top one) so nothing is covered.
 * With `frame`, a border is drawn around the drawing and the block sits in its corner.
 * Updates `bounds` to the final sheet size.
 */
function placeTitleBlock(
  tb: TitleBlock,
  l: TitleBlockLayout | null,
  bounds: { x0: number; y0: number; x1: number; y1: number },
  occupied: Box[],
  theme: Theme,
): string[] {
  const out: string[] = [];
  if (l) {
    bounds.x1 = Math.max(bounds.x1, bounds.x0 + l.w);
    const at = () => ({
      x: tb.horizontal === "right" ? bounds.x1 - l.w : bounds.x0,
      y: tb.vertical === "bottom" ? bounds.y1 - l.h : bounds.y0,
      w: l.w,
      h: l.h,
    });
    const g = TITLE_BLOCK_GAP;
    const hits = (b: Box) =>
      occupied.some((o) => o.x < b.x + b.w + g && o.x + o.w > b.x - g && o.y < b.y + b.h + g && o.y + o.h > b.y - g);
    if (hits(at())) {
      if (tb.vertical === "bottom") bounds.y1 += l.h + g;
      else bounds.y0 -= l.h + g;
    }
    out.push(drawTitleBlock(l, at(), theme.styles.agent, theme.background));
  }
  if (tb.frame) {
    out.unshift(
      `<rect${attrs({
        x: bounds.x0,
        y: bounds.y0,
        width: bounds.x1 - bounds.x0,
        height: bounds.y1 - bounds.y0,
        fill: "none",
        stroke: theme.styles.agent.stroke,
        "stroke-width": 1.5,
      })}/>`,
    );
  }
  bounds.x0 -= SHEET_MARGIN;
  bounds.y0 -= SHEET_MARGIN;
  bounds.x1 += SHEET_MARGIN;
  bounds.y1 += SHEET_MARGIN;
  return out;
}

/** Space kept between content outside the layout (e.g. edge labels) and the canvas border. */
const CANVAS_MARGIN = 8;

function toSvg(model: Model, layout: LayoutResult, options: RenderOptions, out?: { routes?: RoutedEdge[] }): string {
  const theme = options.theme ?? defaultTheme;
  const type = getDiagramType(model.type)!;
  const bounds = { x0: 0, y0: 0, x1: layout.width, y1: layout.height };
  /** Drawn areas outside node boxes (labels, markers): the title block must not cover them. */
  const extents: Box[] = [];
  const routes = routeEdges(model, layout.boxes, layout.lanes, layout.headers, layout.shapes, layout.radii, layout.symbols);
  if (out) out.routes = routes;
  const ctx: RenderContext = {
    model,
    layout,
    theme,
    routes,
    measure: options.measureText ?? estimateTextWidth,
    edgeStyle: (r) =>
      resolveStyle(theme, model.styles, r.edge.partition !== undefined ? "partition" : "edge", r.edge.id, r.edge.classes, r.edge.attrs, styleScopes(model, r.edge.scope)),
    extend: (b) => {
      extents.push(b);
      // Keep a margin around content that sticks out of the layout.
      bounds.x0 = Math.min(bounds.x0, b.x - CANVAS_MARGIN);
      bounds.y0 = Math.min(bounds.y0, b.y - CANVAS_MARGIN);
      bounds.x1 = Math.max(bounds.x1, b.x + b.w + CANVAS_MARGIN);
      bounds.y1 = Math.max(bounds.y1, b.y + b.h + CANVAS_MARGIN);
    },
  };

  const nodes = [...model.nodes.values()].sort((a, b) => a.depth - b.depth);
  // Title: bold by default; Markdown inside it still applies.
  const titleStyle = layout.title?.style ?? theme.styles.agent;
  const body = [
    "", // background, added below once the canvas size is known
    layout.title
      ? textBlock(
          wrapRich(layout.title.text, Infinity, titleStyle, options.measureText ?? estimateTextWidth).map((l) => ({
            ...l,
            runs: l.runs.map((r) => ({ ...r, bold: true })),
          })),
          layout.title.x,
          layout.title.y - layout.title.fontSize * 0.35,
          titleStyle,
          "start",
        )
      : "",
    ...nodes.map((nd) => withIcon(type.renderNode(ctx, nd, layout.boxes.get(nd.id)!), nd, ctx, options)),
    ...layout.ellipses.map((e) => ellipsisDots(e, theme.styles.agent.stroke)),
  ];
  // data-edge: the edge's index in the model (declaration order), e.g. for linking it to its source line.
  body.push(...routes.map((r) => type.renderEdge(ctx, r).replace(/^<g\b/, `<g data-edge="${model.edges.indexOf(r.edge)}"`)));

  if (model.titleBlock) {
    const measure = options.measureText ?? estimateTextWidth;
    const tbl = measureTitleBlock(model.titleBlock, theme.styles.agent, measure);
    // Everything drawn so far, which the block must not cover.
    const occupied: Box[] = [...layout.boxes.values(), ...extents];
    if (layout.title) {
      const tw = lineWidth({ runs: parseInline(layout.title.text), indent: 0, list: false }, titleStyle, measure);
      occupied.push({ x: layout.title.x, y: layout.title.y - layout.title.fontSize, w: tw, h: layout.title.fontSize * 1.3 });
    }
    for (const r of routes) {
      for (let i = 0; i + 1 < r.points.length; i++) {
        const [p, q] = [r.points[i]!, r.points[i + 1]!];
        occupied.push({ x: Math.min(p.x, q.x) - 2, y: Math.min(p.y, q.y) - 2, w: Math.abs(q.x - p.x) + 4, h: Math.abs(q.y - p.y) + 4 });
      }
    }
    body.push(...placeTitleBlock(model.titleBlock, tbl, bounds, occupied, theme));
  }

  const x0 = Math.floor(bounds.x0);
  const y0 = Math.floor(bounds.y0);
  const w = Math.ceil(bounds.x1) - x0;
  const h = Math.ceil(bounds.y1) - y0;
  const canvas = options.background ?? theme.background;
  body[0] = /^(transparent|none)$/i.test(canvas) ? "" : `<rect${attrs({ x: x0 || undefined, y: y0 || undefined, width: "100%", height: "100%", fill: canvas })}/>`;
  const title = model.title ? `<title>${esc(plainText(parseInline(model.title)))}</title>\n` : "";
  return (
    `<svg xmlns="http://www.w3.org/2000/svg"${attrs({ ...outputSize(w, h, options), viewBox: `${x0} ${y0} ${w} ${h}` })}>\n` +
    title +
    sketchSvg(body.join("\n"), theme.roughness ?? 0) +
    `\n</svg>\n`
  );
}

export { parse, buildModel, layoutModel, routeEdges, registerDiagramType, AmError };
export { formatDiagnostics, hasErrors } from "./diagnostics.js";
export { format } from "./format.js";
export { defaultTheme } from "./render/theme.js";
export { THEMES, THEME_KEYS, THEME_KINDS, PALETTE_ROLES, buildTheme, themeOf, preset as themePreset } from "./render/themes.js";
export { estimateTextWidth } from "./render/text.js";
export type { Diagnostic } from "./diagnostics.js";
export type { Theme, Style } from "./render/theme.js";
export type { MeasureText } from "./render/text.js";
export type { DiagramType, RenderContext } from "./diagrams/registry.js";
export type { Model, ModelNode } from "./model.js";
export type { LayoutResult, ScopeGrid, Box } from "./layout/grid.js";
export type * from "./syntax/ast.js";

/**
 * `channel-at` places a channel (block diagrams) or an edge's label; ER edges carry a relation
 * square instead, placed with `relation-at`. Each name belongs to its diagram types.
 */
/** Nodes that draw no icon or picture: small symbols (channels, places, NOPs) and ER relations. */
const iconless = (n: ModelNode) => isSmall(n) || n.kind === "relation";

/** Warnings for `icon` / `image` where they are not drawn, or both on one node. */
function checkIcons(model: Model, layout: LayoutResult): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const n of model.nodes.values()) {
    const s = layout.styles.get(n.id);
    if (!s || (!s.icon && !s.image)) continue;
    const at = n.attrs.find((a) => a.key === "icon" || a.key === "image")?.loc ?? n.idLoc;
    if (iconless(n)) out.push(warning(`Icons and pictures are not drawn on ${n.kind === "relation" ? "relations" : `${n.kind}s`} ("${n.id}")`, at));
    else if (layout.shapes.has(n.id)) out.push(warning(`Icons and pictures are not drawn on nodes with a non-rectangular area ("${n.id}")`, at));
    else if (s.icon && s.image) out.push(warning(`"${n.id}" has both an icon and a picture; only the picture is drawn`, at));
  }
  return out;
}

/** Add the node's icon or picture (see `iconBox`) to its rendered group. */
function withIcon(svg: string, n: ModelNode, ctx: RenderContext, options: RenderOptions): string {
  const s = ctx.layout.styles.get(n.id);
  const box = ctx.layout.boxes.get(n.id);
  if (!s || !box || iconless(n) || ctx.layout.shapes.has(n.id)) return svg;
  // A compact sequence: each row with an icon draws it (see sequenceRows).
  const marks = n.sequence
    ? sequenceLayout(n, box, s, ctx.measure).flatMap((r) => (r.icon ? [mark(r.icon, iconBox(n, r.icon, r.box, r.lines, ctx.measure, false))] : []))
    : s.icon || s.image
      ? [mark(s, iconBox(n, s, box, ctx.layout.labels.get(n.id) ?? wrapRich(n.label, Infinity, s, ctx.measure), ctx.measure, isCircle(n, s)))]
      : [];
  const all = marks.join("");
  return all ? svg.replace(/<\/g>$/, `${all}</g>`) : svg;

  function mark(st: Style, b: Box | null): string {
    if (!b) return "";
    if (st.image) {
      const href = options.resolveImage ? options.resolveImage(st.image) : st.image;
      if (href === null) return "";
      return `<image${attrs({ href, x: b.x, y: b.y, width: b.w, height: b.h, preserveAspectRatio: "xMidYMid meet", class: "am-image" })}/>`;
    }
    const icon = lucideIcon(st.icon!);
    return icon ? iconSvg(icon, b.x, b.y, b.w, st.iconColor ?? st.stroke) : "";
  }
}

function checkPositionAttrs(model: Model): Diagnostic[] {
  const er = model.type === "fmc-er";
  const all = [
    ...model.edges.filter((e) => e.partition === undefined).flatMap((e) => e.attrs),
    ...model.styles.flatMap((r) => r.attrs),
    ...[...model.nodes.values()].flatMap((n) => n.attrs),
  ];
  const out: Diagnostic[] = [];
  for (const a of all) {
    if (er && a.key === "channel-at") {
      out.push(error(`ER diagrams have relations, not channels: use relation-at (relation-at: ${a.values.join(" ")})`, a.loc));
    } else if (!er && a.key === "relation-at") {
      out.push(error(`relation-at belongs to ER diagrams; use channel-at here (channel-at: ${a.values.join(" ")})`, a.loc));
    }
  }
  return out;
}
