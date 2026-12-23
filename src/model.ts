import { isReset } from "./render/theme.js";
import { PALETTE_ROLES } from "./render/themes.js";
import type {
  Attr,
  NodeKind,
  Partition,
  Diagram,
  Edge,
  Layout,
  NodeFlag,
  Range,
  SequenceItem,
  Side,
  SizingProp,
  Statement,
  StyleRule,
  Table,
  Template,
  ThemeDecl,
  Use,
} from "./syntax/ast.js";
import { error, warning, type Diagnostic } from "./diagnostics.js";

export type ModelNodeKind = NodeKind;

/** A layout scope: the diagram root or a node with children. */
export interface Scope {
  children: ModelNode[];
  layout: Layout | null;
  sizing: SizingProp[];
}

export type ColumnAlign = "left" | "center" | "right";

/** A storage's table: header row (if a `|---|` line follows the first row), column alignment, body rows. */
export interface ModelTable {
  header: string[] | null;
  align: (ColumnAlign | null)[];
  rows: string[][];
  columns: number;
  loc: Range;
}

export interface ModelNode extends Scope {
  id: string;
  kind: ModelNodeKind;
  /**
   * Petri net lanes that only group nodes: no layout of their own and no cell in their scope's
   * layout; their nodes are placed in that layout instead (see `layoutChildren`).
   */
  group: boolean;
  label: string;
  flags: NodeFlag[];
  /** Where the human figure sits relative to the label; null for non-human nodes. */
  humanSide: Side | null;
  table: ModelTable | null;
  /**
   * Petri nets: compact sequence (T1, T2, …) of a transition with several labels, with places
   * between them where written (`"T1" () "T2"`); null otherwise.
   */
  sequence: SequenceItem[] | null;
  /** Attributes of each label's row in a compact sequence (`"T1" { icon: x } "T2"`), by label index; null if none. */
  labelAttrs: (Attr[] | null)[] | null;
  /** ER entity sets: `attribute "…"` lines (also shown in the label as `- …`). */
  attributes: string[];
  /** Style classes (`.name`), in order, and where each is written. */
  classes: string[];
  classLocs: Range[];
  attrs: Attr[];
  /** An anonymous place (`()` in an arc chain): no id to write, so no layout cell. */
  anonymous: boolean;
  parent: ModelNode | null;
  depth: number;
  loc: Range;
  idLoc: Range;
}

export const TITLE_BLOCK_FIELDS = ["project", "diagram", "description", "company", "creator", "reviewer", "date", "version"] as const;
export type TitleBlockField = (typeof TITLE_BLOCK_FIELDS)[number];

export interface TitleBlock {
  fields: Partial<Record<TitleBlockField, string>>;
  vertical: "top" | "bottom";
  horizontal: "left" | "right";
  frame: boolean;
}

export interface Model extends Scope {
  type: string;
  title: string | null;
  titleBlock: TitleBlock | null;
  /** `theme <name> [: <parent>] { … }`, if given. */
  theme: Omit<ThemeDecl, "kind"> | null;
  nodes: Map<string, ModelNode>;
  edges: Edge[];
  styles: StyleRule[];
  /** ER orthogonal partitionings; their arcs are in `edges` (with `partition` set). */
  partitions: Partition[];
}

/**
 * Ids connected to relation node `id` by its own arcs (`--`). Other relations a reified
 * relation takes part in (`conn -> tx`) don't count.
 */
export function relationParticipants(model: Model, id: string): string[] {
  const out: string[] = [];
  for (const e of model.edges) {
    if (arcOwner(model, e) !== id) continue;
    out.push(e.from.id === id ? e.to.id : e.from.id);
  }
  return [...new Set(out)];
}

/**
 * The relation an arc (`--`) belongs to, or null. Between a relation and an entity set: the
 * relation. Between two relations (one reified, so an entity set too): the other one, or the
 * `from` end when both are reified.
 */
export function arcOwner(model: Model, e: Edge): string | null {
  if (e.partition !== undefined || e.op !== "--" || e.from.id === e.to.id) return null;
  const a = model.nodes.get(e.from.id);
  const b = model.nodes.get(e.to.id);
  if (!a || !b) return null;
  const relA = a.kind === "relation";
  const relB = b.kind === "relation";
  if (relA && relB) {
    const reifA = a.flags.includes("reified");
    const reifB = b.flags.includes("reified");
    return reifA && !reifB ? b.id : a.id;
  }
  return relA ? a.id : relB ? b.id : null;
}

/** The diagram type a node kind belongs to, for error messages. */
export function kindHome(kind: ModelNodeKind): string {
  if (kind === "agent" || kind === "storage" || kind === "channel") return "block diagrams (diagram fmc-block)";
  if (kind === "state") return "state diagrams (diagram fmc-state)";
  if (kind === "entity" || kind === "relation") return "ER diagrams (diagram fmc-er)";
  return "Petri nets (diagram fmc-petri)";
}

/** Several label strings make a compact sequence, which only Petri net transitions have. */
export function sequenceError(n: ModelNode): string | null {
  return n.sequence && n.kind !== "transition" ? `"${n.id}" has several labels; only Petri net transitions take several (a compact sequence)` : null;
}

/** Id of the triangle box of partition `i` (in the layout boxes). */
export const partitionId = (i: number) => `partition:${i}`;

/** Build the resolved model from an AST and run diagram-type independent checks. */
export function buildModel(ast: Diagram): { model: Model; diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  const model: Model = {
    type: ast.type,
    title: ast.title,
    titleBlock: null,
    theme: null,
    children: [],
    layout: null,
    sizing: [],
    nodes: new Map(),
    edges: [],
    styles: [],
    partitions: [],
  };

  // Templates are defined at the top level and may be used before their definition.
  const templates = new Map<string, Template>();
  for (const s of ast.body) {
    if (s.kind !== "template") continue;
    if (templates.has(s.name)) diagnostics.push(error(`Duplicate template "${s.name}"`, s.nameLoc));
    else templates.set(s.name, s);
  }
  /** Templates being expanded (innermost last), to catch a template using itself. */
  const expanding: string[] = [];

  const visit = (stmts: Statement[], scope: Scope, parent: ModelNode | null, owner: string) => {
    const attrs: Attr[] = [];
    for (const s of stmts) {
      switch (s.kind) {
        case "template":
          if (parent) diagnostics.push(error(`Templates are defined at the top level`, s.loc));
          break;
        case "theme":
          if (parent) diagnostics.push(error(`The theme is set at the top level`, s.loc));
          else if (model.theme) diagnostics.push(error(`Duplicate theme`, s.loc));
          else model.theme = { name: s.name, nameLoc: s.nameLoc, parent: s.parent, parentLoc: s.parentLoc, attrs: s.attrs, kinds: s.kinds, loc: s.loc };
          break;
        case "titleblock":
          if (parent) diagnostics.push(error(`The title block is defined at the top level`, s.loc));
          else if (model.titleBlock) diagnostics.push(error(`Duplicate title block`, s.loc));
          else model.titleBlock = buildTitleBlock(s.attrs, ast.title, diagnostics);
          break;
        case "use": {
          const t = templates.get(s.name);
          if (!parent) {
            diagnostics.push(error(`use belongs inside a node block`, s.loc));
            break;
          }
          if (!t) {
            diagnostics.push(error(`Unknown template "${s.name}"`, s.nameLoc));
            break;
          }
          if (expanding.includes(t.name)) {
            diagnostics.push(error(`Template "${t.name}" uses itself`, s.loc));
            break;
          }
          if (s.args.length > t.params.length) {
            diagnostics.push(error(`Template "${t.name}" takes ${t.params.length} argument(s), got ${s.args.length}`, s.loc));
            break;
          }
          const values = new Map<string, string>();
          let missing = false;
          t.params.forEach((p, i) => {
            const v = s.args[i] ?? p.default;
            if (v === null) {
              diagnostics.push(error(`Missing argument "${p.name}" for template "${t.name}"`, s.loc));
              missing = true;
            } else values.set(p.name, v);
          });
          if (missing) break;
          expanding.push(t.name);
          attrs.push(...visit(instantiate(t, values, parent.id), scope, parent, owner));
          expanding.pop();
          break;
        }
        case "layout":
          if (scope.layout) diagnostics.push(error(`Duplicate layout block in ${owner}`, s.loc));
          else scope.layout = s;
          break;
        case "sizing":
          scope.sizing.push(...s.props);
          break;
        case "edge":
          // `a <R- b` is `b -R> a`: normalize so the rest only knows `-R>`.
          model.edges.push({ ...(s.op === "<R-" ? { ...s, from: s.to, to: s.from, op: "-R>" as const } : s), ...(parent ? { scope: parent.id } : {}) });
          break;
        case "style":
          // Inside a block (lane, subnet, …): only for what is declared in that block.
          model.styles.push(parent ? { ...s, scope: parent.id } : s);
          break;
        case "attr":
          attrs.push(s);
          break;
        case "attribute":
          if (!parent) diagnostics.push(error(`attribute belongs inside an entity block`, s.loc));
          else parent.attributes.push(s.text);
          break;
        case "partition":
          model.partitions.push(s);
          break;
        case "table":
          if (!parent) diagnostics.push(error(`A table belongs inside a storage block`, s.loc));
          else if (parent.table) diagnostics.push(error(`Duplicate table in "${parent.id}"`, s.loc));
          else parent.table = buildTable(s, diagnostics);
          break;
        case "node": {
          if (model.nodes.has(s.id)) {
            diagnostics.push(error(`Duplicate id "${s.id}"`, s.idLoc));
            break;
          }
          const node: ModelNode = {
            id: s.id,
            kind: s.nodeKind,
            // Places and NOPs show an annotation only when one is given.
            label: s.label ?? (s.nodeKind === "place" || s.nodeKind === "nop" ? "" : s.id),
            flags: s.flags,
            humanSide: null,
            anonymous: s.anonymous === true,
            group: false,
            table: null,
            attributes: [],
            sequence: s.sequence ?? (s.labels.length > 1 ? s.labels : null),
            labelAttrs: s.labelAttrs ?? null,
            classes: s.classes,
            classLocs: s.classLocs,
            attrs: [],
            parent,
            depth: parent ? parent.depth + 1 : 0,
            children: [],
            layout: null,
            sizing: [],
            loc: s.loc,
            idLoc: s.idLoc,
          };
          model.nodes.set(s.id, node);
          scope.children.push(node);
          node.attrs.push(...visit(s.body, node, node, `"${s.id}"`));
          // Attributes are listed under the name, like a Markdown list.
          if (node.attributes.length) node.label = [node.label, ...node.attributes.map((a) => `- ${a}`)].join("\n");
          if (node.table && node.children.length) {
            diagnostics.push(error(`"${s.id}" has child nodes, so it cannot have a table`, node.table.loc));
          }
          // Default: figure above the label; beside it on compound nodes (keeps the header short).
          if (s.flags.includes("human")) node.humanSide = s.humanSide ?? (node.children.length ? "left" : "top");
          break;
        }
      }
    }
    return attrs;
  };

  const rootAttrs = visit(ast.body, model, null, "diagram");
  for (const a of rootAttrs) diagnostics.push(error(`Attribute "${a.key}" is only allowed inside a block`, a.loc));

  // Edge endpoints must exist.
  for (const e of model.edges) {
    for (const ep of [e.from, e.to]) {
      const n = model.nodes.get(ep.id);
      if (!n) diagnostics.push(error(`Unknown id "${ep.id}"`, ep.loc));
    }
    for (const ep of [e.from, e.to]) {
      if (ep.offset !== null && (ep.offset < 0 || ep.offset > 100)) {
        diagnostics.push(error(`Port position must be 0–100 (percent along the side), got ${ep.offset}`, ep.loc));
      }
    }
  }

  // Partitions: the entity set and its parts must exist.
  for (const p of model.partitions) {
    if (!model.nodes.has(p.of.id)) diagnostics.push(error(`Unknown id "${p.of.id}"`, p.of.loc));
    for (const part of p.parts) if (!model.nodes.has(part.id)) diagnostics.push(error(`Unknown id "${part.id}"`, part.loc));
  }

  // Edge names share the id namespace with nodes.
  const edgeIds = new Map<string, Edge>();
  for (const e of model.edges) {
    if (e.id === null) continue;
    if (model.nodes.has(e.id) || edgeIds.has(e.id)) diagnostics.push(error(`Duplicate id "${e.id}"`, e.idLoc ?? e.loc));
    else edgeIds.set(e.id, e);
  }

  // Node-only attributes do nothing on edges.
  for (const e of model.edges) {
    for (const a of e.attrs) {
      if (a.key === "r-marker" && e.op !== "-R>") diagnostics.push(warning(`"r-marker" only applies to -R> edges`, a.loc));
    }
  }
  /** `min-width` / `min-height`: px values and ids of other nodes. */
  function checkMinSize(a: Attr, n: ModelNode | null) {
    if (isReset(a)) return;
    if (a.values.length === 0) diagnostics.push(error(`${a.key} takes px values and/or node ids, e.g. ${a.key}: 150 or ${a.key}: other_node`, a.loc));
    for (const v of a.values) {
      if (typeof v === "number" || /^\d+(\.\d+)?(px)?$/.test(String(v))) continue;
      const ref = String(v);
      if (!model.nodes.has(ref)) diagnostics.push(error(`Unknown node "${ref}" in ${a.key}`, a.loc));
      else if (n && ref === n.id) diagnostics.push(warning(`"${n.id}" refers to itself in ${a.key}`, a.loc));
    }
  }

  // ER arc attributes: only on edges, only in ER diagrams.
  const ER_ARC = new Set(["card-from", "card-to", "role-from", "role-to"]);
  /** Lane attributes (divider sides, title font): a warning elsewhere. */
  const LANE_ONLY = new Set(["border", "font-style", "font-weight"]);
  for (const n of model.nodes.values()) {
    for (const a of n.attrs) if (ER_ARC.has(a.key)) diagnostics.push(warning(`"${a.key}" only applies to edges of ER diagrams`, a.loc));
    // Lane divider lines (Petri nets).
    for (const a of n.attrs) if (LANE_ONLY.has(a.key) && n.kind !== "lane") diagnostics.push(warning(`"${a.key}" only applies to lanes`, a.loc));
    for (const a of n.attrs) {
      if (a.key === "stroke-dasharray" && n.kind === "relation" && !n.flags.includes("reified"))
        diagnostics.push(warning(`"stroke-dasharray" has no effect on relations (only on reified ones)`, a.loc));
      const v = String(a.values[0]);
      if ((a.key === "min-width" || a.key === "min-height") && (n.kind === "place" || n.kind === "nop" || n.kind === "channel"))
        diagnostics.push(warning(`"${a.key}" has no effect on ${n.kind}s (fixed size)`, a.loc));
      if (a.key === "min-width" || a.key === "min-height") checkMinSize(a, n);
      if (a.key === "shape" && (v === "vertical" || v === "horizontal") && n.kind !== "nop") diagnostics.push(warning(`"shape: ${v}" only applies to NOPs`, a.loc));
    }
  }
  for (const e of model.edges) {
    for (const a of e.attrs) {
      if (LANE_ONLY.has(a.key)) diagnostics.push(warning(`"${a.key}" only applies to lanes`, a.loc));
      if (a.key === "stroke-dasharray") diagnostics.push(warning(`"stroke-dasharray" only applies to nodes`, a.loc));
    }
  }
  for (const e of model.edges) {
    for (const a of e.attrs) {
      if (a.key === "arrow") diagnostics.push(warning(`"arrow" applies to relation nodes; on edges the operator sets it (->, <-, <->)`, a.loc));
    }
  }
  if (model.type !== "fmc-er") {
    for (const n of model.nodes.values()) {
      for (const a of n.attrs) if (a.key === "arrow") diagnostics.push(warning(`"arrow" only applies to relations of ER diagrams`, a.loc));
    }
    for (const e of model.edges) {
      for (const a of e.attrs) if (ER_ARC.has(a.key)) diagnostics.push(warning(`"${a.key}" only applies to ER diagrams (diagram fmc-er)`, a.loc));
    }
  }
  const NODE_ONLY = new Set(["align-top", "align-bottom", "align-left", "align-right", "align-center", "align-middle", "table-align", "human-size", "start", "shape", "responder", "icon", "image", "icon-position", "icon-size", "icon-color", "min-width", "min-height"]);
  for (const e of model.edges) {
    for (const a of e.attrs) {
      if (NODE_ONLY.has(a.key)) {
        const hint = a.key.startsWith("align-") ? " (edges: align: <id>, align: <node> <node>, or channel-at: start|middle|end|bend [n])" : "";
        diagnostics.push(warning(`"${a.key}" has no effect on edges${hint}`, a.loc));
      }
    }
  }

  // `align: <id>` on edges must name a node or another edge, without cycles;
  // `align: <node> <node>` two different nodes (the gap between them).
  const alignOf = (e: Edge) => {
    const a = [...e.attrs].reverse().find((x) => x.key === "align");
    return a ? { ref: String(a.values[0]), refs: a.values.map(String), loc: a.loc } : null;
  };
  for (const e of model.edges) {
    const al = alignOf(e);
    if (!al) continue;
    if (al.refs.length > 2) {
      diagnostics.push(error(`align on an edge takes an id, or two nodes for the gap between them: align: <id> | align: <node> <node>`, al.loc));
      continue;
    }
    if (al.refs.length === 2) {
      const bad = al.refs.find((r) => !model.nodes.has(r));
      if (bad !== undefined) {
        const hint = edgeIds.has(bad) ? " (the gap form takes two nodes, not edges)" : "";
        diagnostics.push(error(`Unknown node "${bad}" in align${hint}`, al.loc));
      } else if (al.refs[0] === al.refs[1]) {
        diagnostics.push(error(`align needs two different nodes to find the gap between them`, al.loc));
      }
      continue;
    }
    // A port (`n.left_25`): that point on the node's outline.
    const port = /^(.+)\.(?:top|bottom|left|right)(?:_\d+(?:\.\d+)?)?$/.exec(al.ref);
    if (port && !model.nodes.has(al.ref) && !edgeIds.has(al.ref)) {
      if (!model.nodes.has(port[1]!)) diagnostics.push(error(`Unknown node "${port[1]}" in align`, al.loc));
      continue;
    }
    if (!model.nodes.has(al.ref) && !edgeIds.has(al.ref)) {
      const pct = /^(.+)_(\d+(?:\.\d+)?)$/.exec(al.ref);
      const hint =
        pct && model.nodes.has(pct[1]!)
          ? ` (a point on a node's outline needs a side: ${pct[1]}.top_${pct[2]}, .bottom_, .left_ or .right_)`
          : " (name an edge with #name to align to it)";
      diagnostics.push(error(`Unknown id "${al.ref}" in align${hint}`, al.loc));
      continue;
    }
    if (al.ref === e.id) {
      diagnostics.push(error(`Edge cannot align to itself`, al.loc));
      continue;
    }
    // Follow the chain of edge references; a repeat is a cycle.
    const seen = new Set<Edge>([e]);
    for (let cur = edgeIds.get(al.ref); cur; ) {
      if (seen.has(cur)) {
        diagnostics.push(error(`Circular align: "${al.ref}" aligns back to this edge`, al.loc));
        break;
      }
      seen.add(cur);
      const next = alignOf(cur);
      cur = next && next.refs.length === 1 ? edgeIds.get(next.ref) : undefined;
    }
  }

  // `route-x` / `route-y` on edges: `<node|edge>`, `<node> <node>` (the gap) or `<node> <side>`.
  const ROUTE_SIDES = { "route-x": ["left", "right", "center"], "route-y": ["top", "bottom", "middle"] } as const;
  const routeOf = (e: Edge, key: "route-x" | "route-y") => [...e.attrs].reverse().find((x) => x.key === key) ?? null;
  for (const n of model.nodes.values()) {
    for (const a of n.attrs) if (a.key === "route-x" || a.key === "route-y") diagnostics.push(warning(`"${a.key}" only applies to edges`, a.loc));
  }
  /** Check a route value: "edge" when it names an edge (self-references and cycles are checked per edge). */
  const checkRoute = (a: Attr, key: "route-x" | "route-y"): "edge" | "ok" | "bad" => {
    if (isReset(a)) return "ok";
    const [ref, second] = a.values.map(String);
    const usage = `${key}: <node|edge> | ${key}: <node> <node> | ${key}: <node> <${ROUTE_SIDES[key].join("|")}>`;
    if (a.values.length > 2 || ref === undefined) {
      diagnostics.push(error(`${key} takes an id, two nodes, or a node and a side: ${usage}`, a.loc));
      return "bad";
    }
    if (second !== undefined) {
      if (!model.nodes.has(ref)) diagnostics.push(error(`Unknown node "${ref}" in ${key}`, a.loc));
      else if (!(ROUTE_SIDES[key] as readonly string[]).includes(second) && !model.nodes.has(second)) {
        const other = key === "route-x" ? ROUTE_SIDES["route-y"] : ROUTE_SIDES["route-x"];
        const hint = (other as readonly string[]).includes(second) ? ` ("${second}" is a side for ${key === "route-x" ? "route-y" : "route-x"})` : "";
        diagnostics.push(error(`"${second}" in ${key} is neither a node nor one of ${ROUTE_SIDES[key].join(", ")}${hint}`, a.loc));
      } else if (second === ref) diagnostics.push(error(`${key} needs two different nodes to find the gap between them`, a.loc));
      return "ok";
    }
    if (!model.nodes.has(ref) && !edgeIds.has(ref)) {
      diagnostics.push(error(`Unknown id "${ref}" in ${key} (name an edge with #name to follow it)`, a.loc));
      return "bad";
    }
    return model.nodes.has(ref) ? "ok" : "edge";
  };
  for (const r of model.styles) {
    for (const a of r.attrs) if (a.key === "route-x" || a.key === "route-y") checkRoute(a, a.key);
    for (const a of r.attrs) if (a.key === "min-width" || a.key === "min-height") checkMinSize(a, null);
  }
  for (const e of model.edges) {
    for (const key of ["route-x", "route-y"] as const) {
      const a = routeOf(e, key);
      if (!a || checkRoute(a, key) !== "edge") continue;
      const ref = String(a.values[0]);
      if (ref === e.id) {
        diagnostics.push(error(`Edge cannot follow its own ${key}`, a.loc));
        continue;
      }
      const seen = new Set<Edge>([e]);
      for (let cur = edgeIds.get(ref); cur; ) {
        if (seen.has(cur)) {
          diagnostics.push(error(`Circular ${key}: "${ref}" follows back to this edge`, a.loc));
          break;
        }
        seen.add(cur);
        const next = routeOf(cur, key);
        cur = next && next.values.length === 1 ? edgeIds.get(String(next.values[0])) : undefined;
      }
    }
  }

  // `style state { … }` names the node kind (outside state diagrams, a node with that id is meant);
  // `style title { … }` the title, unless a node is called `title`.
  model.styles = model.styles.map((r) =>
    ((r.selector === "state" && model.type !== "fmc-state") ||
      (r.selector === "channel" && model.type !== "fmc-block") ||
      ((r.selector === "entity" || r.selector === "relation") && model.type !== "fmc-er") ||
      ((r.selector === "transition" || r.selector === "place" || r.selector === "nop" || r.selector === "lane") && model.type !== "fmc-petri") ||
      r.selector === "title" ||
      r.selector === "partition") &&
    model.nodes.has(r.selector)
      ? { ...r, selector: { id: r.selector } }
      : r,
  );
  // The title takes only text attributes and display.
  const TITLE_KEYS = new Set(["display", "color", "font", "font-size", "font-family"]);
  for (const r of model.styles) {
    if (r.selector !== "title") continue;
    for (const a of r.attrs) {
      if (!TITLE_KEYS.has(a.key)) diagnostics.push(warning(`"${a.key}" has no effect on the title (title: ${[...TITLE_KEYS].join(", ")})`, a.loc));
    }
  }
  for (const a of [...[...model.nodes.values()].flatMap((n) => n.attrs), ...model.edges.flatMap((e) => e.attrs)]) {
    if (a.key === "display") diagnostics.push(warning(`"display" only applies to the title (style title { display: none })`, a.loc));
  }
  for (const r of model.styles) {
    if (r.selector === "title") continue;
    for (const a of r.attrs) {
      if (a.key === "display") diagnostics.push(warning(`"display" only applies to the title (style title { display: none })`, a.loc));
    }
  }

  // Style selectors by id must exist.
  for (const s of model.styles) {
    if (typeof s.selector === "object" && "id" in s.selector && !model.nodes.has(s.selector.id) && !edgeIds.has(s.selector.id)) {
      diagnostics.push(error(`Unknown id "${s.selector.id}" in style`, s.loc));
    }
  }

  // Classes used on nodes/edges should be defined.
  const defined = new Set(
    model.styles.flatMap((s) => (typeof s.selector === "object" && "class" in s.selector ? [s.selector.class] : [])),
  );
  const uses = [...collectClassUses(ast.body), ...model.edges.flatMap((e) => e.classes.map((c, i) => ({ c, loc: e.classLocs[i]! })))];
  // Palette names are classes too (`.error`): the roles of every theme and the theme's own colours.
  for (const r of Object.keys(PALETTE_ROLES)) defined.add(r);
  for (const k of model.theme?.kinds ?? []) if (k.name === "palette") for (const a of k.attrs) defined.add(a.key);
  for (const { c, loc } of uses) {
    if (!defined.has(c)) diagnostics.push(warning(`Unknown class ".${c}" (define it with style .${c} { … }, or use a palette colour: ${Object.keys(PALETTE_ROLES).join(", ")})`, loc));
  }

  // Partition arcs: from the triangle (placed by the layout) to each part.
  model.partitions.forEach((p, i) => {
    if (!model.nodes.has(p.of.id)) return;
    for (const part of p.parts) {
      if (!model.nodes.has(part.id)) continue;
      model.edges.push({
        kind: "edge",
        from: { id: partitionId(i), side: null, offset: null, loc: p.of.loc },
        op: "--",
        to: { ...part },
        label: null,
        id: null,
        idLoc: null,
        classes: p.classes,
        classLocs: p.classLocs,
        attrs: p.attrs,
        loc: p.loc,
        partition: i,
      });
    }
  });

  markGroupLanes(model);
  return { model, diagnostics };
}

/** Sets `group` on lanes whose nodes are placed in the layout of the scope the lane sits in. */
function markGroupLanes(model: Model) {
  for (const n of model.nodes.values()) {
    if (n.kind !== "lane" || n.layout) continue;
    const scope = n.parent ?? model;
    const ids = new Set((scope.layout?.rows ?? []).flatMap((r) => r.cells.map((c) => c.id)));
    n.group = !ids.has(n.id) && n.children.some((c) => ids.has(c.id));
  }
}

/** The nodes a scope's layout places: its children, with group lanes replaced by their nodes. */
export function layoutChildren(scope: Scope): ModelNode[] {
  return scope.children.flatMap((c) => (c.group ? c.children : [c]));
}

/** The scope whose layout places a node: its parent, or for a group lane's node the lane's scope. */
export function layoutScope(model: Model, n: ModelNode): Scope {
  const p = n.parent;
  if (!p) return model;
  return p.group ? (p.parent ?? model) : p;
}

function collectClassUses(stmts: Statement[]): { c: string; loc: Range }[] {
  return stmts.flatMap((s) =>
    s.kind === "node"
      ? [...s.classes.map((c, i) => ({ c, loc: s.classLocs[i]! })), ...collectClassUses(s.body)]
      : s.kind === "template"
        ? collectClassUses(s.body)
        : s.kind === "partition"
          ? s.classes.map((c, i) => ({ c, loc: s.classLocs[i]! }))
          : [],
  );
}

const SEPARATOR = /^:?-+:?$/;

/** Interpret Markdown table rows: optional header + `|---|` line (with alignment), then body rows. */
function buildTable(t: Table, diagnostics: Diagnostic[]): ModelTable {
  const isSep = (cells: string[]) => cells.length > 0 && cells.every((c) => SEPARATOR.test(c));
  let header: string[] | null = null;
  let align: (ColumnAlign | null)[] = [];
  const rows: string[][] = [];
  t.rows.forEach((r, i) => {
    if (!isSep(r.cells)) {
      rows.push(r.cells);
      return;
    }
    if (i !== 1) {
      diagnostics.push(error(`A table separator line (|---|) may only follow the first row (the header)`, r.loc));
      return;
    }
    header = rows.shift() ?? null;
    align = r.cells.map((c) => {
      const l = c.startsWith(":");
      const rt = c.endsWith(":");
      return l && rt ? "center" : rt ? "right" : l ? "left" : null;
    });
  });
  const h = header as string[] | null;
  const columns = Math.max(h?.length ?? 0, align.length, ...rows.map((r) => r.length));
  if (!t.rows.length) diagnostics.push(warning(`Empty table`, t.loc));
  const pad = (r: string[]) => [...r, ...Array(columns - r.length).fill("")];
  return { header: h ? pad(h) : null, align: Array.from({ length: columns }, (_, i) => align[i] ?? null), rows: rows.map(pad), columns, loc: t.loc };
}

/**
 * A template's body for one instance: every id declared in it (nodes, edge names) becomes
 * `<prefix>.<id>`, references to them follow, and `{param}` in strings is replaced.
 */
function instantiate(t: Template, values: Map<string, string>, prefix: string): Statement[] {
  const local = new Map<string, string>();
  const collect = (stmts: Statement[]) => {
    for (const s of stmts) {
      if (s.kind === "node") {
        local.set(s.id, `${prefix}.${s.id}`);
        collect(s.body);
      } else if (s.kind === "edge" && s.id) local.set(s.id, `${prefix}.${s.id}`);
    }
  };
  collect(t.body);
  const id = (x: string) => local.get(x) ?? x;
  /** An id, or a port of one (`fleet_agent.right_75`) in `align` values. */
  const idOrPort = (x: string) => {
    const m = /^(.+)(\.(?:top|bottom|left|right)(?:_\d+(?:\.\d+)?)?)$/.exec(x);
    return local.has(x) || !m || !local.has(m[1]!) ? id(x) : `${id(m[1]!)}${m[2]}`;
  };
  const text = (x: string) => x.replace(/\{([a-zA-Z_][a-zA-Z0-9_]*)\}/g, (m, name: string) => values.get(name) ?? m);
  const attr = (a: Attr): Attr => ({
    ...a,
    values: a.values.map((v, i) =>
      typeof v !== "string"
        ? v
        : i === 0 && (a.key === "align" || a.key.startsWith("align-"))
          ? idOrPort(v)
          : (i === 0 && a.key === "responder") || a.key === "min-width" || a.key === "min-height"
            ? id(v)
            : text(v),
    ),
  });
  // On edges every `align` value is an id (`align: a b`); on nodes the values after the first are sides.
  const edgeAttr = (a: Attr): Attr =>
    a.key === "align" || a.key === "route-x" || a.key === "route-y" ? { ...a, values: a.values.map((v) => (typeof v === "string" ? id(v) : v)) } : attr(a);
  const copy = (stmts: Statement[]): Statement[] =>
    stmts.map((s): Statement => {
      switch (s.kind) {
        case "node":
          return {
            ...s,
            id: id(s.id),
            label: s.label === null ? null : text(s.label),
            labels: s.labels.map(text),
            ...(s.sequence ? { sequence: s.sequence.map((x) => (typeof x === "string" ? text(x) : x)) } : {}),
            ...(s.labelAttrs ? { labelAttrs: s.labelAttrs.map((as) => as && as.map(attr)) } : {}),
            body: copy(s.body),
          };
        case "edge":
          return {
            ...s,
            id: s.id ? id(s.id) : null,
            from: { ...s.from, id: id(s.from.id) },
            to: { ...s.to, id: id(s.to.id) },
            label: s.label === null ? null : text(s.label),
            attrs: s.attrs.map(edgeAttr),
          };
        case "layout":
          return { ...s, rows: s.rows.map((r) => ({ ...r, cells: r.cells.map((c) => ({ ...c, id: c.id === null ? null : id(c.id) })) })) };
        case "attr":
          return attr(s);
        case "style":
          return {
            ...s,
            selector: typeof s.selector === "object" && "id" in s.selector ? { id: id(s.selector.id) } : s.selector,
            attrs: s.attrs.map(attr),
          };
        case "table":
          return { ...s, rows: s.rows.map((r) => ({ ...r, cells: r.cells.map(text) })) };
        case "use":
          return { ...s, args: s.args.map(text) };
        case "attribute":
          return { ...s, text: text(s.text) };
        case "partition":
          return {
            ...s,
            of: { ...s.of, id: id(s.of.id) },
            parts: s.parts.map((p) => ({ ...p, id: id(p.id) })),
            label: s.label === null ? null : text(s.label),
            attrs: s.attrs.map(attr),
          };
        default:
          return s;
      }
    });
  return copy(t.body);
}

/** Fields, position (`position: bottom right`) and frame (`frame: on|off`) of the title block. */
function buildTitleBlock(attrs: Attr[], title: string | null, diagnostics: Diagnostic[]): TitleBlock {
  const tb: TitleBlock = { fields: {}, vertical: "bottom", horizontal: "right", frame: true };
  for (const a of attrs) {
    const value = a.values.join(" ");
    if ((TITLE_BLOCK_FIELDS as readonly string[]).includes(a.key)) {
      tb.fields[a.key as TitleBlockField] = value;
    } else if (a.key === "position") {
      const words = value.split(/\s+/).filter(Boolean);
      const v = words.find((w) => w === "top" || w === "bottom");
      const h = words.find((w) => w === "left" || w === "right");
      if (words.length > 2 || words.some((w) => w !== v && w !== h)) {
        diagnostics.push(warning(`Invalid title block position "${value}" (expected: top|bottom and/or left|right)`, a.loc));
      } else {
        if (v) tb.vertical = v as TitleBlock["vertical"];
        if (h) tb.horizontal = h as TitleBlock["horizontal"];
      }
    } else if (a.key === "frame") {
      if (value === "on" || value === "true" || value === "yes") tb.frame = true;
      else if (value === "off" || value === "false" || value === "no" || value === "none") tb.frame = false;
      else diagnostics.push(warning(`Invalid frame "${value}" (expected: on|off)`, a.loc));
    } else {
      diagnostics.push(
        warning(`Unknown title block field "${a.key}" (expected: ${TITLE_BLOCK_FIELDS.join(", ")}, position, frame)`, a.loc),
      );
    }
  }
  // The diagram's name defaults to its title.
  if (tb.fields.diagram === undefined && title) tb.fields.diagram = title;
  return tb;
}

/** Ids of the blocks a node or edge sits in, outermost first (for scoped `style` rules). */
export function styleScopes(model: Model, parentId: string | null | undefined): string[] {
  const out: string[] = [];
  for (let n = parentId ? model.nodes.get(parentId) : undefined; n; n = n.parent ?? undefined) out.unshift(n.id);
  return out;
}
