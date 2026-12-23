import type { Attr, AttrValue, StyleRule } from "../syntax/ast.js";
import { warning, type Diagnostic } from "../diagnostics.js";
import { lucideIcon, similarIcons } from "../icons.js";

export type LabelSide = "top" | "bottom" | "left" | "right" | "center";
export type LabelAlign = "start" | "center" | "end";
export type AlignSide = "top" | "bottom" | "left" | "right" | "center" | "middle";
const ALIGN_SIDES = new Set<string>(["top", "bottom", "left", "right", "center", "middle"]);

export interface Style {
  fill: string;
  stroke: string;
  strokeWidth: number;
  color: string;
  fontFamily: string;
  fontSize: number;
  /** Height of the human-agent stick figure in px. */
  humanSize: number;
  /** Smallest box size in px (`min-width`, `min-height`); 0 = only what the label needs. */
  minWidth: number;
  minHeight: number;
  /** Nodes whose (minimum) width / height this node takes at least (`min-width: <node>`). */
  minWidthOf: string[];
  minHeightOf: string[];
  /**
   * Corner radius. Edges: rounded bends (default 8). Nodes: null = default shape
   * (storages rounded as far as possible, agents angular); a number overrides it.
   */
  cornerRadius: number | null;
  /** Where the node label sits (`label: top center`); null = default for the node kind. */
  labelSide: LabelSide | null;
  labelAlign: LabelAlign | null;
  /** How a label's lines line up inside its text block; null = automatic (lists left, else by the label's place). */
  textAlign: "left" | "center" | "right" | null;
  /** Storages with a table: where the table sits in the space the label leaves (null = default). */
  tableX: "left" | "center" | "right" | null;
  tableY: "top" | "center" | "bottom" | null;
  /** `-R>` edges: side of the channel circle the R marker goes on; null = automatic. */
  rMarker: "top" | "bottom" | "left" | "right" | null;
  /** Shared channels (`channel` nodes): the agent requests go to (draws the R marker); null = plain channel. */
  responder: string | null;
  /** Edges: where the channel/label (ER: relation square) sits on the path (`channel-at: bend 2`, ER `relation-at`); null = automatic. */
  channelAt: { at: "start" | "middle" | "end" | "bend"; n: number } | null;
  /** Edges: id of a node or named edge to line the channel/label up with. */
  align: string | null;
  /**
   * Edges: where the path's horizontal (`routeY`) / vertical (`routeX`) part runs, as written:
   * `<node|edge>`, `<node> <node>` (middle of the gap) or `<node> <side>`. null = automatic.
   */
  routeX: string[] | null;
  routeY: string[] | null;
  /**
   * Edges: second node of `align: <a> <b>`; the channel/label lines up with the middle of the
   * gap between the facing sides of `a` and `b`. null = align with `align` itself.
   */
  alignGap: string | null;
  /**
   * Nodes: node to align each box side with (`align: <node> <sides…>`, `align-top: <node>`, …);
   * `center` / `middle`: line up the horizontal / vertical center, keeping the box's size.
   */
  alignTo: Partial<Record<AlignSide, string>>;
  /** Nodes: `align` was given without sides (an error on nodes). */
  alignNoSides: boolean;
  /** State diagram states: rounded box (default) or circle. */
  shape: "rounded" | "circle";
  /** Petri net NOPs: bar orientation (`shape: vertical|horizontal`); null = from the arcs' sides. */
  nopShape: "vertical" | "horizontal" | null;
  /** State diagram states: start state (drawn with a second, thinner outline inside). */
  start: boolean;
  /** Petri net places: capacity (`capacity: 5`, `capacity: inf`); null = 1. */
  capacity: number | "inf" | null;
  /** Petri net arcs: weight (`weight: 2`), drawn as `[2]`; null = 1. */
  weight: number | null;
  /** ER relation nodes: `arrow: <participant>` (1:n, arrow toward it), `arrow: both` (1:1); null = n:m. */
  arrow: string | null;
  /** ER arcs: cardinality range and role at the `from` / `to` end (`card-from: 0..n`). */
  cardFrom: string | null;
  cardTo: string | null;
  roleFrom: string | null;
  roleTo: string | null;
  /** Title only: `display: none` hides it (it stays the SVG `<title>` and the title block's name). */
  display: "block" | "none";
  /** Nodes: a Lucide icon by name (`icon: database`); null = none. */
  icon: string | null;
  /** Nodes: a picture (URL, data URI or, in the CLI, a file path); null = none. */
  image: string | null;
  /**
   * Where the icon / picture sits: `beside` the label (the label block makes room for it), or
   * `inside` the node at a fixed spot (`top left`, `center`, …), independent of the label.
   */
  iconPosition: IconPosition;
  /** Icon / picture size in px; null = default (icon 24, picture 32). */
  iconSize: number | null;
  /** Icon stroke color; null = the node's stroke color. */
  iconColor: string | null;
  /** Petri net lanes: sides with a divider line (`border: right bottom`); null = the sides facing another lane. */
  border: ("top" | "right" | "bottom" | "left")[] | null;
  /** Dash pattern of lines (`stroke-dasharray: 8 5`, `none` = solid); null = default for the kind. */
  strokeDasharray: string | null;
  /** Petri net lanes: title slant and weight; null = the default (bold italic). */
  fontStyle: "normal" | "italic" | null;
  fontWeight: "normal" | "bold" | null;
}

export type IconPosition =
  | { kind: "beside"; side: "top" | "bottom" | "left" | "right" }
  | { kind: "inside"; v: "top" | "middle" | "bottom"; h: "left" | "center" | "right" };

/** `partition`: arcs and triangle of ER partitions (falls back to the edge style). */
export type StyleTarget =
  | "agent"
  | "storage"
  | "channel"
  | "state"
  | "entity"
  | "relation"
  | "transition"
  | "place"
  | "nop"
  | "lane"
  | "edge"
  | "partition";

export interface Theme {
  /** Name of the built-in theme it starts from (`theme <name>`). */
  name?: string;
  background: string;
  /** Fill of Petri subnets (transition- or place-bordered) without a `fill` of their own. */
  subnetFill: string;
  /** Hand-drawn outlines: 0 (or missing) draws exact lines, 1 a steady hand, 3 a hasty one. */
  roughness?: number;
  /**
   * Named colours (`primary`, `primary-soft`, `error`, …): usable wherever a colour goes
   * (`stroke: accent`), and as classes (`.error`: soft fill, strong outline) unless the diagram
   * defines that class itself.
   */
  palette?: Record<string, string>;
  /** Per node kind and for edges; missing `state` / `entity` / `relation` fall back to `storage`. */
  styles: Record<"agent" | "storage" | "edge", Style> &
    Partial<Record<"channel" | "state" | "entity" | "relation" | "transition" | "place" | "nop" | "lane", Style>>;
}

const base: Style = {
  fill: "#ffffff",
  stroke: "#1f2328",
  strokeWidth: 1.5,
  color: "#1f2328",
  fontFamily: "Helvetica, Arial, sans-serif",
  fontSize: 13,
  humanSize: 40,
  minWidth: 0,
  minHeight: 0,
  minWidthOf: [],
  minHeightOf: [],
  cornerRadius: null,
  labelSide: null,
  labelAlign: null,
  textAlign: null,
  align: null,
  alignGap: null,
  routeX: null,
  routeY: null,
  channelAt: null,
  rMarker: null,
  responder: null,
  alignTo: {},
  alignNoSides: false,
  tableX: null,
  tableY: null,
  shape: "rounded",
  nopShape: null,
  start: false,
  display: "block",
  arrow: null,
  capacity: null,
  weight: null,
  cardFrom: null,
  cardTo: null,
  roleFrom: null,
  roleTo: null,
  icon: null,
  image: null,
  iconPosition: { kind: "beside", side: "top" },
  iconSize: null,
  iconColor: null,
  border: null,
  strokeDasharray: null,
  fontStyle: null,
  fontWeight: null,
};

export const defaultTheme: Theme = {
  name: "default",
  background: "#ffffff",
  subnetFill: "#e9ebee",
  styles: {
    // FMC: node outlines are drawn clearly heavier than connections.
    agent: { ...base, strokeWidth: 2 },
    storage: { ...base, strokeWidth: 2 },
    // State diagrams: states are passive nodes like storages.
    state: { ...base, strokeWidth: 2 },
    // ER diagrams: entity sets and relations are passive (value) structures.
    entity: { ...base, strokeWidth: 2 },
    relation: { ...base, strokeWidth: 1.5 },
    // Petri nets: small, light elements.
    transition: { ...base, strokeWidth: 1.5, fontSize: 12 },
    // FMC places have a heavy outline (like the reference sheets).
    place: { ...base, strokeWidth: 2.25, fontSize: 11 },
    nop: { ...base, strokeWidth: 1.5 },
    lane: { ...base, strokeWidth: 1.2 },
    // Shared channels: heavy outline like a node, label as small as an edge's (it names a channel).
    channel: { ...base, strokeWidth: 2, fontSize: 10 },
    // Edge labels are smaller than node labels.
    // `fill` is the channel circle's; none: the canvas background.
    edge: { ...base, fill: "none", strokeWidth: 1, fontSize: 10, cornerRadius: 8 },
  },
};

const KNOWN = new Set(["fill", "stroke", "stroke-width", "color", "font", "font-size", "font-family", "human-size", "corner-radius", "label", "text-align", "align", "align-top", "align-bottom", "align-left", "align-right", "align-center", "align-middle", "table-align", "channel-at", "relation-at", "r-marker", "responder", "shape", "start", "display", "card-from", "card-to", "role-from", "role-to", "arrow", "capacity", "weight", "icon", "image", "icon-position", "icon-size", "icon-color", "border", "stroke-dasharray", "route-x", "route-y", "font-style", "font-weight", "min-width", "min-height"]);
const LABEL_SIDES = new Set(["top", "bottom", "left", "right", "center"]);
const LABEL_ALIGNS = new Set(["start", "center", "end"]);

/** Apply attributes onto a style. Unknown keys produce warnings. */
/**
 * Apply attributes to a style. `target` says what they belong to when known: on edges, a second
 * `align` value is a node (`align: a b`), not a side, so it isn't checked as one.
 */
export function applyAttrs(style: Style, attrs: Attr[], diagnostics?: Diagnostic[], target: "node" | "edge" | null = null): Style {
  const s = { ...style };
  for (const a of attrs) {
    const first = a.values[0];
    if (!KNOWN.has(a.key)) {
      diagnostics?.push(warning(`Unknown attribute "${a.key}"`, a.loc));
      continue;
    }
    // `<key>: default` is handled by the cascade (resolveStyle): nothing to apply here.
    if (isReset(a)) continue;
    switch (a.key) {
      case "fill":
        s.fill = String(first);
        break;
      case "stroke":
        s.stroke = String(first);
        break;
      case "stroke-width":
        s.strokeWidth = toNumber(first, s.strokeWidth);
        break;
      case "color":
        s.color = String(first);
        break;
      case "font-size":
        s.fontSize = toNumber(first, s.fontSize);
        break;
      case "human-size":
        s.humanSize = toNumber(first, s.humanSize);
        break;
      case "min-width":
      case "min-height": {
        // px values and node ids, mixed: the largest wins (ids checked in the model).
        const px = a.values.filter((v) => typeof v === "number" || /^\d+(\.\d+)?(px)?$/.test(String(v))).map((v) => parseFloat(String(v)));
        const ids = a.values.filter((v) => typeof v === "string" && !/^\d+(\.\d+)?(px)?$/.test(v)).map(String);
        if (a.key === "min-width") {
          s.minWidth = Math.max(0, ...px);
          s.minWidthOf = ids;
        } else {
          s.minHeight = Math.max(0, ...px);
          s.minHeightOf = ids;
        }
        break;
      }
      case "corner-radius":
        s.cornerRadius = Math.max(0, toNumber(first, s.cornerRadius ?? 0));
        break;
      case "label": {
        // label: <top|bottom|left|right|center> [start|center|end]
        // The alignment may also be a direction across the side: `bottom left`, `right top`.
        const [side, raw] = a.values.map(String);
        const horizontalSide = side === "top" || side === "bottom" || side === "center";
        const across: Record<string, LabelAlign> = horizontalSide ? { left: "start", right: "end" } : { top: "start", bottom: "end" };
        const align = raw !== undefined ? (across[raw] ?? raw) : undefined;
        if (!side || !LABEL_SIDES.has(side) || (align !== undefined && !LABEL_ALIGNS.has(align)) || a.values.length > 2) {
          const dirs = horizontalSide ? "left|right" : "top|bottom";
          diagnostics?.push(
            warning(
              `Invalid label position "${a.values.join(" ")}" (expected: top|bottom|left|right|center [start|center|end|${side && LABEL_SIDES.has(side) ? dirs : "left|right|top|bottom"}])`,
              a.loc,
            ),
          );
          break;
        }
        s.labelSide = side as LabelSide;
        // No alignment given: the default for the side (nodes: center; edges: towards the line).
        s.labelAlign = (align as LabelAlign | undefined) ?? null;
        break;
      }
      case "text-align":
        if ((first === "left" || first === "center" || first === "right") && a.values.length === 1) s.textAlign = first;
        else diagnostics?.push(warning(`Invalid text-align "${a.values.join(" ")}" (expected: left|center|right)`, a.loc));
        break;
      case "align":
        // Edges: align: <id>, or align: <node> <node> (the gap between them).
        // Nodes: align: <id> <top|bottom|left|right …>.
        s.align = String(first);
        s.alignGap = a.values.length === 2 ? String(a.values[1]) : null;
        s.alignTo = { ...s.alignTo };
        s.alignNoSides = a.values.length < 2;
        for (const side of a.values.slice(1).map(String)) {
          if (ALIGN_SIDES.has(side)) s.alignTo[side as AlignSide] = String(first);
          else if (target !== "edge") diagnostics?.push(warning(`Invalid side "${side}" in align (expected: top|bottom|left|right|center|middle)`, a.loc));
        }
        break;
      case "r-marker": {
        const side = String(first);
        if (!["top", "bottom", "left", "right"].includes(side) || a.values.length > 1) {
          diagnostics?.push(warning(`Invalid r-marker "${a.values.join(" ")}" (expected: top|bottom|left|right)`, a.loc));
          break;
        }
        s.rMarker = side as Style["rMarker"];
        break;
      }
      case "responder":
        s.responder = String(first);
        break;
      case "route-x":
      case "route-y":
        // Checked in the model (ids, sides); here only kept.
        if (a.values.length < 1 || a.values.length > 2) {
          diagnostics?.push(warning(`Invalid ${a.key} "${a.values.join(" ")}" (expected: <id>, <node> <node> or <node> <side>)`, a.loc));
          break;
        }
        s[a.key === "route-x" ? "routeX" : "routeY"] = a.values.map(String);
        break;
      case "channel-at":
      case "relation-at": {
        // channel-at: start | middle | end | bend [n]; relation-at is its name in ER diagrams
        // (where the edge carries a relation square, not a channel).
        const [at, n] = a.values;
        const nth = n === undefined ? 1 : Number(n);
        if (!["start", "middle", "end", "bend"].includes(String(at)) || (n !== undefined && (at !== "bend" || !Number.isInteger(nth) || nth < 1))) {
          diagnostics?.push(warning(`Invalid ${a.key} "${a.values.join(" ")}" (expected: start|middle|end|bend [n])`, a.loc));
          break;
        }
        s.channelAt = { at: at as "start" | "middle" | "end" | "bend", n: nth };
        break;
      }
      case "align-top":
      case "align-bottom":
      case "align-left":
      case "align-right":
      case "align-center":
      case "align-middle":
        // Longhand per side, so different sides can follow different nodes.
        s.alignTo = { ...s.alignTo, [a.key.slice("align-".length)]: String(first) };
        break;
      case "table-align": {
        // table-align: one or two of left|right|top|bottom|center, in any order (`bottom left`).
        const words = a.values.map(String);
        let x: Style["tableX"] = null;
        let y: Style["tableY"] = null;
        let ok = words.length >= 1 && words.length <= 2;
        for (const w of words) {
          if ((w === "left" || w === "right") && x === null) x = w;
          else if ((w === "top" || w === "bottom") && y === null) y = w;
          else if (w !== "center") ok = false;
        }
        if (!ok) {
          diagnostics?.push(warning(`Invalid table-align "${words.join(" ")}" (expected: left|center|right and/or top|center|bottom)`, a.loc));
          break;
        }
        // An axis not given is centered: `left` = left, vertically centered.
        s.tableX = x ?? "center";
        s.tableY = y ?? "center";
        break;
      }
      case "shape": {
        const v = String(first);
        // NOPs: the bar's orientation (only NOPs take these; checked in the model).
        if ((v === "vertical" || v === "horizontal") && a.values.length === 1) {
          s.nopShape = v;
          break;
        }
        if ((v !== "rounded" && v !== "circle") || a.values.length > 1) {
          diagnostics?.push(warning(`Invalid shape "${a.values.join(" ")}" (expected: rounded|circle; NOPs: vertical|horizontal)`, a.loc));
          break;
        }
        s.shape = v;
        break;
      }
      case "border": {
        // Sides of a lane with a divider line: any of top right bottom left, or all / none.
        const words = a.values.map(String);
        const sides = ["top", "right", "bottom", "left"] as const;
        if (words.length === 1 && (words[0] === "all" || words[0] === "none")) s.border = words[0] === "all" ? [...sides] : [];
        else if (words.length && words.every((w) => (sides as readonly string[]).includes(w))) s.border = words as typeof s.border;
        else diagnostics?.push(warning(`Invalid border "${words.join(" ")}" (expected: sides top right bottom left, all or none)`, a.loc));
        break;
      }
      case "font-style":
        if (first === "normal" || first === "italic") s.fontStyle = first;
        else diagnostics?.push(warning(`Invalid font-style "${String(first)}" (expected: normal or italic)`, a.loc));
        break;
      case "font-weight":
        if (first === "normal" || first === "bold") s.fontWeight = first;
        else diagnostics?.push(warning(`Invalid font-weight "${String(first)}" (expected: normal or bold)`, a.loc));
        break;
      case "stroke-dasharray": {
        const words = a.values.map(String);
        if (words.length === 1 && words[0] === "none") s.strokeDasharray = "none";
        else if (words.length && words.every((w) => /^\d+(\.\d+)?$/.test(w))) s.strokeDasharray = words.join(" ");
        else diagnostics?.push(warning(`Invalid stroke-dasharray "${words.join(" ")}" (expected: lengths like 8 5, or none)`, a.loc));
        break;
      }
      case "capacity": {
        const v = String(first);
        const n = Number(v);
        if (v === "inf" || v === "infinite" || v === "∞") s.capacity = "inf";
        else if (Number.isInteger(n) && n >= 1) s.capacity = n === 1 ? null : n;
        else diagnostics?.push(warning(`Invalid capacity "${a.values.join(" ")}" (expected: a number ≥ 1 or inf)`, a.loc));
        break;
      }
      case "weight": {
        const n = Number(first);
        if (Number.isInteger(n) && n >= 1) s.weight = n === 1 ? null : n;
        else diagnostics?.push(warning(`Invalid weight "${a.values.join(" ")}" (expected: a number ≥ 1)`, a.loc));
        break;
      }
      case "arrow":
        s.arrow = a.values.length === 1 ? String(first) : null;
        if (a.values.length !== 1) diagnostics?.push(warning(`Invalid arrow "${a.values.join(" ")}" (expected: <participant id> or both)`, a.loc));
        break;
      case "card-from":
      case "card-to":
      case "role-from":
      case "role-to": {
        const v = a.values.join(" ");
        if (a.key === "card-from") s.cardFrom = v;
        if (a.key === "card-to") s.cardTo = v;
        if (a.key === "role-from") s.roleFrom = v;
        if (a.key === "role-to") s.roleTo = v;
        break;
      }
      case "display": {
        const v = String(first);
        if ((v !== "none" && v !== "block") || a.values.length > 1) {
          diagnostics?.push(warning(`Invalid display "${a.values.join(" ")}" (expected: none|block)`, a.loc));
          break;
        }
        s.display = v;
        break;
      }
      case "start": {
        // start: true|false (also yes|no|on|off)
        const v = String(first);
        if (["true", "yes", "on"].includes(v)) s.start = true;
        else if (["false", "no", "off"].includes(v)) s.start = false;
        else diagnostics?.push(warning(`Invalid start "${a.values.join(" ")}" (expected: true|false)`, a.loc));
        break;
      }
      case "font-family":
        s.fontFamily = a.values.join(" ");
        break;
      case "icon": {
        const name = String(first);
        if (a.values.length > 1 || !lucideIcon(name)) {
          const hint = similarIcons(name);
          diagnostics?.push(
            warning(`Unknown icon "${a.values.join(" ")}" (Lucide icon names, see lucide.dev/icons${hint.length ? `; did you mean ${hint.join(", ")}?` : ""})`, a.loc),
          );
          break;
        }
        s.icon = name;
        break;
      }
      case "image":
        s.image = String(first);
        break;
      case "icon-position": {
        const pos = iconPosition(a.values.map(String));
        if (!pos) {
          diagnostics?.push(
            warning(
              `Invalid icon-position "${a.values.join(" ")}" (expected: top|bottom|left|right next to the label, or two words like top left, bottom center, middle right, or center: a spot inside the node)`,
              a.loc,
            ),
          );
          break;
        }
        s.iconPosition = pos;
        break;
      }
      case "icon-size": {
        const n = toNumber(first, NaN);
        if (!(n > 0) || a.values.length > 1) diagnostics?.push(warning(`Invalid icon-size "${a.values.join(" ")}" (expected: a size in px)`, a.loc));
        else s.iconSize = n;
        break;
      }
      case "icon-color":
        s.iconColor = String(first);
        break;
      case "font": {
        // font: "Family" 12   |   font: 12   |   font: "Family"
        const size = a.values.find((v) => typeof v === "number");
        const family = a.values.filter((v) => typeof v !== "number").join(" ");
        if (size !== undefined) s.fontSize = size as number;
        if (family) s.fontFamily = family;
        break;
      }
    }
  }
  return s;
}

/**
 * `top|bottom|left|right`: next to the label. Two words (`top left`, `left top`, `bottom center`,
 * `middle right`, `center center`) or `center` / `middle`: a spot inside the node.
 */
function iconPosition(words: string[]): IconPosition | null {
  if (words.length === 1) {
    const w = words[0]!;
    if (w === "top" || w === "bottom" || w === "left" || w === "right") return { kind: "beside", side: w };
    if (w === "center" || w === "middle") return { kind: "inside", v: "middle", h: "center" };
    return null;
  }
  if (words.length !== 2) return null;
  let v: "top" | "middle" | "bottom" | null = null;
  let h: "left" | "center" | "right" | null = null;
  const rest: string[] = [];
  for (const w of words) {
    if ((w === "top" || w === "bottom") && !v) v = w;
    else if ((w === "left" || w === "right") && !h) h = w;
    else if (w === "middle" && !v) v = "middle";
    else rest.push(w);
  }
  // `center` fills whichever axis is still open.
  for (const w of rest) {
    if (w !== "center") return null;
    if (!h) h = "center";
    else if (!v) v = "middle";
    else return null;
  }
  return v && h ? { kind: "inside", v, h } : null;
}

function toNumber(v: AttrValue | undefined, fallback: number): number {
  const n = typeof v === "number" ? v : parseFloat(String(v));
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Cascade: theme < `style <kind>` < `style .class` (in the element's class order) < `style <id>` < inline.
 * Within each step, global rules come first, then rules written inside the blocks the element sits
 * in (`scopes`, outermost first), so an inner block wins. `<key>: default` drops every earlier value
 * of that key (back to the theme's).
 */
export function resolveStyle(
  theme: Theme,
  rules: StyleRule[],
  target: StyleTarget,
  id: string | null,
  classes: string[],
  inline: Attr[],
  scopes: string[] = [],
  diagnostics?: Diagnostic[],
): Style {
  const base = target === "partition" ? theme.styles.edge : (theme.styles[target] ?? theme.styles.storage);
  const order = [undefined, ...scopes];
  const inScope = (r: StyleRule) => r.scope === undefined || scopes.includes(r.scope);
  const byScope = (match: (r: StyleRule) => boolean) =>
    order.flatMap((sc) => rules.filter((r) => r.scope === sc && inScope(r) && match(r)).flatMap((r) => r.attrs));
  const attrs = [
    ...byScope((r) => r.selector === target),
    ...classes.flatMap((c) => byScope((r) => typeof r.selector === "object" && "class" in r.selector && r.selector.class === c)),
    ...(id === null ? [] : byScope((r) => typeof r.selector === "object" && "id" in r.selector && r.selector.id === id)),
    ...inline,
  ];
  const p = theme.palette ?? {};
  // A palette name used as a class the diagram doesn't define: soft fill, outline in the colour.
  let start = base;
  for (const c of classes) {
    if (!p[c] || rules.some((r) => typeof r.selector === "object" && "class" in r.selector && r.selector.class === c)) continue;
    // Edges take the line colour only: their channel circle keeps the background.
    const fill = target === "edge" || target === "partition" ? start.fill : (p[`${c}-soft`] ?? p[c]!);
    start = { ...start, fill, stroke: p[c]!, iconColor: p[c]!, ...(c === "muted" ? { color: p[c]! } : {}) };
  }
  const s = applyAttrs(start, withoutReset(attrs), diagnostics);
  // Palette names as colours: `stroke: accent`.
  for (const f of ["fill", "stroke", "color", "iconColor"] as const) {
    const v = s[f];
    if (v && p[v]) s[f] = p[v];
  }
  return s;
}

/** `<key>: default`: back to the theme's value. */
export const isReset = (a: Attr) => a.values.length === 1 && a.values[0] === "default";

/** `<key>: default` removes the earlier values of that key (and itself). */
function withoutReset(attrs: Attr[]): Attr[] {
  const out: Attr[] = [];
  for (const a of attrs) {
    if (isReset(a)) {
      for (let i = out.length - 1; i >= 0; i--) if (out[i]!.key === a.key) out.splice(i, 1);
    } else out.push(a);
  }
  return out;
}
