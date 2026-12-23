// archimatrix (.am) grammar — formal source of truth for the language.
// Generated into src/syntax/generated/parser.js via `npm run gen`.
//
// Whitespace conventions:
//   _   spaces/tabs only (within one statement)
//   __  any whitespace incl. newlines and comments (between statements)
// Comments start with `//` and run to end of line.

{{
  const KEYWORDS = new Set(["diagram", "agent", "storage", "layout", "sizing", "style", "template", "use", "titleblock", "theme"]);

  /**
   * An arc chain (`a -> b -> c`, `a, b -> t`, `(p) -> [t "T"]`) as plain statements: the nodes
   * declared inline (in order), then one edge per hop and pair of list items. A label and a
   * `#name` belong to their hop; `{ }` and classes after an inner hop to that hop, after the
   * last one (of a chain of several hops) to every arc.
   */
  /**
   * The node an arc meets when a chain runs into (or out of) a node declared in it: a subnet
   * (`[s "S" { [a] -> () -> [b] }]`) is entered at its first node and left from its last.
   */
  function arcNode(item, out, port = true) {
    let decl = item.decl;
    if (!decl) return item.endpoint;
    for (;;) {
      const nodes = decl.body.filter((s) => s.kind === "node");
      if (!nodes.length) break;
      decl = out ? nodes[nodes.length - 1] : nodes[0];
    }
    const ep = decl === item.decl ? item.endpoint : { ...item.endpoint, id: decl.id };
    return port ? ep : { ...ep, side: null, offset: null };
  }

  function chainStatements(first, hops, fail) {
    const groups = [first, ...hops.map((h) => h.group)];
    const nodes = groups.flatMap((g) => g.items.filter((i) => i.decl).map((i) => i.decl));
    const last = hops[hops.length - 1];
    const all = hops.length > 1 ? last : { classes: [], attrs: [] };
    const edges = [];
    hops.forEach((h, i) => {
      const own = hops.length > 1 && h === last ? { classes: [], attrs: [] } : h;
      const classes = [...all.classes, ...own.classes];
      const from = groups[i];
      if (h.name && from.items.length * h.group.items.length > 1) fail(`A list makes several arcs, so they can't share the name "${h.name.id}"`);
      for (const a of from.items)
        for (const b of h.group.items)
          edges.push({
            // An inline node's port is where arcs come in (or, at the chain's start, go out).
            kind: "edge", from: arcNode(a, true, !a.decl || i === 0), op: h.op, to: arcNode(b, false), label: h.label,
            id: h.name ? h.name.id : null, idLoc: h.name ? h.name.loc : null,
            classes: classes.map((c) => c.class), classLocs: classes.map((c) => c.loc),
            attrs: [...all.attrs, ...own.attrs], loc: { ...h.loc, start: from.loc.start }, chain: true,
          });
    });
    return [...nodes, ...edges];
  }

  /**
   * Labels and places of a node (`"T1" { icon: x } () "T2"`). A `{ … }` right after a label
   * styles that label's row in a compact sequence; after the last label with nothing following,
   * it is the node's own block. Returns the parts as strings and places, the labels' blocks
   * (`labelAttrs`, by label index, only when some label has one) and the node's block.
   */
  function splitParts(raw, followed, body) {
    const parts = raw.map((p) => (p.text !== undefined ? p.text : p));
    const blocks = raw.flatMap((p) => (p.text !== undefined ? [p.attrs] : []));
    const last = blocks.length - 1;
    if (last >= 0 && blocks[last] && !body && !followed && raw[raw.length - 1].text !== undefined) {
      body = blocks[last];
      blocks[last] = null;
    }
    return { parts, labelAttrs: blocks.some((b) => b) ? blocks : null, body };
  }

  /** A node declared inside an arc chain: `[t "T"]` (transition), `[n nop]`, `(p "P" marked)` (place). */
  function inlineNode(nodeKind, id, raw, mods, block, loc, followed = mods.length > 0) {
    const { parts, labelAttrs, body } = splitParts(raw, followed, block);
    const labels = parts.filter((p) => typeof p === "string");
    const flags = mods.filter((m) => m.flag);
    const decl = {
      kind: "node", nodeKind, id: id.id, idLoc: id.loc,
      label: labels[0] ?? null, labels,
      flags: flags.map((f) => f.flag), humanSide: null,
      classes: mods.filter((m) => m.class).map((m) => m.class),
      classLocs: mods.filter((m) => m.class).map((m) => m.loc),
      body: body ?? [], loc, inline: true,
    };
    if (parts.length !== labels.length) decl.sequence = parts;
    if (labelAttrs) decl.labelAttrs = labelAttrs;
    return { decl, endpoint: { id: id.id, side: null, offset: null, loc } };
  }
}}

{
  /** Anonymous places (`()` in a chain) get ids no source can write: `()1`, `()2`, … */
  let anonymous = 0;
}

File
  = __ header:Header body:Statements __ {
      return { kind: "diagram", type: header.type, title: header.title, body, loc: location() };
    }

Header
  = "diagram" _ type:TypeName title:(_ @String)? _ (Comment / &EOL / EOF) {
      return { type, title: title ?? null };
    }

TypeName "diagram type"
  = $([a-zA-Z] [a-zA-Z0-9_-]*)

Statements
  = items:(__ @Statement)* { return items.flat(); }

Statement
  = TitleBlock
  / Theme
  / Partition
  / Template
  / Layout
  / Sizing
  / Style
  / Node
  / Chain
  / InlineDecl
  / Edge

// ---------------------------------------------------------------- nodes

Node
  = kind:NodeKind _ id:IdWithLoc raw:(_ @(LabelPart / SequencePlace))* mods:(S @(Flag / ClassRef))* block:(_ @Block)? {
      const flags = mods.filter((m) => m.flag);
      const { parts, labelAttrs, body } = splitParts(raw, mods.length > 0, block);
      const labels = parts.filter((p) => typeof p === "string");
      const sequence = parts.length !== labels.length ? { sequence: parts } : {};
      return {
        ...sequence,
        ...(labelAttrs ? { labelAttrs } : {}),
        kind: "node", nodeKind: kind, id: id.id, idLoc: id.loc,
        label: labels[0] ?? null,
        labels,
        flags: flags.map((f) => f.flag),
        humanSide: flags.find((f) => f.flag === "human")?.side ?? null,
        classes: mods.filter((m) => m.class).map((m) => m.class),
        classLocs: mods.filter((m) => m.class).map((m) => m.loc),
        body: body ?? [], loc: location(),
      };
    }

// A label, with the attributes of its row in a compact sequence (`"T1" { icon: download }`).
LabelPart
  = text:String attrs:(_ @AttrBlock)? { return { text, attrs: attrs ?? null }; }

// Only `agent` and `storage` are reserved; the other kinds can still be used as ids.
NodeKind
  = @$("agent" / "storage" / "channel" / "state" / "entity" / "relation" / "transition" / "place" / "nop" / "lane") !IdChar

// `human` optionally takes the figure's position relative to the label: human left
Flag "flag (human, stacked, variant, reified, structure, marked, stack, return)"
  = "human" !IdChar side:(_ @Side)? { return { flag: "human", side: side ?? null }; }
  / f:$("stacked" / "variant" / "reified" / "structure" / "marked" / "stack" / "return") !IdChar { return { flag: f, side: null }; }

Block
  = "{" items:(__ @BlockItem)* __ "}" { return items.flat(); }

BlockItem
  = Attr
  / Theme
  / AttributeLine
  / Partition
  / Use
  / Table
  / Layout
  / Sizing
  / Style
  / Node
  / Chain
  / InlineDecl
  / Edge

// A Markdown table, one `| a | b |` row per line; `}` closes it on its own line.
// Cells are taken verbatim (no comments inside rows); `\|` is a literal pipe.
Table
  = "table" _ "{" _ Comment? EOL lines:(BlankLine / TableRow)* _ "}" {
      return { kind: "table", rows: lines.filter(Boolean), loc: location() };
    }

TableRow
  = _ "|" raw:$[^\r\n]* EOL {
      const cells = [];
      let cur = "";
      for (let i = 0; i < raw.length; i++) {
        if (raw[i] === "\\" && raw[i + 1] === "|") { cur += "|"; i++; }
        else if (raw[i] === "|") { cells.push(cur.trim()); cur = ""; }
        else cur += raw[i];
      }
      if (cur.trim()) cells.push(cur.trim());
      const loc = location();
      return { cells, loc: { start: loc.start, end: { ...loc.end, line: loc.start.line, column: loc.start.column + 1 + raw.length } } };
    }

// ---------------------------------------------------------------- ER diagrams

// attribute "A1": an attribute of the entity set whose block it is in.
AttributeLine
  = "attribute" !IdChar _ text:String { return { kind: "attribute", text, loc: location() }; }

// partition e: a b "criterion": orthogonal partitioning of e into a and b (triangle on e).
// Ports on the parts (`a.right`, `b.top_30`) say where their arcs end.
Partition
  = "partition" !IdChar _ of:Endpoint _ ":" parts:(_ @Endpoint)+ label:(_ @String)? classes:(S @ClassRef)* attrs:(_ @AttrBlock)? {
      return {
        kind: "partition", of, parts, label: label ?? null,
        classes: classes.map((c) => c.class), classLocs: classes.map((c) => c.loc), attrs: attrs ?? [], loc: location(),
      };
    }

// ---------------------------------------------------------------- edges

Edge
  = from:Endpoint _ op:EdgeOp _ to:Endpoint label:(_ @String)? name:(S "#" @IdWithLoc)? classes:(S @ClassRef)* attrs:(_ @AttrBlock)? {
      return {
        kind: "edge", from, op, to, label: label ?? null,
        id: name ? name.id : null, idLoc: name ? name.loc : null,
        classes: classes.map((c) => c.class), classLocs: classes.map((c) => c.loc),
        attrs: attrs ?? [], loc: location(),
      };
    }

// Arc chains: several arcs in one statement (`a -> t1 -> b`), lists (`a, b -> t`), and Petri
// net nodes declared where they are used (`(p "P" marked) -> [t "T" { fill: red }]`).
// A chain may break lines before or after an operator and after a `,` (comments allowed).
// A plain one-line `a -> b` stays an Edge.
Chain
  = first:ChainGroup hops:(__ @ChainHop)+ &{
      const special = (g) => g.items.length > 1 || g.items.some((i) => i.decl);
      return hops.length > 1 || special(first) || hops.some((h) => special(h.group)) || hops.some((h) => h.group.loc.end.line > first.loc.start.line);
    } {
      return chainStatements(first, hops, error);
    }

// An inline declaration on its own (no arcs yet): `[t "T1" "T2"]`, `(p marked)`,
// `[sub "S" { … }]`. Declares the node, as the full statement would.
InlineDecl
  = item:(InlineTransition / InlinePlace) {
      if (item.decl.anonymous) error("An anonymous place () on its own can't be referred to: give it an id, (p), or use it in an arc chain");
      return [item.decl];
    }

ChainHop
  = op:EdgeOp __ group:ChainGroup label:(_ @String)? name:(S "#" @IdWithLoc)? classes:(S @ClassRef)* attrs:(_ @AttrBlock)? {
      return { op, group, label: label ?? null, name: name ?? null, classes, attrs: attrs ?? [], loc: location() };
    }

ChainGroup
  = head:ChainItem tail:(_ "," __ @ChainItem)* { return { items: [head, ...tail], loc: location() }; }

// A port after an inline node (`[t "T"].top`) says where arcs meet it (see chainStatements).
ChainItem
  = item:(InlineTransition / InlinePlace) port:("." @Port)? {
      // The endpoint's range covers the port, so a condition goes after it (`[t].top "c"`).
      if (port) item.endpoint = { ...item.endpoint, side: port.side, offset: port.offset, loc: { ...item.endpoint.loc, end: location().end } };
      return item;
    }
  / endpoint:Endpoint { return { endpoint, decl: null }; }

// [t "T"], [t "T1" () "T2"] (compact sequence), [n nop]: a transition (or NOP) declared here.
InlineTransition
  = "[" _ id:IdWithLoc parts:(_ @(LabelPart / SequencePlace))* nop:(S @"nop" !IdChar)? mods:(S @ClassRef)* body:(_ @Block)? _ "]" {
      return inlineNode(nop ? "nop" : "transition", id, parts, mods, body, location(), !!nop || mods.length > 0);
    }

// (p), (p "P" marked { capacity: 2 }): a place declared here; (), ("P" marked): an anonymous one.
InlinePlace
  = "(" _ label:(@String _)? mods:(@(Flag / ClassRef) _)* body:(@Block _)? ")" {
      const loc = location();
      // The "id" is the empty spot after `(`: a label typed there makes `("label")`.
      const at = { offset: loc.start.offset + 1, line: loc.start.line, column: loc.start.column + 1 };
      const item = inlineNode("place", { id: `()${++anonymous}`, loc: { ...loc, start: at, end: at } }, label === null ? [] : [label], mods, body, loc);
      item.decl.anonymous = true;
      return item;
    }
  / "(" _ id:IdWithLoc label:(_ @String)? mods:(S @(Flag / ClassRef))* body:(_ @Block)? _ ")" {
      return inlineNode("place", id, label === null ? [] : [label], mods, body, location());
    }

// A place between two transitions of a compact sequence: `()`, or `(marked)` with a token.
SequencePlace "place in a compact sequence (() or (marked))"
  = "(" _ marked:("marked" !IdChar)? _ ")" { return { place: true, marked: marked !== null }; }
  / "(" _ Id { error("A place inside a compact sequence has no id (arcs can't reach it): write () or (marked)"); }

// `.name` applies a style class (defined with `style .name { ... }`).
ClassRef "class (.name)"
  = "." name:ClassName { return { class: name, loc: location() }; }

ClassName "class name"
  = $([a-zA-Z_] [a-zA-Z0-9_-]*)

// a.bottom: side center; a.bottom_25: 25% along the side (left→right, top→bottom).
Endpoint
  = id:QualifiedId port:("." @Port)? {
      return { id, side: port?.side ?? null, offset: port?.offset ?? null, loc: location() };
    }

Port "port (top, bottom, left, right, optionally _<percent>)"
  = side:$("top" / "bottom" / "left" / "right") offset:("_" @Int)? !IdChar { return { side, offset: offset ?? null }; }

// `inst.child` addresses a node inside a template instance; `.top` etc. stay ports.
QualifiedId "identifier"
  = $(Id ("." !Port Id)*)

// titleblock { project: "…"; creator: "…" … }: blueprint-style title block (top level).
// Values are taken as written (`date: 2026-12-09`, `version: 1.10`), or as a "string";
// `\n` breaks the line in both.
TitleBlock
  = "titleblock" !IdChar _ "{" attrs:(__ @TitleField)* __ "}" { return { kind: "titleblock", attrs, loc: location() }; }

TitleField
  = key:AttrKey _ ":" _ value:(q:String { return q; } / raw:$(!"//" [^;\r\n}])+ { return raw.trim().replace(/[ \t]+/g, " ").replace(/ ?\\n ?|\\\\/g, (m) => (m === "\\\\" ? "\\" : "\n")); }) _ (";" / &("\r"? "\n" / "}" / "//")) {
      return { kind: "attr", key, values: [value], loc: location() };
    }

// theme <name> { background: …; font-scale: 1.2 }: a built-in look, with overrides (top level).
// theme dark { … } uses a built-in theme; theme corp: dark { … } makes an own one, named corp,
// from it. The block holds theme keys and per-kind styles (`storage { fill: … }`).
Theme
  = "theme" !IdChar _ name:IdWithLoc parent:(_ ":" _ @IdWithLoc)? body:(_ @ThemeBlock)? _ &(Comment / EOL / EOF / "}") {
      return {
        kind: "theme", name: name.id, nameLoc: name.loc,
        parent: parent?.id ?? null, parentLoc: parent?.loc ?? null,
        attrs: (body ?? []).filter((i) => i.kind === "attr"),
        kinds: (body ?? []).filter((i) => i.kind === "themeKind"),
        loc: location(),
      };
    }

ThemeBlock
  = "{" items:(__ @(Attr / ThemeKind))* __ "}" { return items; }

// The kind names are keywords, so a plain word rather than an Id.
ThemeKind
  = name:$([a-zA-Z_] IdChar*) nameLoc:("" { return location(); }) _ attrs:AttrBlock {
      return { kind: "themeKind", name, nameLoc, attrs, loc: location() };
    }

// ---------------------------------------------------------------- templates

// template studio(node_label, kind = "x") { ... }: a reusable node body. `{name}` in its
// strings is replaced by the argument.
Template
  = "template" !IdChar _ name:IdWithLoc _ "(" _ params:TemplateParams? _ ")" _ body:Block {
      return { kind: "template", name: name.id, nameLoc: name.loc, params: params ?? [], body, loc: location() };
    }

TemplateParams
  = head:TemplateParam tail:(_ "," _ @TemplateParam)* { return [head, ...tail]; }

TemplateParam
  = name:Id def:(_ "=" _ @String)? { return { name, default: def ?? null, loc: location() }; }

// use studio("Node 1"): the template's body, as if written here (ids scoped to this node).
Use
  = "use" !IdChar _ name:IdWithLoc _ "(" _ args:UseArgs? _ ")" {
      return { kind: "use", name: name.id, nameLoc: name.loc, args: args ?? [], loc: location() };
    }

UseArgs
  = head:String tail:(_ "," _ @String)* { return [head, ...tail]; }

Side "side (top, bottom, left, right)"
  = @$("top" / "bottom" / "left" / "right") !IdChar

// `-r>` / `<r-` are accepted and mean `-R>` / `<R-` (the formatter writes them uppercase).
EdgeOp "edge operator (->, <-, <->, -o-, -R>, <R-, --)"
  = "<->" / op:("<R-" / "<r-") { return "<R-"; } / "->" / "<-" / "-o-" / op:("-R>" / "-r>") { return "-R>"; } / "--"

// ---------------------------------------------------------------- layout

// Each matrix row sits on its own line; `}` closes the matrix on its own line.
Layout
  = "layout" _ "{" _ Comment? EOL lines:(BlankLine / LayoutRow)* _ "}" {
      return { kind: "layout", rows: lines.filter(Boolean), loc: location() };
    }

BlankLine
  = _ Comment? EOL { return null; }

LayoutRow
  = _ !"}" cells:LayoutCells _ Comment? EOL {
      return { cells, loc: { start: cells[0].loc.start, end: cells[cells.length - 1].loc.end } };
    }

LayoutCells
  = head:LayoutCell tail:(_ @LayoutCell)* { return [head, ...tail]; }

LayoutCell
  = "..." !IdChar { return { id: null, ellipsis: true, loc: location() }; }
  / "." !IdChar { return { id: null, loc: location() }; }
  / id:Id { return { id, loc: location() }; }

// ---------------------------------------------------------------- sizing

Sizing
  = "sizing" _ "{" props:(__ @SizingProp)* __ "}" {
      return { kind: "sizing", props, loc: location() };
    }

SizingProp
  = "cell" !IdChar _ w:Int _ "x" _ h:Int {
      return { name: "cell", width: w, height: h, loc: location() };
    }
  / "gap" !IdChar _ c:Int r:(_ @Int)? {
      return { name: "gap", column: c, row: r ?? c, loc: location() };
    }
  / "columns" !IdChar sizes:(_ @Int)+ { return { name: "columns", sizes, loc: location() }; }
  / "rows" !IdChar sizes:(_ @Int)+ { return { name: "rows", sizes, loc: location() }; }
  / "padding" !IdChar _ v:Int { return { name: "padding", value: v, loc: location() }; }

// ---------------------------------------------------------------- style

Style
  = "style" !IdChar _ selector:StyleSelector _ attrs:AttrBlock {
      return { kind: "style", selector, attrs, loc: location() };
    }

StyleSelector
  = k:$("agent" / "storage" / "channel" / "state" / "entity" / "relation" / "transition" / "place" / "nop" / "lane" / "edge" / "title" / "partition") !IdChar { return k; }
  / "." name:ClassName { return { class: name }; }
  / id:QualifiedId { return { id }; }

AttrBlock
  = "{" attrs:(__ @Attr)* __ "}" { return attrs; }

// Like CSS: attributes on one line are separated by `;` (`{ fill: red; stroke: blue }`).
// A line break also ends an attribute; a trailing `;` is optional.
Attr
  = key:AttrKey _ ":" _ values:AttrValues _ AttrEnd {
      return { kind: "attr", key, values, loc: location() };
    }

AttrEnd
  = ";"
  / &("\r"? "\n" / "}" / "//")
  / &(AttrKey _ ":") { error(`Missing ";" before the next attribute`); }

AttrKey "attribute name"
  = $([a-zA-Z] [a-zA-Z0-9-]*)

AttrValues
  = head:AttrValue tail:(_ !(AttrKey _ ":") @AttrValue)* { return [head, ...tail]; }

AttrValue "attribute value"
  = String
  / Number
  / $("#" [0-9a-fA-F]+)
  / $([a-zA-Z0-9_.%*()-]+)

// ---------------------------------------------------------------- lexical

IdWithLoc
  = id:Id { return { id, loc: location() }; }

Id "identifier"
  = id:$([a-zA-Z_] IdChar*) !{ return KEYWORDS.has(id); } { return id; }

IdChar
  = [a-zA-Z0-9_]

String "string"
  = '"' chars:StringChar* '"' { return chars.join(""); }

StringChar
  = "\\" c:["\\n] { return c === "n" ? "\n" : c; }
  / [^"\\\n]

Int "integer"
  = digits:$[0-9]+ { return parseInt(digits, 10); }

// `0..n` (a range) is not a number: it stays a word.
Number "number"
  = n:$("-"? [0-9]+ ("." [0-9]+)?) !IdChar !"." { return parseFloat(n); }

Comment "comment"
  = "//" [^\n]*

_ "whitespace"
  = [ \t]*

// At least one space: keeps `a.bottom` (port) apart from `a .class`.
S "whitespace"
  = [ \t]+

__ "whitespace"
  = ([ \t\r\n] / Comment)*

EOL
  = "\r"? "\n"

EOF
  = !.
