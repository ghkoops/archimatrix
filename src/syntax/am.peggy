// archimatrix (.am) grammar — formal source of truth for the language.
// Generated into src/syntax/generated/parser.js via `npm run gen`.
//
// Whitespace conventions:
//   _   spaces/tabs only (within one statement)
//   __  any whitespace incl. newlines and comments (between statements)
// Comments start with `//` and run to end of line.

{{
  const KEYWORDS = new Set(["diagram", "agent", "storage", "layout", "sizing", "style", "template", "use", "titleblock"]);
}}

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
  = items:(__ @Statement)* { return items; }

Statement
  = TitleBlock
  / Partition
  / Template
  / Layout
  / Sizing
  / Style
  / Node
  / Edge

// ---------------------------------------------------------------- nodes

Node
  = kind:NodeKind _ id:IdWithLoc labels:(_ @String)* mods:(S @(Flag / ClassRef))* body:(_ @Block)? {
      const flags = mods.filter((m) => m.flag);
      return {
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

// Only `agent` and `storage` are reserved; the other kinds can still be used as ids.
NodeKind
  = @$("agent" / "storage" / "channel" / "state" / "entity" / "relation" / "transition" / "place" / "nop" / "lane") !IdChar

// `human` optionally takes the figure's position relative to the label: human left
Flag "flag (human, stacked, variant, reified, structure, marked, stack, return)"
  = "human" !IdChar side:(_ @Side)? { return { flag: "human", side: side ?? null }; }
  / f:$("stacked" / "variant" / "reified" / "structure" / "marked" / "stack" / "return") !IdChar { return { flag: f, side: null }; }

Block
  = "{" items:(__ @BlockItem)* __ "}" { return items; }

BlockItem
  = Attr
  / AttributeLine
  / Partition
  / Use
  / Table
  / Layout
  / Sizing
  / Style
  / Node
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
// Values are taken as written (`date: 2026-12-09`, `version: 1.10`), or as a "string".
TitleBlock
  = "titleblock" !IdChar _ "{" attrs:(__ @TitleField)* __ "}" { return { kind: "titleblock", attrs, loc: location() }; }

TitleField
  = key:AttrKey _ ":" _ value:(q:String { return q; } / raw:$(!"//" [^;\r\n}])+ { return raw.trim().replace(/[ \t]+/g, " "); }) _ (";" / &("\r"? "\n" / "}" / "//")) {
      return { kind: "attr", key, values: [value], loc: location() };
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
