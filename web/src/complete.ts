/**
 * Autocompletion for the .am editor: what may come next at a text position, with a
 * description of each proposal. Works on the text alone (line by line, tracking `{ }`
 * blocks), so it also helps while the source does not parse. No DOM access: testable.
 */

import { iconNames } from "../../src/icons.js";
import { PALETTE_ROLES, THEMES, THEME_KEYS, THEME_KINDS } from "../../src/render/themes.js";
import { iconKeywords, loadIconTags } from "./icontags.js";

export type CompletionKind = "keyword" | "node" | "flag" | "operator" | "id" | "attribute" | "value" | "type" | "template" | "class" | "field" | "snippet";

export interface Completion {
  /** Shown in the list, matched against what is typed. */
  label: string;
  /** Inserted text; `$0` marks where the cursor goes (default: the end). */
  insert: string;
  kind: CompletionKind;
  /** One line, shown next to the label. */
  detail: string;
  /** Longer explanation (syntax, example), shown for the selected proposal. */
  doc?: string;
  /** Lucide icon to show as its preview. */
  icon?: string;
  /** A colour to show as its preview (palette names). */
  color?: string;
  /** More words it is found by (Lucide icon keywords). */
  keywords?: string[];
}

export interface CompletionResult {
  /** The text from `from` to `to` (what is typed so far) is replaced. */
  from: number;
  to: number;
  /** Typed so far: the filter query. */
  query: string;
  items: Completion[];
  /** Worth opening without being asked, even when nothing is typed yet (e.g. right after `diagram `). */
  eager: boolean;
  /** Optional additions (a node's flags, an edge's label): the statement may also just end here. */
  optional?: boolean;
}

// ---------------------------------------------------------------- language facts

type DiagramType = "fmc-block" | "fmc-state" | "fmc-er" | "fmc-petri";

const TYPES: Record<DiagramType, string> = {
  "fmc-block": "Block diagram: agents (active), storages (passive), channels and access edges.",
  "fmc-state": "State diagram: states joined by directed transitions.",
  "fmc-er": "Entity relationship diagram: entity sets and relations.",
  "fmc-petri": "Petri net: transitions and places joined by arcs, in lanes.",
};

const KINDS: Record<string, { types: DiagramType[]; detail: string; doc: string; flags: string[] }> = {
  agent: {
    types: ["fmc-block"],
    detail: "active component (rectangle)",
    doc: 'agent <id> ["Label"] [human [left|right|top|bottom]] [stacked] [.class] [{ … }]\nA block with child nodes and its own layout is a compound agent.',
    flags: ["human", "stacked"],
  },
  storage: {
    types: ["fmc-block"],
    detail: "passive component (pill)",
    doc: 'storage <id> ["Label"] [stacked] [variant] [.class] [{ … }]\nCan show a Markdown table: table { | a | b | }.',
    flags: ["stacked", "variant"],
  },
  channel: {
    types: ["fmc-block"],
    detail: "shared channel used by several agents",
    doc: 'channel <id> ["Label"] [{ responder: <agent> }]\nA channel circle in its own cell; join agents with `agent -- channel`.',
    flags: [],
  },
  state: {
    types: ["fmc-state"],
    detail: "state (rounded box or circle)",
    doc: 'state <id> ["Label"] [.class] [{ shape: circle; start: true }]\nA block with states and a layout makes sub-states.',
    flags: [],
  },
  entity: {
    types: ["fmc-er"],
    detail: "entity set",
    doc: 'entity <id> ["Name"] [structure] [{ attribute "A1" … }]\nNested entity sets partition it into subsets.',
    flags: ["structure"],
  },
  relation: {
    types: ["fmc-er"],
    detail: "n-ary relation (square), joined with --",
    doc: 'relation <id> ["Qualifier"] [reified] [{ arrow: <participant>|both }]\nArcs: r -- entity.',
    flags: ["reified"],
  },
  place: {
    types: ["fmc-petri"],
    detail: "place (small circle)",
    doc: 'place <id> ["Annotation"] [marked] [stack|return] [{ capacity: 5|inf }]\nA block with a layout makes a place-bordered subnet.',
    flags: ["marked", "stack", "return", "stacked"],
  },
  transition: {
    types: ["fmc-petri"],
    detail: "transition (rectangle)",
    doc: 'transition <id> "Label" ["T2" …]\nSeveral labels: a compact sequence ("..." = ⋮). Spanning columns: a bar. A block with a layout: a subnet.',
    flags: ["stacked"],
  },
  nop: { types: ["fmc-petri"], detail: "NOP (small empty bar)", doc: "nop <id>\nA transition that does nothing (fork, join).", flags: [] },
  lane: {
    types: ["fmc-petri"],
    detail: "swimlane of an agent",
    doc: 'lane <id> "Agent" [stacked] { layout { … } … }\nNo box: the agent\'s name on top, a dashed divider to the next lane.',
    flags: ["stacked"],
  },
};

const FLAGS: Record<string, string> = {
  human: "human agent: stick figure (optionally `human left|right|top|bottom`)",
  stacked: "multiple instances: a second outline behind",
  variant: "dashed outline (structure variance)",
  marked: "a token in the place",
  stack: "stack place (S)",
  return: "return place (R)",
  reified: "reified relation: a circle, itself an entity set",
  structure: "structure entity set: dashed outline around sets and relations",
};

const OPERATORS: Record<DiagramType, [string, string, string][]> = {
  "fmc-block": [
    ["->", "write access", "agent -> storage: the agent writes"],
    ["<-", "read access", "agent <- storage: the agent reads"],
    ["<->", "modify access", "agent <-> storage: reads and writes"],
    ["-o-", "channel", "agent -o- agent: communication channel"],
    ["-R>", "request/response channel", "requester -R> responder"],
    ["<R-", "request/response, reversed", "a <R- b is b -R> a"],
    ["--", "arc to a shared channel", "agent -- channel node"],
  ],
  "fmc-state": [["->", "transition", "state -> state, optionally with a label"]],
  "fmc-er": [
    ["--", "n:m relation", "a -- b (also arcs of a relation node: r -- a)"],
    ["->", "1:n relation", "each element of a takes part exactly once"],
    ["<-", "1:n relation (other way)", "each element of b takes part exactly once"],
    ["<->", "1:1 relation", "a <-> b"],
  ],
  "fmc-petri": [["->", "arc", "place -> transition or transition -> place"]],
};

const SIDES = ["top", "bottom", "left", "right"];

interface AttrInfo {
  detail: string;
  /** Who it applies to: node kinds, "edge", "title", "sizing" or "any-node". */
  on: string[];
  values?: [string, string][];
  /** Values are ids: nodes ("node"), nodes and edge names ("ref"), agents ("agent"), or the participants. */
  ids?: "node" | "ref" | "agent";
  example: string;
}

const NODE = ["any-node"];
/** Nodes that draw an icon or picture (not channels, places, NOPs or relations). */
const ICON_NODES = ["agent", "storage", "state", "entity", "transition", "lane"];
const ATTRS: Record<string, AttrInfo> = {
  fill: { detail: "fill color (edges: of the channel circle)", on: [...NODE, "edge"], example: "fill: #eef3ff", values: colorValues() },
  stroke: { detail: "line color", on: [...NODE, "edge"], example: "stroke: #c0392b", values: colorValues() },
  "stroke-width": { detail: "line width in px", on: [...NODE, "edge"], example: "stroke-width: 2" },
  color: { detail: "text color", on: [...NODE, "edge", "title"], example: "color: #333", values: colorValues() },
  font: { detail: "font family and/or size", on: [...NODE, "edge", "title"], example: 'font: "Inter" 12' },
  "font-family": { detail: "font family", on: [...NODE, "edge", "title"], example: 'font-family: "Inter"' },
  "font-size": { detail: "font size in px", on: [...NODE, "edge", "title"], example: "font-size: 14" },
  label: {
    detail: "label position (side and alignment)",
    on: [...NODE, "edge"],
    example: "label: top center",
    values: [
      ["top", "above (nodes: inside, at the top)"],
      ["bottom", "below"],
      ["left", "left"],
      ["right", "right"],
      ["center", "centered (edges: on the line)"],
      ["start", "aligned to the start of the side"],
      ["end", "aligned to the end of the side"],
    ],
  },
  align: {
    detail: "align with another node / edge",
    on: [...NODE, "edge"],
    ids: "ref",
    example: "align: other top   (edges: align: <edge> or align: <node> <node>)",
  },
  "align-top": { detail: "top side onto another node's top", on: NODE, ids: "node", example: "align-top: other" },
  "align-bottom": { detail: "bottom side onto another node's bottom", on: NODE, ids: "node", example: "align-bottom: other" },
  "align-left": { detail: "left side onto another node's left", on: NODE, ids: "node", example: "align-left: other" },
  "align-right": { detail: "right side onto another node's right", on: NODE, ids: "node", example: "align-right: other" },
  "align-center": { detail: "horizontal center onto another node's", on: NODE, ids: "node", example: "align-center: other" },
  "align-middle": { detail: "vertical middle onto another node's", on: NODE, ids: "node", example: "align-middle: other" },
  "corner-radius": { detail: "corner radius (edges: rounded bends)", on: ["storage", "state", "edge"], example: "corner-radius: 12" },
  "human-size": { detail: "height of the human figure in px", on: ["agent"], example: "human-size: 40" },
  "text-align": {
    detail: "lines of the label inside its text block",
    on: [...NODE, "edge"],
    example: "text-align: center",
    values: [
      ["left", "default for labels with a list"],
      ["center", "also centers list items"],
      ["right", ""],
    ],
  },
  "table-align": {
    detail: "table position inside the storage",
    on: ["storage"],
    example: "table-align: bottom right",
    values: [
      ["top", ""],
      ["bottom", ""],
      ["left", ""],
      ["right", ""],
      ["center", ""],
    ],
  },
  icon: {
    detail: "Lucide icon (lucide.dev/icons), next to the label",
    on: ICON_NODES,
    example: "icon: database",
    get values() {
      return iconNames().map((n): [string, string] => [n, "Lucide icon"]);
    },
  },
  image: { detail: "picture: URL or data URI (CLI: also a file path)", on: ICON_NODES, example: 'image: "logo.png"' },
  "icon-position": {
    detail: "next to the label (top|bottom|left|right) or a spot inside (top left …)",
    on: ICON_NODES,
    example: "icon-position: top right",
    values: [
      ["top", "above the label (default)"],
      ["bottom", "below the label"],
      ["left", "left of the label"],
      ["right", "right of the label"],
      ["top left", "inside, top left corner"],
      ["top right", "inside, top right corner"],
      ["bottom left", "inside, bottom left corner"],
      ["bottom right", "inside, bottom right corner"],
      ["center", "inside, in the middle"],
    ],
  },
  "icon-size": { detail: "icon / picture size in px (default 24 / 32)", on: ICON_NODES, example: "icon-size: 32" },
  "icon-color": { detail: "icon line color (default: the node's stroke)", on: ICON_NODES, example: "icon-color: #0969da", values: colorValues() },
  responder: { detail: "request/response channel toward this agent", on: ["channel"], ids: "agent", example: "responder: server" },
  "r-marker": { detail: "side of the R▶ marker", on: ["edge", "channel"], example: "r-marker: top", values: SIDES.map((s) => [s, ""]) },
  "font-style": { detail: "lane title: normal or italic (default)", on: ["lane"], example: "font-style: normal", values: [["italic", "slanted (default)"], ["normal", "upright"]] },
  "font-weight": { detail: "lane title: normal or bold (default)", on: ["lane"], example: "font-weight: normal", values: [["bold", "bold (default)"], ["normal", "regular"]] },
  border: { detail: "lane: sides with a divider line", on: ["lane"], example: "border: right bottom", values: [["all", "every side"], ["none", "no divider"], ["top", ""], ["right", ""], ["bottom", ""], ["left", ""]] },
  "stroke-dasharray": { detail: "dash pattern of the outline, or of a lane's dividers (none: solid)", on: [...NODE], example: "stroke-dasharray: 8 5", values: [["8 5", "dashes"], ["none", "solid line"]] },
  "route-y": { detail: "where the horizontal part runs: <node> <node> (gap), <node> top|bottom|middle, or an edge", on: ["edge"], ids: "ref", example: "route-y: a b" },
  "min-width": { detail: "smallest box width: px and/or nodes to be as wide as (grows for a longer label)", on: [...NODE], ids: "ref", example: "min-width: 150" },
  "min-height": { detail: "smallest box height: px and/or nodes to be as tall as (grows for a longer label)", on: [...NODE], ids: "ref", example: "min-height: 50" },
  "route-x": { detail: "where the vertical part runs: <node> <node> (gap), <node> left|right|center, or an edge", on: ["edge"], ids: "ref", example: "route-x: a b" },
  "channel-at": {
    detail: "where the channel circle / label sits",
    on: ["edge"],
    example: "channel-at: bend",
    values: [
      ["bend", "on the first bend"],
      ["bend 2", "on the second bend"],
      ["start", "near the from node"],
      ["end", "near the to node"],
      ["middle", "halfway along the path"],
    ],
  },
  "relation-at": {
    detail: "where the relation square sits on the edge",
    on: ["edge"],
    example: "relation-at: middle",
    values: [
      ["bend", "on the first bend"],
      ["bend 2", "on the second bend"],
      ["start", "near the from entity set"],
      ["end", "near the to entity set"],
      ["middle", "halfway along the path"],
    ],
  },
  shape: {
    detail: "states: rounded box or circle; NOPs: bar orientation",
    on: ["state", "entity", "nop"],
    example: "shape: circle",
    values: [
      ["rounded", "rounded box (default)"],
      ["circle", "circle"],
      ["vertical", "NOP: upright bar"],
      ["horizontal", "NOP: flat bar"],
    ],
  },
  start: { detail: "start state (second outline)", on: ["state"], example: "start: true", values: [["true", "a start state"]] },
  capacity: {
    detail: "tokens the place holds",
    on: ["place"],
    example: "capacity: 5",
    values: [
      ["inf", "unlimited (double circle)"],
      ["5", "a number: larger circle, cap. 5"],
    ],
  },
  weight: { detail: "arc weight, drawn as [n]", on: ["edge"], example: "weight: 2" },
  arrow: {
    detail: "relation kind: 1:n toward a participant, both = 1:1",
    on: ["relation"],
    ids: "node",
    example: "arrow: both",
    values: [["both", "1:1 (two participants)"]],
  },
  "card-from": { detail: "cardinality at the from end", on: ["edge"], example: "card-from: 0..n", values: cardinalities() },
  "card-to": { detail: "cardinality at the to end", on: ["edge"], example: "card-to: 1..n", values: cardinalities() },
  "role-from": { detail: "role at the from end", on: ["edge"], example: "role-from: sender" },
  "role-to": { detail: "role at the to end", on: ["edge"], example: "role-to: receiver" },
  display: { detail: "hide the drawn title", on: ["title"], example: "display: none", values: [["none", "keep the title, don't draw it"]] },
};

/** Flags a node kind takes (`marked`, `human`, …), with what they mean. */
export function flagsFor(kind: string): [string, string][] {
  return (KINDS[kind]?.flags ?? []).map((f): [string, string] => [f, FLAGS[f] ?? f]);
}

/** Attributes only some diagram types know (the rest: every type). */
const ONLY_IN: Record<string, string[]> = {
  "card-from": ["fmc-er"],
  "card-to": ["fmc-er"],
  "role-from": ["fmc-er"],
  "role-to": ["fmc-er"],
  "relation-at": ["fmc-er"],
  "channel-at": ["fmc-block", "fmc-state", "fmc-petri"],
  weight: ["fmc-petri"],
  capacity: ["fmc-petri"],
  responder: ["fmc-block"],
  "r-marker": ["fmc-block"],
  "human-size": ["fmc-block"],
  "table-align": ["fmc-block"],
  start: ["fmc-state"],
};

/** An attribute the context menu can offer for one element. */
export interface StyleAttr {
  key: string;
  detail: string;
  example: string;
  /** Suggested values with a note. */
  values: [string, string][];
  ids: "node" | "ref" | "agent" | null;
  color: boolean;
}

/**
 * Attributes that apply to an element of `kind` (a node kind or "edge") in a diagram of `type`;
 * NOP shape values only for NOPs, state shapes only for states / entities.
 */
export function styleAttrs(kind: string, type: string): StyleAttr[] {
  const out: StyleAttr[] = [];
  for (const [key, a] of Object.entries(ATTRS)) {
    const fits = a.on.includes(kind) || (a.on.includes("any-node") && kind !== "edge" && kind !== "title");
    if (!fits || (ONLY_IN[key] && !ONLY_IN[key]!.includes(type))) continue;
    let values = key === "icon" ? [] : (a.values ?? []);
    if (key === "shape") values = values.filter(([v]) => (kind === "nop") === (v === "vertical" || v === "horizontal"));
    out.push({ key, detail: a.detail, example: a.example, values, ids: a.ids ?? null, color: values.some(([v]) => v.startsWith("#")) });
  }
  return out;
}

function colorValues(): [string, string][] {
  return [
    ["#ffffff", "white"],
    ["#1f2328", "near black (default lines and text)"],
    ["#eef3ff", "light blue"],
    ["#fdecea", "light red"],
    ["#e6f4ea", "light green"],
    ["#c0392b", "red"],
    ["#0969da", "blue"],
    ["#1a7f37", "green"],
    ["none", "no color"],
  ];
}

function cardinalities(): [string, string][] {
  return [
    ["0..1", "optional"],
    ["(1)", "exactly one"],
    ["0..n", "any number"],
    ["(1..n)", "at least one"],
  ];
}

const SIZING: [string, string, string][] = [
  ["cell", "cell 160x80", "default size of one matrix cell (W x H)"],
  ["gap", "gap 60 40", "space between columns [and rows]"],
  ["columns", "columns 120 200", "per-column widths"],
  ["rows", "rows 60 80", "per-row heights"],
  ["padding", "padding 24", "space around the scope's content"],
];

const TITLEBLOCK: [string, string][] = [
  ["project", "project name (bold)"],
  ["diagram", "diagram name (default: the title)"],
  ["description", "description (wraps)"],
  ["company", "company"],
  ["creator", "created by"],
  ["reviewer", "reviewed by"],
  ["date", "date"],
  ["version", "version"],
  ["position", "corner: top|bottom and/or left|right"],
  ["frame", "on (border around the drawing) | off"],
];

// ---------------------------------------------------------------- scanning the text

type Block =
  | { type: "root" }
  | { type: "node"; kind: string; id: string }
  | { type: "template"; name: string }
  | { type: "layout" }
  | { type: "table" }
  | { type: "titleblock" }
  | { type: "theme" }
  | { type: "palette" }
  | { type: "sizing" }
  | { type: "style"; target: string }
  | { type: "attrs"; target: string };

interface Decl {
  kind: string;
  id: string;
  label: string | null;
  /** Index of the scope (block) it is declared in. */
  scope: number;
  /** Template it is declared in, if any. */
  template: string | null;
}

interface Scan {
  type: DiagramType | null;
  hasHeader: boolean;
  decls: Decl[];
  templates: Map<string, string[]>;
  /** Instances: node id → template used in its block. */
  uses: Map<string, string>;
  classes: Set<string>;
  edgeNames: Set<string>;
  /** The block stack at the start of the cursor's line (with scope indices). */
  stack: { block: Block; scope: number }[];
}

const STRING = /"(?:[^"\\\n]|\\.)*"?/g;

/** The line without strings (replaced by `""`) and comments. */
function code(line: string): string {
  const noStrings = line.replace(STRING, '""');
  const c = noStrings.indexOf("//");
  return c < 0 ? noStrings : noStrings.slice(0, c);
}

function blockFor(head: string, top: Block): Block {
  const h = head.trim();
  let m: RegExpExecArray | null;
  if (/^layout\b/.test(h)) return { type: "layout" };
  if (/^table\b/.test(h)) return { type: "table" };
  if (/^titleblock\b/.test(h)) return { type: "titleblock" };
  if (/^theme\b/.test(h)) return { type: "theme" };
  if (top.type === "theme" && /^palette$/.test(h)) return { type: "palette" };
  if (top.type === "theme" && (m = /^([a-z]+)$/.exec(h))) return { type: "style", target: m[1]! };
  if (/^sizing\b/.test(h)) return { type: "sizing" };
  if ((m = /^template\s+([A-Za-z_]\w*)/.exec(h))) return { type: "template", name: m[1]! };
  if ((m = /^style\s+(\S+)/.exec(h))) return { type: "style", target: m[1]! };
  if ((m = /^([a-z]+)\s+([A-Za-z_]\w*)/.exec(h)) && KINDS[m[1]!]) return { type: "node", kind: m[1]!, id: m[2]! };
  if (/^partition\b/.test(h)) return { type: "attrs", target: "edge" };
  return { type: "attrs", target: "edge" };
}

function scan(text: string, cursorLine: number): Scan {
  const lines = text.split("\n");
  const result: Scan = {
    type: null,
    hasHeader: false,
    decls: [],
    templates: new Map(),
    uses: new Map(),
    classes: new Set(),
    edgeNames: new Set(),
    stack: [],
  };
  let scopes = 0;
  const stack: { block: Block; scope: number }[] = [{ block: { type: "root" }, scope: scopes++ }];
  const template = () => [...stack].reverse().find((s) => s.block.type === "template")?.block as { name: string } | undefined;
  const scopeOf = () => [...stack].reverse().find((s) => s.block.type === "root" || s.block.type === "node" || s.block.type === "template")!;

  for (let i = 0; i < lines.length; i++) {
    if (i === cursorLine) result.stack = stack.map((s) => ({ ...s }));
    const raw = lines[i]!;
    const top = stack[stack.length - 1]!.block;
    // Table rows are verbatim; only a `}` line closes the table.
    if (top.type === "table") {
      if (/^\s*}/.test(raw)) stack.pop();
      continue;
    }
    const line = code(raw);
    const t = line.trim();
    let m: RegExpExecArray | null;
    if ((m = /^diagram\s+(\S+)/.exec(t))) {
      result.hasHeader = true;
      if (m[1]! in TYPES) result.type = m[1] as DiagramType;
    }
    if ((m = /^template\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/.exec(t))) {
      result.templates.set(m[1]!, m[2]!.split(",").map((p) => p.trim()).filter(Boolean));
    }
    if ((m = /^([a-z]+)\s+([A-Za-z_]\w*)/.exec(t)) && KINDS[m[1]!] && top.type !== "layout") {
      const label = /^[a-z]+\s+\w+\s+"((?:[^"\\]|\\.)*)"/.exec(raw.trim())?.[1] ?? null;
      result.decls.push({ kind: m[1]!, id: m[2]!, label, scope: scopeOf().scope, template: template()?.name ?? null });
    }
    // `use t(…)` on its own line in a node block, or inline: `agent x { use t(…) }`.
    if ((m = /(?:^|[{;\s])use\s+([A-Za-z_]\w*)/.exec(t))) {
      const inline = /^([a-z]+)\s+([A-Za-z_]\w*)/.exec(t);
      const owner = inline && KINDS[inline[1]!] ? inline[2]! : ([...stack].reverse().find((s) => s.block.type === "node")?.block as { id: string } | undefined)?.id;
      if (owner) result.uses.set(owner, m[1]!);
    }
    for (const c of raw.matchAll(/(?:^|\s)\.([A-Za-z_][\w-]*)/g)) if (!/^\s*\|/.test(raw)) result.classes.add(c[1]!);
    for (const n of line.matchAll(/#([A-Za-z_]\w*)/g)) result.edgeNames.add(n[1]!);

    // Blocks: a leading `}` closes, a `{` left open at the end of the line opens.
    let rest = t;
    while (rest.startsWith("}")) {
      if (stack.length > 1) stack.pop();
      rest = rest.slice(1).trim();
    }
    let depth = 0;
    let openAt = -1;
    for (let k = 0; k < rest.length; k++) {
      if (rest[k] === "{") {
        if (depth === 0) openAt = k;
        depth++;
      } else if (rest[k] === "}") depth = Math.max(0, depth - 1);
    }
    if (depth > 0) {
      const block = blockFor(rest.slice(0, openAt), stack[stack.length - 1]!.block);
      const isScope = block.type === "node" || block.type === "template";
      stack.push({ block, scope: isScope ? scopes++ : stack[stack.length - 1]!.scope });
    }
  }
  if (cursorLine >= lines.length) result.stack = stack.map((s) => ({ ...s }));
  return result;
}

// ---------------------------------------------------------------- proposals

const kw = (label: string, detail: string, insert = label + " ", doc?: string): Completion => ({ label, insert, kind: "keyword", detail, doc });

function statementStarters(s: Scan, block: Block): Completion[] {
  const type = s.type;
  const items: Completion[] = [];
  if (!s.hasHeader) {
    items.push({ label: "diagram", insert: "diagram ", kind: "keyword", detail: "header: diagram <type> \"Title\"", doc: "Must be the first statement. Types: fmc-block, fmc-state, fmc-er, fmc-petri." });
  }
  for (const [kind, k] of Object.entries(KINDS)) {
    if (type && !k.types.includes(type)) continue;
    items.push({ label: kind, insert: `${kind} `, kind: "node", detail: k.detail, doc: k.doc });
  }
  items.push({ label: "layout", insert: "layout {\n  $0\n}", kind: "snippet", detail: "layout matrix of this scope", doc: "One line per row, one id per cell. Repeat an id to span cells, . = empty, ... = ellipsis.\nlayout {\n  a  .  b\n  c  c  b\n}" });
  if (block.type === "node") {
    if (block.kind === "entity") items.push(kw("attribute", "attribute of the entity set", 'attribute "$0"', 'attribute "name" (listed as - name)'));
    if (block.kind === "storage") items.push({ label: "table", insert: "table {\n  | $0 |  |\n  | --- | --- |\n}", kind: "snippet", detail: "Markdown table in the storage", doc: "| a | b |\n| --- | :-: |   (alignment row: :-- left, :-: center, --: right)\n| 1 | 2 |" });
    if (s.templates.size) items.push(kw("use", "insert a template's body", "use ", "use name(\"arg\", …)"));
    items.push(...attrKeys(block.kind, s));
  }
  if (block.type === "template") items.push(...attrKeys("any-node", s));
  items.push(kw("style", "style rule: kind, .class or id", "style ", "style agent { fill: #eef3ff }\nstyle .critical { stroke: #c0392b }\nstyle <id> { … }"));
  items.push({ label: "sizing", insert: "sizing { $0 }", kind: "snippet", detail: "cell size, gaps, column/row sizes, padding", doc: "sizing { cell 160x80  gap 60 40  columns 120 200  rows 60  padding 24 }" });
  if (block.type === "root") {
    items.push({ label: "template", insert: "template $0() {\n}", kind: "snippet", detail: "reusable node body with parameters", doc: 'template name(param, other = "default") {\n  layout { … }\n  agent a "{param}"\n}\nUse it in a node block: agent x { use name("value") }' });
    items.push({ label: "theme", insert: "theme ", kind: "keyword", detail: "look of the diagram: a built-in theme or your own", doc: `theme dark\ntheme pastel { font-scale: 1.1; line-scale: 1.5 }\ntheme corp: dark { storage { fill: #3b2f00 } }\nBuilt in: ${THEMES.map((t) => t.name).join(", ")}` });
    items.push({ label: "titleblock", insert: "titleblock {\n  project: $0\n}", kind: "snippet", detail: "blueprint title block", doc: "titleblock {\n  project: …\n  description: …\n  creator: …; reviewer: …\n  date: …; version: …\n}" });
  }
  if (type === "fmc-er") items.push(kw("partition", "orthogonal partitioning of an entity set", "partition ", 'partition entity[.side]: part_a part_b "criterion"'));
  // Starting an edge: from any node.
  for (const n of nodeIds(s)) items.push({ label: n.id, insert: `${n.id} `, kind: "id", detail: `edge from ${n.label ?? n.id}`, doc: `${n.kind} ${n.id}` });
  return items;
}

/** Node ids usable in edges: declared ids plus template instances (instance.child). */
function nodeIds(s: Scan): { id: string; kind: string; label: string | null }[] {
  const out = s.decls.filter((d) => !d.template).map((d) => ({ id: d.id, kind: d.kind, label: d.label }));
  for (const [inst, tpl] of s.uses) {
    for (const d of s.decls.filter((x) => x.template === tpl)) out.push({ id: `${inst}.${d.id}`, kind: d.kind, label: d.label });
  }
  const seen = new Set<string>();
  return out.filter((d) => !seen.has(d.id) && (seen.add(d.id), true));
}

function templateItems(s: Scan): Completion[] {
  return [...s.templates].map(([name, params]) => ({
    label: name,
    insert: params.length ? `${name}("$0")` : `${name}()`,
    kind: "template" as const,
    detail: `template ${name}(${params.join(", ")})`,
  }));
}

function attrKeys(target: string, s: Scan): Completion[] {
  const kindOf = (t: string) => (KINDS[t] ? t : s.decls.find((d) => d.id === t)?.kind ?? null);
  const kind = target === "edge" || target === "title" || target === "any-node" ? target : kindOf(target);
  const items: Completion[] = [];
  for (const [key, a] of Object.entries(ATTRS)) {
    const fits =
      kind === null || target.startsWith(".")
        ? true
        : a.on.includes(kind) || (a.on.includes("any-node") && kind !== "edge" && kind !== "title");
    if (!fits) continue;
    // ER edges carry relation squares (relation-at), the other types channels/labels (channel-at).
    if (key === (s.type === "fmc-er" ? "channel-at" : "relation-at")) continue;
    items.push({ label: key, insert: `${key}: `, kind: "attribute", detail: a.detail, doc: a.example });
  }
  // Attributes only this kind of target has (capacity, shape, channel-at, …) first.
  const specific = (key: string) => (kind && ATTRS[key]!.on.includes(kind) && !ATTRS[key]!.on.includes("any-node") ? 0 : 1);
  return items.sort((x, y) => specific(x.label) - specific(y.label));
}

/** The current theme's named colours (set by the editor after each render). */
let palette: Record<string, string> = {};
export function setPalette(p: Record<string, string>) {
  palette = p;
}

/** The palette as colour values: roles first, each followed by its `-soft` tint. */
function paletteItems(): Completion[] {
  return Object.entries(palette).map(([name, c]) => {
    const role = PALETTE_ROLES[name.replace(/-soft$/, "")];
    const soft = name.endsWith("-soft");
    return { label: name, insert: name, kind: "value" as const, color: c, detail: `${c} · ${soft ? "light tint, for fills" : role ?? "theme colour"}`, doc: "A colour of the theme's palette: it changes with the theme." };
  });
}

/** Palette roles as classes (`.error`), unless the diagram defines a class of that name. */
function roleClassItems(s: Scan): Completion[] {
  return Object.entries(PALETTE_ROLES)
    .filter(([r]) => !s.classes.has(r))
    .map(([r, d]) => ({ label: `.${r}`, insert: `.${r}`, kind: "class" as const, detail: `palette: ${d}`, ...(palette[r] ? { color: palette[r] } : {}) }));
}

const COLOR_KEYS = new Set(["fill", "stroke", "color", "icon-color"]);

function attrValues(key: string, s: Scan): Completion[] {
  const a = ATTRS[key];
  if (!a) return [];
  const items: Completion[] = key === "icon" ? iconItems() : (a.values ?? []).map(([v, d]) => ({ label: v, insert: v, kind: "value" as const, detail: d || key, ...(v.startsWith("#") ? { color: v } : {}) }));
  if (COLOR_KEYS.has(key)) items.unshift(...paletteItems());
  if (a.ids) {
    for (const n of nodeIds(s)) {
      if (a.ids === "agent" && n.kind !== "agent") continue;
      items.push({ label: n.id, insert: n.id, kind: "id", detail: `${n.kind} ${n.label ?? ""}`.trim() });
    }
    if (a.ids === "ref") for (const e of s.edgeNames) items.push({ label: e, insert: e, kind: "id", detail: "named edge (#name)" });
    if (key === "align") {
      for (const side of [...SIDES, "center", "middle"]) items.push({ label: side, insert: side, kind: "value", detail: `align the ${side} side` });
    }
  }
  // Every attribute: back to the theme's value (drops earlier style rules' values).
  items.push({ label: "default", insert: "default", kind: "value", detail: "theme value (undo styles above)" });
  return items;
}

function idItems(s: Scan, detail: (n: { kind: string; label: string | null }) => string): Completion[] {
  return nodeIds(s).map((n) => ({ label: n.id, insert: n.id, kind: "id" as const, detail: detail(n) }));
}

// ---------------------------------------------------------------- entry point

/**
 * Proposals at `pos`, or null where there is nothing to propose (in a string, a comment,
 * a table row, or a position where a new name is expected).
 */
export function complete(text: string, pos: number): CompletionResult | null {
  const lineStart = text.lastIndexOf("\n", pos - 1) + 1;
  const before = text.slice(lineStart, pos);
  const lineNo = text.slice(0, lineStart).split("\n").length - 1;
  const s = scan(text, lineNo);
  const top = s.stack[s.stack.length - 1]?.block ?? { type: "root" };

  // Not inside a string or a comment.
  if ((before.replace(/\\./g, "").match(/"/g)?.length ?? 0) % 2 === 1) return null;
  if (code(before).length < before.replace(STRING, '""').length) return null;
  if (top.type === "table") return null;

  const word = /[A-Za-z_][\w-]*$|$/.exec(before)![0];
  const token = /\S*$/.exec(before)![0];
  const at = (from: number, items: Completion[], eager = false): CompletionResult | null =>
    items.length ? { from: lineStart + from, to: pos, query: before.slice(from), items, eager } : null;
  const wordFrom = before.length - word.length;
  const c = code(before);

  // Inside an inline `{ … }` on this line: attributes.
  const open = c.lastIndexOf("{");
  if (open >= 0 && c.indexOf("}", open) < 0) {
    const head = c.slice(0, open).trim();
    let target = "edge";
    let m: RegExpExecArray | null;
    if ((m = /^style\s+(\S+)/.exec(head))) target = m[1]!;
    else if ((m = /^([a-z]+)\s+(\w+)/.exec(head)) && KINDS[m[1]!]) target = m[1]!;
    else if (/^sizing\b/.test(head)) return sizingItems(c.slice(open + 1), before, lineStart, pos);
    else if (/^theme\b/.test(head)) {
      // `theme corp: dark { storage { fi|`: the kind's style attributes.
      const inner = c.slice(open + 1);
      const kind = /^theme\b[^{]*\{.*?\b([a-z]+)\s*$/.exec(head)?.[1];
      if (!kind) return themeKeyItems(inner, wordFrom, at);
      if (kind === "palette") return paletteKeyItems(inner, wordFrom, at);
      target = kind;
    } else if (top.type === "theme" && head === "palette") return paletteKeyItems(c.slice(open + 1), wordFrom, at);
    else if (top.type === "theme" && /^[a-z]+$/.test(head)) target = head;
    else if (head === "" && top.type === "node") target = top.kind;
    return attrContext(c.slice(open + 1), target, s, before, lineStart, pos);
  }

  switch (top.type) {
    case "layout": {
      const scope = s.stack[s.stack.length - 1]!.scope;
      const ids = s.decls.filter((d) => d.scope === scope).map((d) => d.id);
      const items: Completion[] = [
        ...ids.map((id) => ({ label: id, insert: id, kind: "id" as const, detail: "node of this scope", doc: "Repeat an id in neighbouring cells to span them." })),
        { label: ".", insert: ".", kind: "value", detail: "empty cell" },
        { label: "...", insert: "...", kind: "value", detail: "ellipsis: more of the same (⋯)" },
      ];
      return at(before.length - token.length, items);
    }
    case "titleblock": {
      if (/(^|;)\s*[\w-]*$/.test(c)) {
        return at(wordFrom, TITLEBLOCK.map(([f, d]) => ({ label: f, insert: `${f}: `, kind: "field" as const, detail: d })));
      }
      const pos2 = /position:\s*[\w ]*$/.test(c);
      if (pos2) return at(wordFrom, ["top", "bottom", "left", "right"].map((v) => ({ label: v, insert: v, kind: "value" as const, detail: "corner" })), true);
      if (/frame:\s*\w*$/.test(c)) return at(wordFrom, [{ label: "on", insert: "on", kind: "value", detail: "border around the drawing" }, { label: "off", insert: "off", kind: "value", detail: "only the block" }], true);
      return null;
    }
    case "theme":
      return themeKeyItems(c, wordFrom, at);
    case "palette":
      return paletteKeyItems(c, wordFrom, at);
    case "sizing":
      return sizingItems(c, before, lineStart, pos);
    case "style":
    case "attrs":
      return attrContext(c, top.type === "style" ? top.target : top.target, s, before, lineStart, pos);
  }

  // Statement level (root, node, template body).
  const trimmed = c.trimStart();
  const indent = c.length - trimmed.length;
  const tokens = trimmed.split(/\s+/);
  const first = tokens[0] ?? "";
  const nth = tokens.length - 1; // index of the token being typed

  if (nth === 0) {
    // Typing the first word: statement starters (and attributes inside node blocks).
    if (/^[A-Za-z_][\w-]*$|^$/.test(first)) return at(indent, statementStarters(s, top));
    return null;
  }

  // Attribute line inside a node block: `label: …`.
  const attrLine = /^([a-z][\w-]*)\s*:\s*(.*)$/.exec(trimmed);
  if (attrLine && ATTRS[attrLine[1]!] && top.type !== "root") return valueAt(attrLine[1]!, attrLine[2]!, s, before, lineStart, pos);

  if (first === "diagram" && nth === 1) {
    return at(wordFrom, (Object.keys(TYPES) as DiagramType[]).map((t) => ({ label: t, insert: `${t} "$0"`, kind: "type" as const, detail: TYPES[t] })), true);
  }
  if (first === "use" && nth === 1) return at(wordFrom, templateItems(s), true);
  if (first === "style" && nth === 1) {
    const items: Completion[] = [];
    for (const [kind, k] of Object.entries(KINDS)) if (!s.type || k.types.includes(s.type)) items.push({ label: kind, insert: `${kind} { $0 }`, kind: "node", detail: `all ${kind} nodes` });
    items.push({ label: "edge", insert: "edge { $0 }", kind: "keyword", detail: "all edges" });
    items.push({ label: "title", insert: "title { $0 }", kind: "keyword", detail: "the diagram title (color, font, display: none)" });
    if (s.type === "fmc-er") items.push({ label: "partition", insert: "partition { $0 }", kind: "keyword", detail: "partition arcs and triangles" });
    for (const cls of s.classes) items.push({ label: `.${cls}`, insert: `.${cls} { $0 }`, kind: "class", detail: "style class" });
    items.push({ label: ".name", insert: ".$0 { }", kind: "snippet", detail: "define a new class" });
    for (const n of nodeIds(s)) items.push({ label: n.id, insert: `${n.id} { $0 }`, kind: "id", detail: `only ${n.kind} ${n.label ?? n.id}` });
    for (const e of s.edgeNames) items.push({ label: e, insert: `${e} { $0 }`, kind: "id", detail: "only this named edge" });
    return at(before.length - token.length, items, true);
  }
  if (first === "partition") {
    const dot = token.lastIndexOf(".");
    if (dot > 0) {
      const items: Completion[] = SIDES.map((side) => ({ label: side, insert: side, kind: "value" as const, detail: nth === 1 ? `triangle on the ${side} side` : `arc ends at the ${side} side`, doc: `${token.slice(0, dot)}.${side}, or a point on it: ${token.slice(0, dot)}.${side}_30` }));
      return at(before.length - token.length + dot + 1, items, true);
    }
    if (nth === 1 || trimmed.includes(":")) return at(wordFrom, idItems(s, (n) => `${n.kind} ${n.label ?? ""}`).filter((i) => s.decls.find((d) => d.id === i.label)?.kind !== "relation"), true);
    return null;
  }
  if (KINDS[first]) {
    // kind id ["Label"] flags…: after the id, propose flags, classes and a block.
    if (nth === 1) return null; // a new id
    if (tokens[nth - 1] === "human") {
      return at(wordFrom, ["left", "right", "top", "bottom"].map((v) => ({ label: v, insert: v, kind: "value" as const, detail: `figure ${v} of the label` })), true);
    }
    const items: Completion[] = KINDS[first].flags.map((f) => ({ label: f, insert: f, kind: "flag" as const, detail: FLAGS[f]! }));
    for (const cls of s.classes) items.push({ label: `.${cls}`, insert: `.${cls}`, kind: "class", detail: "style class" });
    items.push(...roleClassItems(s));
    items.push({ label: "{ }", insert: "{ $0 }", kind: "snippet", detail: "attributes, or a block with child nodes" });
    if (!/"/.test(trimmed)) items.unshift({ label: '"Label"', insert: '"$0"', kind: "snippet", detail: "label (default: the id)" });
    return optional(at(before.length - token.length, items, true));
  }
  if (first === "theme") {
    // `theme corp: |`: the built-in theme an own theme starts from.
    if ((nth === 2 && /:$/.test(tokens[1]!)) || (nth === 3 && tokens[2] === ":") || (nth === 1 && /:/.test(token))) {
      return at(wordFrom, THEMES.map((t) => ({ label: t.name, insert: t.name, kind: "value" as const, detail: `start from ${t.name}: ${t.description}` })), true);
    }
    if (nth !== 1) return null;
    return at(wordFrom, THEMES.map((t) => ({ label: t.name, insert: t.name, kind: "value" as const, detail: t.description, doc: `theme ${t.name}\ntheme ${t.name} { ${Object.keys(THEME_KEYS).slice(0, 2).join(": …; ")}: … }` })), true);
  }
  if (["template", "titleblock", "layout", "sizing", "table", "attribute", "diagram", "use"].includes(first)) return null;

  // An edge: <from> <op> <to> ["label"] [#name] [.class] [{ … }]
  const ops = OPERATORS[s.type ?? "fmc-block"];
  const isOp = (t: string) => ops.some(([o]) => o === t) || ["-r>", "<r-"].includes(t);
  if (nth === 1) {
    return at(before.length - token.length, ops.map(([o, name, doc]) => ({ label: o, insert: `${o} `, kind: "operator" as const, detail: name, doc })), true);
  }
  if (nth >= 2 && isOp(tokens[1]!)) {
    if (nth === 2) {
      const dot = token.lastIndexOf(".");
      if (dot > 0) {
        // A port (`a.top`, `a.bottom_25`) or a node inside a template instance.
        const base = token.slice(0, dot);
        const items: Completion[] = SIDES.map((side) => ({ label: side, insert: side, kind: "value" as const, detail: `attach at the ${side} side`, doc: `${base}.${side}, or a point on it: ${base}.${side}_25 (0–100)` }));
        for (const n of nodeIds(s)) if (n.id.startsWith(base + ".")) items.unshift({ label: n.id.slice(base.length + 1), insert: n.id.slice(base.length + 1), kind: "id", detail: `${n.kind} ${n.label ?? ""}`.trim() });
        return at(before.length - token.length + dot + 1, items, true);
      }
      return at(before.length - token.length, idItems(s, (n) => `to ${n.kind} ${n.label ?? ""}`.trim()).map((i) => ({ ...i, insert: `${i.insert} ` })), true);
    }
    const items: Completion[] = [];
    if (!/"/.test(tokens.slice(3).join(" "))) items.push({ label: '"label"', insert: '"$0"', kind: "snippet", detail: "edge label" });
    items.push({ label: "#name", insert: "#$0", kind: "snippet", detail: "name the edge (for align and style)" });
    for (const cls of s.classes) items.push({ label: `.${cls}`, insert: `.${cls}`, kind: "class", detail: "style class" });
    items.push(...roleClassItems(s));
    items.push({ label: "{ }", insert: "{ $0 }", kind: "snippet", detail: "edge attributes (label, align, channel-at, …)" });
    return optional(at(before.length - token.length, items, true));
  }
  return null;
}

function optional(r: CompletionResult | null): CompletionResult | null {
  return r && { ...r, optional: true };
}

/** Inside `theme <name> { … }`: its keys while one is typed. */
function themeKeyItems(c: string, wordFrom: number, at: (from: number, items: Completion[], eager?: boolean) => CompletionResult | null): CompletionResult | null {
  if (/(background|fill|stroke|color|subnet-fill)\s*:\s*[\w-]*$/.test(c)) return at(wordFrom, paletteItems());
  if (!/(^|[;{])\s*[\w-]*$/.test(c)) return null;
  return at(wordFrom, [
    ...Object.entries(THEME_KEYS).map(([k, d]) => ({ label: k, insert: `${k}: `, kind: "attribute" as const, detail: d })),
    { label: "palette", insert: "palette { $0 }", kind: "snippet" as const, detail: "the theme's named colours", doc: "palette { primary: #1d4ed8; brand: #00a884 }\nUse them as colours (stroke: brand) and classes (.brand)." },
    ...THEME_KINDS.map((k) => ({ label: k, insert: `${k} { $0 }`, kind: "snippet" as const, detail: `style of every ${k}`, doc: `${k} { fill: …; stroke-width: … }` })),
  ]);
}

/** Inside a theme's `palette { … }`: the roles (with their current colour) while a name is typed. */
function paletteKeyItems(c: string, wordFrom: number, at: (from: number, items: Completion[], eager?: boolean) => CompletionResult | null): CompletionResult | null {
  if (!/(^|[;{])\s*[\w-]*$/.test(c)) return null;
  return at(wordFrom, Object.entries(PALETTE_ROLES).map(([k, d]) => ({ label: k, insert: `${k}: `, kind: "attribute" as const, detail: d, ...(palette[k] ? { color: palette[k] } : {}), doc: `${k}: #… (its tint ${k}-soft is mixed from it, unless you set ${k}-soft too)` })));
}

function sizingItems(c: string, before: string, lineStart: number, pos: number): CompletionResult | null {
  const word = /[A-Za-z_][\w-]*$|$/.exec(before)![0];
  // A property name, unless the previous word expects numbers.
  const prev = /(\w+)\s+[\d x]*$/.exec(c)?.[1];
  if (prev && SIZING.some(([k]) => k === prev) && !/[A-Za-z]$/.test(c)) return null;
  const items = SIZING.map(([k, ex, d]) => ({ label: k, insert: `${k} `, kind: "attribute" as const, detail: d, doc: ex }));
  return { from: pos - word.length, to: pos, query: word, items, eager: false };
}

function attrContext(inside: string, target: string, s: Scan, before: string, lineStart: number, pos: number): CompletionResult | null {
  // The attribute being written: after the last `;` (or the start).
  const seg = inside.slice(inside.lastIndexOf(";") + 1);
  if (/^\s*use\s+\w*$/.test(seg)) {
    const word = /\w*$/.exec(before)![0];
    return { from: pos - word.length, to: pos, query: word, items: templateItems(s), eager: true };
  }
  const m = /^\s*([a-z][\w-]*)\s*:\s*(.*)$/.exec(seg);
  if (m) return valueAt(m[1]!, m[2]!, s, before, lineStart, pos);
  const word = /[A-Za-z_][\w-]*$|$/.exec(before)![0];
  if (!/^\s*[\w-]*$/.test(seg)) return null;
  const items = attrKeys(target, s);
  if (KINDS[target] && s.templates.size) items.unshift(kw("use", "insert a template's body", "use ", 'use name("arg", …)'));
  // Right after `{ ` or `; `: the attribute names.
  return items.length ? { from: pos - word.length, to: pos, query: word, items, eager: /[{;]\s+$/.test(before) } : null;
}

function valueAt(key: string, value: string, s: Scan, before: string, lineStart: number, pos: number): CompletionResult | null {
  void lineStart;
  const items = attrValues(key, s);
  if (!items.length) return null;
  const word = /[#\w.()-]*$/.exec(before)![0];
  return { from: pos - word.length, to: pos, query: word, items, eager: value.trim() === "" || /\s$/.test(value) };
}

// ---------------------------------------------------------------- filtering

/**
 * Rank proposals for `query`: label prefix first, then words in the label, then letters in
 * order (fuzzy), then a match in the description. Empty query: all, in their order.
 */
/** Every Lucide icon as a value proposal, with its keywords once loaded (see icontags.ts). */
export function iconItems(): Completion[] {
  loadIconTags();
  return iconNames().map((n) => {
    const keywords = iconKeywords(n);
    return { label: n, insert: n, kind: "value" as const, detail: "Lucide icon", icon: n, ...(keywords?.length ? { keywords } : {}) };
  });
}

/** The keyword of `item` that `query` matches best (shown beside icons found by a keyword). */
export function matchedKeyword(item: Completion, query: string): string | null {
  const q = query.toLowerCase().trim();
  if (!q || !item.keywords || item.label.toLowerCase().includes(q)) return null;
  return item.keywords.find((k) => k === q) ?? item.keywords.find((k) => k.startsWith(q)) ?? item.keywords.find((k) => k.includes(q)) ?? null;
}

export function filter(items: Completion[], query: string): Completion[] {
  const q = query.toLowerCase();
  if (!q) return items;
  const scored: [number, number, Completion][] = [];
  items.forEach((item, i) => {
    const label = item.label.toLowerCase();
    const kw = item.keywords;
    let score = 0;
    if (label === q) score = 100;
    else if (label.startsWith(q)) score = 80;
    else if (label.split(/[-_.]/).some((w) => w.startsWith(q))) score = 60;
    else if (label.includes(q)) score = 50;
    else if (kw?.includes(q)) score = 45;
    else if (kw?.some((k) => k.split(/[\s-]/).some((w) => w.startsWith(q)))) score = 40;
    else if (subsequence(q, label)) score = 30;
    else if (kw?.some((k) => k.includes(q))) score = 15;
    else if (`${item.detail} ${item.doc ?? ""}`.toLowerCase().includes(q)) score = 10;
    if (score) scored.push([score, i, item]);
  });
  return scored.sort((a, b) => b[0] - a[0] || a[1] - b[1]).map(([, , item]) => item);
}

function subsequence(q: string, s: string): boolean {
  let i = 0;
  for (const ch of s) if (ch === q[i]) i++;
  return i === q.length;
}
