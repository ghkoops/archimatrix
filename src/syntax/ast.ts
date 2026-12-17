/** Source position (1-based line/column, 0-based offset). */
export interface Position {
  offset: number;
  line: number;
  column: number;
}

export interface Range {
  start: Position;
  end: Position;
}

export type AttrValue = string | number;

export interface Attr {
  kind: "attr";
  key: string;
  values: AttrValue[];
  loc: Range;
}

export interface LayoutCell {
  /** `null` for an empty cell (`.`) or an ellipsis (`...`). */
  id: string | null;
  /** `...`: three dots for "more of the same" (FMC), drawn in an otherwise empty cell. */
  ellipsis?: true;
  loc: Range;
}

export interface LayoutRow {
  cells: LayoutCell[];
  loc: Range;
}

export interface TableRow {
  /** Cell texts (trimmed, `\|` unescaped); a separator row holds `---`, `:--`, `:-:`, `--:`. */
  cells: string[];
  loc: Range;
}

/** `table { | a | b | ... }` inside a storage. */
export interface Table {
  kind: "table";
  rows: TableRow[];
  loc: Range;
}

export interface Layout {
  kind: "layout";
  rows: LayoutRow[];
  loc: Range;
}

export type SizingProp =
  | { name: "cell"; width: number; height: number; loc: Range }
  | { name: "gap"; column: number; row: number; loc: Range }
  | { name: "columns"; sizes: number[]; loc: Range }
  | { name: "rows"; sizes: number[]; loc: Range }
  | { name: "padding"; value: number; loc: Range };

export interface Sizing {
  kind: "sizing";
  props: SizingProp[];
  loc: Range;
}

/**
 * `agent`/`storage`: FMC block diagrams; `state`: FMC state diagrams; `entity`/`relation`: FMC ER
 * diagrams; `transition`/`place`/`nop`/`lane`: FMC Petri nets.
 */
export type NodeKind = "agent" | "storage" | "channel" | "state" | "entity" | "relation" | "transition" | "place" | "nop" | "lane";
/**
 * `reified`: relation drawn inside a circle (an entity set); `structure`: dashed structure entity set;
 * `marked`: place with a token; `stack` / `return`: stack and return places of Petri nets.
 */
export type NodeFlag = "human" | "stacked" | "variant" | "reified" | "structure" | "marked" | "stack" | "return";

export interface NodeDecl {
  kind: "node";
  nodeKind: NodeKind;
  id: string;
  label: string | null;
  /** All label strings; several on a transition make a compact sequence (T1, T2, …). */
  labels: string[];
  /** A compact sequence with places between its transitions (`"T1" () "T2"`): labels and places in order. */
  sequence?: SequenceItem[];
  /** Attributes of each label's row in a compact sequence (`"T1" { icon: x } "T2"`), by label index. */
  labelAttrs?: (Attr[] | null)[];
  /** Declared inside an arc chain (`[t "T"]`, `(p)`). */
  inline?: true;
  /** An anonymous place in an arc chain (`()`): its id is generated (`()1`) and can't be written. */
  anonymous?: true;
  flags: NodeFlag[];
  /** Position of the human figure relative to the label (`human left`); null = default. */
  humanSide: Side | null;
  /** Style classes applied with `.name`, in order. */
  classes: string[];
  classLocs: Range[];
  body: Statement[];
  loc: Range;
  idLoc: Range;
}

/** A transition's label in a compact sequence, or a place between two of them (`()`, `(marked)`). */
export type SequenceItem = string | { place: true; marked: boolean };

export type Side = "top" | "bottom" | "left" | "right";

export interface Endpoint {
  id: string;
  side: Side | null;
  /** Position along the side in percent (`a.bottom_25`); null = center. */
  offset: number | null;
  loc: Range;
}

/**
 * Edge operators:
 * - `->`  write access (agent → storage)
 * - `<-`  read access (storage → agent)
 * - `<->` modify access (agent ↔ storage)
 * - `-o-` channel (agent ↔ agent)
 * - `-R>` request/response channel (requester → responder)
 * - `<R-` request/response channel (responder ← requester); normalized to `-R>` in the model
 */
export type EdgeOp = "->" | "<-" | "<->" | "-o-" | "-R>" | "<R-" | "--";

export interface Edge {
  kind: "edge";
  from: Endpoint;
  op: EdgeOp;
  to: Endpoint;
  label: string | null;
  /** Optional name (`#name`), so other edges can refer to it (`align: name`). */
  id: string | null;
  idLoc: Range | null;
  /** Style classes applied with `.name`, in order. */
  classes: string[];
  classLocs: Range[];
  attrs: Attr[];
  loc: Range;
  /** Set on the arcs the model generates for `partition` (index into `Model.partitions`). */
  partition?: number;
  /** One of the arcs of an arc chain or list (`a -> b -> c`, `a, b -> c`). */
  chain?: true;
  /** Set by the model: the node whose block the edge is written in (for scoped styles). */
  scope?: string;
}

/** `title` styles the diagram title (`style title { display: none }`). */
export type StyleSelector = NodeKind | "edge" | "title" | "partition" | { id: string } | { class: string };

export interface StyleRule {
  kind: "style";
  selector: StyleSelector;
  attrs: Attr[];
  loc: Range;
  /** Set by the model: the node whose block the rule is written in (it applies only inside). */
  scope?: string;
}

export interface TemplateParam {
  name: string;
  default: string | null;
  loc: Range;
}

/** `template name(params) { … }`: a reusable node body (top level only). */
export interface Template {
  kind: "template";
  name: string;
  nameLoc: Range;
  params: TemplateParam[];
  body: Statement[];
  loc: Range;
}

/** `use name("arg", …)` inside a node block: the template's body, ids scoped to that node. */
export interface Use {
  kind: "use";
  name: string;
  nameLoc: Range;
  args: string[];
  loc: Range;
}

/** `titleblock { key: value … }` (top level). */
export interface TitleBlockDecl {
  kind: "titleblock";
  attrs: Attr[];
  loc: Range;
}

/** `attribute "A1"` inside an entity set (ER diagrams). */
export interface AttributeLine {
  kind: "attribute";
  text: string;
  loc: Range;
}

/** `partition e[.side]: a b ["label"]`: orthogonal partitioning of entity set `e` (ER diagrams). */
export interface Partition {
  kind: "partition";
  of: Endpoint;
  /** The parts; a port (`a.right`) says where the arc ends. */
  parts: Endpoint[];
  label: string | null;
  classes: string[];
  classLocs: Range[];
  attrs: Attr[];
  loc: Range;
}

/** `theme <name> { … }`: the diagram's look (a built-in theme plus overrides). */
/** `theme <name> [: <parent>] { … }`: a built-in theme, or an own one made from `parent`. */
export interface ThemeDecl {
  kind: "theme";
  name: string;
  nameLoc: Range;
  /** The built-in theme an own theme starts from (`theme corp: dark`). */
  parent: string | null;
  parentLoc: Range | null;
  /** Keys for the whole diagram (`background`, `font-scale`, …). */
  attrs: Attr[];
  /** Styles of single element kinds (`storage { fill: … }`). */
  kinds: ThemeKind[];
  loc: Range;
}

export interface ThemeKind {
  kind: "themeKind";
  name: string;
  nameLoc: Range;
  attrs: Attr[];
  loc: Range;
}

export type Statement =
  | ThemeDecl
  | Layout
  | Sizing
  | NodeDecl
  | Edge
  | StyleRule
  | Attr
  | Table
  | Template
  | Use
  | TitleBlockDecl
  | AttributeLine
  | Partition;

export interface Diagram {
  kind: "diagram";
  type: string;
  title: string | null;
  body: Statement[];
  loc: Range;
}
