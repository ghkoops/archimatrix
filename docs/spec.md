# The `.am` language

An `.am` file describes one diagram. Its distinguishing feature is the **layout matrix**: you draw where things go, as text, and the renderer keeps that arrangement exactly.

The formal grammar is [`src/syntax/am.peggy`](../src/syntax/am.peggy) (Peggy PEG). This document explains the semantics.

## Example

```
diagram fmc-block "Web Shop"

layout {
  browser  .  server   server
  .        .  backend  backend
  cache    .  db       .
}

agent    browser "Web Browser" human
agent    server  "Web Server"  stacked
storage  db      "Orders DB"
storage  cache   "Cache"       { fill: #eef3ff }

agent backend "Backend" {
  layout {
    worker
  }
  agent worker "Worker"
}

browser -R> server "HTTP"   // request/response channel
server  ->  db              // write access
server  <-  cache           // read access
server  -o- worker          // channel

style agent { font: "Inter" 12 }
sizing { cell 160x80  gap 60 40 }
```

## Lexical rules

- Comments: `//` to end of line.
- Identifiers: `[A-Za-z_][A-Za-z0-9_]*`. Hyphens are not allowed, so `a->b` parses without spaces.
- Reserved words (not usable as ids): `diagram agent storage layout sizing style template use titleblock`.
- Qualified ids `a.b` address nodes inside template instances (see [Templates](#templates)).
- Strings: `"..."`, with `\"`, `\\` and `\n` (line break) escapes.
- A statement must stay on one line. Multi-line content is only allowed inside `{ }`.

## Header

```
diagram <type> ["Title"]
```

The header must be the first statement. `<type>` selects the diagram type: `fmc-block` (block diagrams), `fmc-state` (state diagrams, see [State diagrams](#state-diagrams-fmc-state)) `fmc-er` (entity relationship diagrams, see [ER diagrams](#er-diagrams-fmc-er)) or `fmc-petri` (Petri nets, see [Petri nets](#petri-nets-fmc-petri)). The optional title is drawn top-left and is also emitted as the SVG `<title>`. To keep the title (SVG `<title>`, title block name) but not draw it:

```
style title { display: none }
```

`style title { … }` also takes `color`, `font`, `font-size` and `font-family` (default: node text, 3px larger, bold). Other attributes give a warning; `display` anywhere else too. A node named `title` is still styled with `style title`.

## Layout matrix

```
layout {
  a  .  b  b
  c  c  b  b
}
```

- One line per matrix row. Cells are separated by whitespace.
- Each cell is an id, `.` (empty) or `...` (ellipsis: three dots for "more of the same", e.g. `server_1 ... server_n`). The dots run horizontally, vertically when nodes sit above/below and none beside, or diagonally (`⋱` / `⋰`) when the only neighbouring nodes are diagonal, e.g. `node_1 . / . ... / . . node_m` (three rows) for dots from `node_1` down to `node_m`. A column or row that holds a `...` and otherwise only `.` cells or nodes spanning other tracks is narrow by default (20px) and doesn't take extra space; edges avoid the dots.
- Repeating an id across cells makes it span them. The cells can form any shape (rectangle, L, T, U, …) as long as they are connected side by side. Diagonal-only contact or separate groups are errors.
- A non-rectangular node is drawn as the outline of its cells, with the gaps between them filled in. Storages get rounded corners. The label is centered in the largest rectangle inside the shape, and edges attach at the center of the outline on each side. A port with a position (`a.right_75`) lies on the outline as well: in the notch of an L, on the notch's edge.
- Nodes with children must occupy a rectangle.
- All rows must have the same number of cells.
- Every node declared in a scope must appear in that scope's layout, and every id in the layout must be declared in that scope.
- A scope without a `layout` places its children in one row, in declaration order. In Petri nets it stacks them in one column instead (lanes still go side by side), see [Petri nets](#petri-nets-fmc-petri).
- `}` must be on its own line.

### Scopes and nesting

The diagram is the root scope. A node with a `{ }` block containing child nodes is a scope of its own, with its own `layout`. It is drawn as a compound box with its label at the top (see the `label` attribute), and its children laid out inside:

```
agent backend "Backend" {
  layout {
    api  queue
  }
  agent   api   "API"
  storage queue "Queue"
}
```

Nesting is the only grouping mechanism. Ids are unique across the whole file, so edges can connect nodes in different scopes.

### Sizing

```
sizing { cell 160x80  gap 60 40  columns 120 200  rows 60  padding 24 }
```

| property | meaning | default |
|---|---|---|
| `cell W x H` | default size of one matrix cell | `140x70` |
| `gap X [Y]` | space between columns / rows | `60 50` |
| `columns w1 w2 …` | per-column widths (rest use `cell`) | – |
| `rows h1 h2 …` | per-row heights (rest use `cell`) | – |
| `padding P` | space around the scope's content | root `24`, nested `16` |

Nested scopes inherit `cell` and `gap` from their parent. All sizes are minimums: a track grows when a label or nested scope needs more room. Extra space in a compound node is spread evenly over its tracks.

A leaf node keeps the nominal size of its span and is centered in its area. A row stretched by a large neighbour therefore does not stretch the node. Compound nodes fill their whole area.

## Nodes

```
agent   <id> ["Label"] [human [left|right|top|bottom]] [stacked] [.class …] [{ … }]
storage <id> ["Label"] [stacked] [variant] [.class …] [{ … }]
channel <id> ["Label"] [.class …] [{ … }]
```

A storage block may contain a `table { }` (see [Tables](#tables)).

The label defaults to the id.

| flag | rendering | FMC meaning |
|---|---|---|
| `human [left\|right\|top\|bottom]` | stick figure next to the label on the given side; default `top` (`left` on compound nodes); agents only | human agent |
| `stacked` | second outline offset behind the box | multiple instances |
| `variant` | dashed outline | structure variance (block diagrams, storages only) |

FMC shapes (following the [FMC block diagram reference sheet](https://www.fmc-modeling.org/notation_reference)):
- agent: angular rectangle
- storage: pill (fully rounded ends); edges end on the rounded outline
- outlines of agents, storages and channel circles are heavier (`2`) than connections (`1`)

### Shared channels

`-o-` and `-R>` join exactly two agents. A channel that several agents use is a `channel` node: a channel circle in its own layout cell, joined to each agent with `--`:

```
layout {
  node_1  .        tracker
  .       torrent  .
  node_m  .        .
}
channel torrent "torrent" { responder: tracker }
node_1  -- torrent
node_m  -- torrent
torrent -- tracker
```

- The circle has the size of an edge's channel circle and sits in the middle of its cell; the label goes beside it, on the first of right, bottom, left, top that no arc attaches to (`label: <side>` picks one).
- `responder: <agent>` makes it a request/response channel: the R marker sits beside the circle, its arrow pointing along the arc to that agent. It goes on a free side across that arc, or beside the arc itself when none is free; `r-marker: <side>` picks one. The responder must be joined to the channel.
- Arcs are plain lines; a label on an arc is allowed. `--` in block diagrams only joins an agent and a channel node; other edges cannot end at a channel node. A channel joined to fewer than two agents gives a warning.
- Channels cannot contain nodes and take no flags. `style channel { … }` styles all of them (default: like edge labels, font size `10`).

### Tables

A storage can show a table, written as a Markdown table inside `table { }`. One row per line, `}` on its own line:

```
storage orders "Orders" {
  table {
    | id  | customer  | total |
    | --- | :-------: | ----: |
    | 1   | **Alice** | 12.50 |
    | …   | …         | …     |
  }
}
```

- A separator line (`| --- |`) right after the first row makes that row the header (bold, tinted). Without one there is no header; a separator anywhere else is an error.
- Separator cells set column alignment: `:--` left (default), `:-:` center, `--:` right.
- Cells support inline Markdown (bold, italic, `` `code` ``). Write `\|` for a literal pipe. Rows are taken verbatim: `//` inside a row is cell text, not a comment.
- Rows may have different numbers of cells; missing cells are empty.
- Only leaf storages can have a table (not agents, not storages with child nodes).
- The label goes above the table (`label: left|right|bottom …` moves it); the storage grows to fit both. Its corners are rounded only as far as the table stays inside the outline (`corner-radius` overrides).
- `table-align: <left|center|right> <top|center|bottom>` (one or both, any order; a missing axis is centered) places the table in the space the label leaves, e.g. `table-align: bottom right`. Default: horizontally centered, just below a top label.
- Cell text is 2px smaller than the node's font size.
- `format` pads the cells into aligned columns.

### Icons and pictures

A node can show an icon from the [Lucide](https://lucide.dev/icons) set or a picture:

```
agent   web   "Web Server" { icon: server }                         // above the label
storage db    "Orders"     { icon: database; icon-position: left }  // left of the label
agent   api   "API"        { icon: webhook; icon-position: top right; icon-color: #0969da }
agent   shop  "Shop"       { image: "logo.png"; icon-size: 40 }
```

- `icon: <name>`: a Lucide icon by its name on lucide.dev (`hard-drive`; case and dashes don't matter: `HardDrive` works too). An unknown name gives a warning with similar names. Drawn with the node's line color, or `icon-color`.
- `image: "<address>"`: a picture: a URL or a `data:` URI. The CLI also takes a file path (relative to the `.am` file) and embeds the file (png, jpg, gif, webp, svg), so the SVG stands alone and PNG output shows it; pictures from URLs are not drawn in PNG output. With both `icon` and `image`, only the picture is drawn (warning). In the live editor, drop a picture file on a node in the preview (or on its declaration in the source), paste one with the cursor in a node's declaration, or use the node's context menu (Style → Picture): it goes into the source as a `data:` URI, scaled down to at most 256px (SVGs up to 100 KB as they are).
- `icon-position`:
  - `top` (default), `bottom`, `left`, `right`: next to the label. The label and the icon form one block, placed where the label goes (`label: …`); the node grows to fit it.
  - two words, `top left`, `top center`, `top right`, `middle left`, `bottom right`, … (any order), or `center`: a fixed spot inside the node, 8px in from the outline, regardless of the label (it may overlap a long label). In circles the spot is inside the inscribed square.
- `icon-size: <px>`: size of the (square) icon or picture; default 24 for icons, 32 for pictures. Pictures keep their aspect ratio inside it.
- Available on agents, storages, states, entity sets, transitions and subnets, and lanes. Not drawn on small symbols (shared channels, places, NOPs) or relations (warning), nor on nodes with a non-rectangular (L/T/U) area. On edges the attributes have no effect (warning).
- ASCII art leaves icons and pictures out (the node keeps the room for them).

## Edges

```
<from>[.side] <op> <to>[.side] ["label"] [#name] [.class …] [{ attrs }]
```

`.side` (`top|bottom|left|right`) fixes where the edge attaches: the side's center, or a position along it with `_<percent>`, e.g. `a.bottom_25`, `a.bottom_50`, `a.bottom_75` for three connection points (left→right on top/bottom, top→bottom on left/right; 0–100). A straight line is used when the other node lies across from that point.

`#name` names the edge so other edges can refer to it (`align: name`) and `style name { … }` can style it. Edge names share the id namespace with nodes.

| op | name | endpoints | drawn as |
|---|---|---|---|
| `->`  | write access   | agent / storage | arrow to `to` |
| `<-`  | read access    | agent / storage | arrow to `from` |
| `<->` | modify access  | agent / storage | two directed edges in opposite directions (two arcs when straight, two parallel lines when bent) |
| `-o-` | channel        | agent / agent   | line with a small circle |
| `-R>` | request/response channel | agent / agent | circle plus a small `R▶` beside it; the triangle points from requester (`from`) to responder (`to`) |
| `--`  | arc to a shared channel | agent / `channel` node | plain line (see [Shared channels](#shared-channels)) |
| `<R-` | request/response channel, reversed | agent / agent | `a <R- b` is the same as `b -R> a` |

Access edges need exactly one agent and one storage, in either order. Channels need two agents. `-r>` and `<r-` are accepted as `-R>` and `<R-`; `format` writes them in uppercase.

### Routing

Edges are orthogonal and attach at the **center of a node side** (top, right, bottom or left). One exception: when two nodes face each other and the center of the narrower node's side lies within the wider node's side (for example, a node above a wide node that spans several columns), the edge runs straight at the narrower node's center. A `<->` may also run straight through the middle of any overlap, so its lens is always symmetric. The router tries every combination of sides and joins the two centers with:
- a straight line;
- an L;
- a Z, or a U-shaped detour, through the grid gaps.

It picks the path that crosses no boxes, then the one with the fewest overlaps with other edges and box borders, the fewest crossings and bends, and the shortest length. Edges that can be drawn straight or with few bends are routed first, so they get first pick of the side centers.

An explicit side pins that end of the edge. The other end is still chosen automatically:

```
renderer.right <-> config.bottom
a.bottom -> b
```

If several edges compete for the same side of a node, some of them have to take a detour. To avoid that, rearrange the matrix or pin the sides yourself.

`route-y` chooses where the path's horizontal part runs, and `route-x` its vertical part:

| Value | Line |
|---|---|
| `route-y: <node> <node>` | middle of the gap between the two nodes (where they overlap on that axis: halfway between their centers) |
| `route-y: <node> top\|bottom\|middle` | that side (or the center) of the node; `route-x` takes `left\|right\|center` |
| `route-y: <node>` | the node's center |
| `route-y: <edge>` | the same line as the named edge (`#name`): its own `route-y`, else the middle horizontal part of its path. A straight vertical edge has none: edges sharing an end with it branch off in the gap nearest that end (a fan from the same node), others at its middle |

Only paths with a part on that line are considered (they may take a detour through the gaps to reach it); if no path can have one, the edge is routed as usual. Edges that share an end and run on the same line overlap there instead of avoiding each other, so a class draws a fan with one shared line:

```
ready.bottom -> change_node.top .fan
ready.bottom -> change_pool.top .fan
style .fan { route-y: change_preset change_node }
```

Channel circles and labels sit in the middle of the longest stretch of the path that crosses no box border. Parallel edges crossing the same gap line up: their channels and labels get the same height (vertical edges) or x position (horizontal edges), as long as each still fits between the borders. Use `align` (see Styling) to choose explicitly, e.g. `align: <node> <node>` for the gap between two nodes.

## Title block

A blueprint-style title block, in the lower right corner by default:

```
titleblock {
  project: Fleet Management
  diagram: System overview          // default: the diagram title
  description: Agents, storages and channels of the fleet setup.
  company: ACME Corp.
  creator: J. Smith; reviewer: J. Doe
  date: 2026-12-09; version: 1.10
  position: bottom right            // top|bottom and/or left|right
  frame: on                         // on (default) | off
}
```

- Fields: `project`, `diagram`, `description`, `company`, `creator`, `reviewer`, `date`, `version`. Empty fields are left out. Values are taken as written up to `;`, a line break or `//` (runs of spaces become one); use a `"string"` for text containing `;`. `\n` breaks the line, quoted or not (`\\n` for a literal `\n`). Markdown works as in labels; the description wraps.
- Layout: project (bold), diagram, description on their own rows; company · creator · reviewer; date · version. Each cell has a small caption.
- `frame: on` draws a border around the whole drawing, with the title block in its corner. `frame: off` draws only the block.
- If the corner holds part of the diagram (a node, an edge, a label), the drawing grows (down for a bottom block, up for a top one), so the block never covers anything.
- At most one title block, at the top level. Unknown fields give a warning.

## Templates

A template is a reusable node body. Define it at the top level, then `use` it inside any node block:

```
template studio(node_label, os = "Linux") {
  label: bottom left
  layout {
    files  node
  }
  storage files "Files"
  agent node "{node_label}\n({os})" {
    layout {
      fleet_agent
    }
    agent fleet_agent "Fleet Agent"
  }
  node <-> files "bind mount"
}

agent studio_1 "Studio A" { use studio("Node 1") }
agent studio_m "Studio B" { use studio("Node m", "Windows") }

studio_1.fleet_agent -R> fleet_management "heartbeat"
```

- `use name("arg", …)` inserts the template's body at that point, as if written there: layout, nodes, edges, attributes, tables, styles, and further `use`s. Attributes written after it override the template's.
- Parameters are filled in by position; a parameter with `= "default"` may be left out. `{name}` in any string (labels, edge labels, table cells, attribute values) is replaced; other `{…}` stays as written.
- Ids declared in a template are scoped to the instance: `files` in `studio_1` becomes `studio_1.files`. Inside the template, plain ids refer to its own nodes (ids it doesn't declare refer to the diagram's). From outside, use the qualified id in edges, `align` and `style`: `studio_1.fleet_agent`, `studio_1.fleet_agent.top` (port).
- Edge names (`#name`) inside a template are scoped the same way.
- Errors: unknown template, missing or extra arguments, a template using itself, duplicate template names, a template not at the top level, `use` outside a node block.

## State diagrams (`fmc-state`)

A simplified FMC state diagram: states joined directly by directed transitions (not bipartite like a Petri net, so it is quicker to draw). Layout matrix, sizing, styling, classes, templates, title block, ports, edge labels, `channel-at` and `align` work as in block diagrams; so do the arrowheads.

```
diagram fmc-state "Order Lifecycle"
  
layout {
  created    paid  shipped  delivered
  cancelled  .     .        done
}

style state { shape: rounded }
style .start { start: true }

state created   "Created" .start
state paid      "Paid"
state shipped   "Shipped" { shape: circle }
state delivered "Delivered"
state cancelled "Cancelled"
state done      "Done"

created   -> paid      "payment\nreceived"
paid      -> created   "payment\nreversed"
created   -> cancelled "timeout 30 min"
paid      -> shipped   "label printed"
shipped   -> shipped   "tracking update"
shipped   -> delivered "handed over"
delivered -> done
cancelled -> done      "refund issued"
```

- `state <id> ["Label"]`: a rounded box that fills its cell (like a storage), or with `shape: circle` a circle in the middle of its cell (as large as the cell allows, at least big enough for the label). `style state { shape: circle }` applies to all states.
- Start state: `start: true` (inline, per class or per id), drawn with a second, thinner outline of the same shape just inside. End states are ordinary states.
- Transitions are always `->`; other operators are errors. A label is optional.
- Self-loops (`a -> a`) go out of the right side and into the top by default; ports pick other sides (`a.bottom -> a.bottom`, `a.left -> a.right`). The label sits outside the loop.
- `a -> b` and `b -> a` (both without ports) are drawn as two parallel lines, each label on its outer side.
- Several start states are allowed; a diagram without one gives a warning.
- Sub-states: a state can hold states with their own `layout { }`, like nested nodes in block diagrams. It is drawn as a rounded rectangle (corner radius 16, `corner-radius` changes it) with its label on top (centered); `shape: circle` does not apply to it (warning). A sub-state can be a start state. Edges may cross levels (`idle -> build`, `running -> idle`); self-loops stay inside the parent.

  ```
  state running "Running" {
    layout {
      fetch  build
    }
    state fetch "Fetch" { start: true }
    state build "Build"
    fetch -> build
  }
  idle -> running
  build -> done
  ```

- Not available: tables and the flags `human`, `stacked` and `variant` (structure variance is a block diagram notion). Labels are not automatically lined up with each other; use `align` for that.
- `state` is not a reserved word: it stays usable as an id. In block diagrams, `style state { … }` styles a node named `state`.

## ER diagrams (`fmc-er`)

FMC entity relationship diagrams (value range structures), after the [FMC reference sheet](https://www.fmc-modeling.org/download/notation_reference/Reference_Sheet-ER_Diagram.pdf). Layout matrix, nesting, sizing, styling, classes, templates, title block, ports, `align` work as in block diagrams. `relation-at` places the relation square on an edge, like `channel-at` places a channel (`relation-at: start|middle|end|bend [n]`); `channel-at` is an error here (there are no channels in ER diagrams).

```
diagram fmc-er "HTTP"

layout {
  client   .        conn     .        server
  .        .        tx       .        .
  message  message  message  message  message
  reqline  .        .        .        status
}

entity client "HTTP Client"
entity conn   "Connection"
entity server "HTTP Server"

entity message "HTTP Message" {
  layout {
    req  res
  }
  entity req "HTTP Request"
  entity res "HTTP Response"
}

entity reqline "Request Line" {
  attribute "method"
  attribute "request URI"
  attribute "HTTP version ID"
}
entity status "Status Line" {
  attribute "HTTP version ID"
  attribute "status code"
  attribute "reason phrase"
}

relation tx "transaction" reified

client <-  conn
conn   ->  server
client ->  req    "sends"
server ->  res    "is sent by"
conn   ->  tx     "transmission" { role-from: "means of transfer" }
tx     --  req
tx     --  res
req    <-> reqline
res    <-> status { card-to: 0..1 }
```

**Entity sets.** `entity <id> ["Name"]`: a rounded box (pill; with several lines a rounded rectangle), or a circle with `shape: circle`. Attributes are listed under the name as `- A1`: either `attribute "A1"` lines in the entity's block, or a Markdown list in the label (`"E\n- A1\n- A2"`). Nesting entity sets is partitioning into subsets (drawn as a rounded rectangle around them). `structure` makes a structure entity set (dashed outline around entity sets and relations).

**Relations between two entity sets** are edges; a small square sits on the arc, its label (the relation qualifier) beside it:

| edge | relation | square |
|---|---|---|
| `a -- b` | n:m | empty |
| `a -> b` | 1:n: each element of `a` takes part exactly once (`(1)` at `a`, `(1..n)` at `b`) | arrow toward `b` |
| `a <- b` | 1:n the other way | arrow toward `a` |
| `a <-> b` | 1:1 | double arrow |

The implicit cardinalities of 1:n and 1:1 aren't drawn; give deviating ones explicitly. `a -- a` is a recursive relation (a loop).

**Cardinality ranges and roles** go next to the arc, close to the entity set at that end: `card-from`, `role-from` (the `from` end) and `card-to`, `role-to`, e.g. `{ card-from: 0..n; role-from: sender; card-to: (1) }`. Values like `0..n`, `(1..n)`, `0..*` need no quotes.

**n-ary relations** are nodes: `relation <id> ["Qualifier"]` is the same relation symbol as on an edge (a rectangle, long side along its `arrow`) in its own layout cell (qualifier beside it, right by default, `label:` moves it), connected with plain arcs `r -- a` (with `card-*` / `role-*` as needed). `relation <id> "Q" reified` is a reified relation: a circle holding the qualifier and the square; it is an entity set itself, so it can take part in other relations (`conn -> tx`) besides its own arcs (`tx -- req`). Arcs to a (not reified) relation must be `--`; two relations can only be connected when one of them is reified (it is an entity set).

The symbol of a relation node (square, or the one inside a reified relation) shows its kind with `arrow`:

| attribute | relation | symbol |
|---|---|---|
| (none) | n:m | empty |
| `arrow: <participant>` | 1:n, arrow toward that participant | arrow |
| `arrow: both` | 1:1 (needs exactly two participants) | double arrow |

```
relation tx "transaction" reified { arrow: both }
tx -- req
tx -- res
```

The symbol turns toward its participants: horizontal when they are left/right of the relation, upright when above/below. Participants are the sets connected by the relation's own arcs (`--`); relations a reified relation takes part in itself (`conn -> tx`) don't count. `arrow` naming a set that isn't connected is an error; on edges it has no effect (the operator sets the kind there).

**Orthogonal partitioning** (an additional, independent split of an entity set):

```
partition human: european non_european "origin"
partition customer.left: private.right business.right "type"
```

draws a triangle beside `human`, its tip joined to the entity set by a short line, on the side facing the parts (`partition human.bottom: …` picks the side, `human.right_30` also the position), and an arc from its flat side to each part. As on the FMC reference sheet, the triangle is tall and flat: its flat side is at least 1.3 times the entity set's side and grows (up to 2 times) to reach the parts, so the arcs run straight where they can; it stays within the drawing, and with little room to the parts the triangle and its line get smaller. The label sits at the outer corner of the flat side. Ports on the parts (`private.right`, `business.top_30`) say where their arcs end. The label is optional. The parts must be entity sets outside `human` (nested ones already are a partitioning). `style partition { … }` styles the arcs and triangles; a partition can also take classes and an inline `{ … }` block.

Not in this version: overlapping entity sets (a set inside two others).

## Petri nets (`fmc-petri`)

FMC dynamic structures: transition-place Petri nets, after the reference sheets [(1)](https://www.fmc-modeling.org/download/notation_reference/Reference_Sheet-Petri_Net_(1).pdf) and [(2)](https://www.fmc-modeling.org/download/notation_reference/Reference_Sheet-Petri_Net_(2).pdf). Layout matrix, spans, `...`, sizing, ports, styles and classes, templates, title block, `align` and `channel-at` work as in block diagrams. Default sizing is smaller (cell `120x28`, gap `30 22`).

```
diagram fmc-petri "Web Server"

layout {
  browser  server
}

lane browser "Web Browser" {
  layout {
    ready
    send
    wait
    render
  }
  place      ready marked
  transition send   "send request"
  place      wait
  transition render "render page"
}

lane server "Master Server" {
  layout {
    req
    work
  }
  place      req
  transition work "receive request" "process" "return page"   // compact sequence
}

ready  -> send
send   -> req
send   -> wait
req    -> work
work   -> wait
wait   -> render
render -> ready
```

| node | drawn as |
|---|---|
| `transition t "Label"` | rectangle as wide as its text, centered in its cell; as high as the rows it spans are sized (`cell`, `rows`), not stretched with them when a longer lane makes them taller; spanning several columns makes it a bar (fork/join) |
| `transition t "T1" "T2" "Tn"` | compact sequence: the transitions directly on top of each other, no places between (`"..."` = a ⋮ row). Arcs come in at the top and leave at the bottom (ports pick other sides). A `{ … }` right after a label gives that transition its own icon or picture (`"Download" { icon: cloud-download } "Store" { icon: cloud-upload }`; only `icon`, `image`, `icon-position`, `icon-size`, `icon-color`). A block after the last label is the transition's own block, so its icon goes with the last label |
| `transition t "T1" () "T2" (marked) "T3"` | compact sequence with places between some of its transitions: `()` a place, `(marked)` one with a token, each with arcs to the transitions above and below. They have no id (arcs from elsewhere can't reach them) and no layout cell |
| `nop n` | NOP: a small empty bar, lying across the flow: upright when more of its arcs name a left / right side (`n.left`, `n.right`) than a top / bottom one; `shape: vertical\|horizontal` sets it |
| `place p` | place (capacity 1): small circle; `marked` adds a token; a label is an annotation beside it (right; `label:` moves it) |
| `place p { capacity: 5 }` / `{ capacity: inf }` | multi-token place: larger circle with `cap. 5` below / double circle |
| `place p stack` / `place p return` | stack place (S) / return place (R) |
| `transition t "Sub" { layout … }` | transition-bordered subnet: grey rectangle, title top left |
| `place p "Sub" { layout … }` | place-bordered subnet: grey rounded rectangle, title top left |
| `lane l "Agent" { … }` | swimlane: no box, the responsible agent's name (bold italic) at its top left, dashed dividers to the neighbouring lanes (see [Lanes](#lanes)) |

Subnets and lanes may be `stacked` (n instances, copies behind).

### Lanes

A lane groups nodes under a title; it does not lay them out. Its nodes are declared in its block and placed in the layout of the scope the lane sits in, normally the diagram's, so rows and columns are shared across lanes. The lane's area is the rectangle around its nodes' cells (empty cells inside it belong to the lane), reaching to the middle of the gaps around it, or of the padding at the diagram's edge. Lanes need not be full columns, as on the reference sheet:

```
diagram fmc-petri "Web Server"

layout {
  ready   .  req      mutex
  send    .  accept   .
  .       .  p1       .
  .       .  receive  .
  .       .  c_start  .
  wait    .  c_work   .
  render  .  c_done   .
}

lane browser "Web Browser" {     // columns 1–2, all rows
  place      ready  marked
  transition send   "send request"
  place      wait
  transition render "render page"
}
lane server "Master Server" {    // columns 3–4, rows 1–4
  place      req
  place      mutex "mutex" marked { label: left }
  transition accept  "accept"
  place      p1
  transition receive "receive request"
}
lane child "Child Server" {      // columns 3–4, rows 5–7
  place      c_start
  transition c_work "process"
  place      c_done
}
```

- `align-top: <lane>` (also `align-bottom`, `align-left`, `align-right`, or `align: <lane> top …`) extends the lane's area on that side to the other lane's area, so lanes side by side start (and their titles sit) in the same row: `lane be "Backend" { align-top: user }`. A node instead of a lane extends it to that node's cells. The area only grows; a node of another lane inside it is still an error.
- The title sits at the top left of the area; the gap above the lane's first row grows to fit it. It is bold italic; `font-style: normal` and `font-weight: normal` make it upright / regular (also for all lanes: `style lane { font-style: normal }`).
- A dashed divider runs in the middle of the gap toward the lanes on the right and below. `border: right bottom` (any of `top right bottom left`, or `all`, `none`) picks the sides instead; on a side without a neighbouring lane the line runs along the area's edge. `stroke`, `stroke-width` and `stroke-dasharray` (`8 5` by default, `none` = solid) style it.
- Lane areas may not overlap, and a node of the scope may not sit in a lane's area without being declared in that lane (errors).
- A lane inside such a lane is an error. Subnets inside a lane are cells of the layout as usual, with their own inner layout.
- **Lanes as boxes**: a lane with a `layout` of its own, or whose id is a cell of its scope's layout, is laid out like a subnet instead: its nodes in its own grid, the lane as one cell (as in the example at the top of this section). Without a layout and without cells for its nodes in the layout around it, its nodes stack in one column.

**Arcs** are `->` (directed) and connect a place with a transition (or NOP) only: two places or two transitions in a row are errors (for transitions without places between them use a compact sequence; with an unnamed place between them, `"T1" () "T2"`). A label is a condition, placed near the start of the arc (after the place; `channel-at` moves it). `weight: n` shows `[n]`. Arcs may cross a subnet's border to any place or transition inside, whatever the subnet's border. Lanes can't be connected (they are areas, arcs cross them).

### Shortcuts: arc chains, lists and inline declarations

Sequences of places and transitions are quicker to write as one statement:

```
lane client "Client" {
  (ready "idle" marked) -> [send "send request"] -> (wait) -> [render "render page"] -> ready
}
lane server "Server" {
  (inbox { capacity: 5 }) -> [accept "accept" () "parse"] -> (out) -> [reply "send reply"]
}
send -> inbox
reply -> wait
```

- **Chains**: `a -> t -> b -> u` is one arc per hop. A condition (`"…"`) and a name (`#n`) after a node belong to the arc that ends there: `c -> fast "hit" -> merged`.
- **Line breaks**: a chain may continue on the next line before or after an operator, or after a `,`; the formatter indents the later lines one level:

  ```
  (preset_start)
    -> [dl_binary "Download the game binary"]
    -> ()
    -> [build_image "Build the image"]
  ```
- **Lists**: `a, b -> t` (join) and `t -> c, d` (fork) make an arc for every pair.
- **Styling arcs**: `{ … }` and classes after an inner node apply to the arc that ends there; after the last node of a chain of several hops, to every arc of the chain (`a -> t -> b .slow { weight: 2 }`).
- **Inline declarations**: `[t "Label"]` declares a transition, `[t "T1" () "T2"]` a compact sequence, `[n nop]` a NOP, `(p "Annotation" marked)` a place, where they are used. They take what the full declaration takes, inside the brackets: flags, classes and a `{ … }` block (`(inbox { capacity: 5 })`, `[t "T" .hot { fill: #fff8e6 }]`). A bare id refers to a node declared elsewhere (`-> ready`). A place without an id is **anonymous**: `()`, `(marked)`, `("annotation" marked { capacity: 2 })`. Nothing else can refer to it, and it has no layout cell, so it only works in a scope without a layout (an error otherwise). An inline declaration may also stand on its own line, without arcs (e.g. the only transition in a subnet: `[sub "S" { [t "T1" "T2"] }]`); it declares the node like the full statement. An anonymous `()` can't stand alone (nothing could refer to it).
- **Inline subnets**: `[s "Title" { … }]` (or `(s "Title" { … })`) holds a net of its own, which may be written with chains too. A chain runs into it at its first node and out of it from its last, so `(start) -> [s "Prepare" { [download "…"] -> () -> [build "…"] }] -> (done)` makes the arcs `start -> download` and `build -> done`. An arc that names the subnet's id elsewhere still ends at its border.
- **Ports on inline nodes**: `[t "T"].top`, `(p).left`, `[s "S" { … }].top` set where the chain's arc comes into that node; on the first item of a chain, where the arc goes out. On a subnet the port applies to the inner node the chain enters.
- Inline nodes belong to the scope the chain is written in and need a cell in its layout like any node, unless the scope has no layout: then its nodes stack **in one column**, in the order they first appear. Transitions there keep their own height, centered in their row. For nodes side by side (forks, joins) give the scope a layout.
- Chains also work in the other diagram types (`a -> b -> c`, `a, b -o- c`); inline `[ ]` / `( )` declarations are Petri net nodes.
- The formatter spaces chain lines but does not align them with the lines around.

## Text formatting

All texts (labels, edge labels, the title) support basic Markdown:

| syntax | result |
|---|---|
| `**bold**` | bold |
| `*italic*` or `_italic_` | italic (`_` inside a word, e.g. `snake_case`, stays literal) |
| `` `code` `` | monospace |
| `- item`, `* item`, `+ item` at line start | bullet list item |
| `1. item` at line start | numbered list item |
| `\*`, `\_`, `` \` ``, `\\` | the literal character |

Use `\n` in a string for line breaks. Wrapped list items get a hanging indent, and a label that contains a list is left-aligned inside its label area (`text-align: center` centers it). Unclosed markers stay literal text.

## Styling

Attributes are `key: value` pairs inside `{ }`. As in CSS, attributes on the same line are separated by `;` (`{ label: left center; align: ssh }`); a line break also ends an attribute, and a trailing `;` is optional. A missing `;` is a syntax error:

| key | example |
|---|---|
| `fill` | `fill: #eef3ff` (on `-o-` and `-R>` edges: the channel circle) |
| `stroke` | `stroke: #c0392b` |
| `stroke-width` | `stroke-width: 2` |
| `stroke-dasharray` | `stroke-dasharray: 8 5` (dashed outline of a node, or a lane's dividers; `none` = solid) |
| `color` (text) | `color: #333` |
| `font` | `font: "Inter" 12`, `font: 11` |
| `font-family` | `font-family: "Inter"` |
| `font-size` | `font-size: 14` |
| `label` | `label: top center`, `label: left`, `label: bottom end`: label position `top\|bottom\|left\|right\|center` with alignment `start\|center\|end` along that side (nodes default `center`; a direction works too: `bottom left` = `bottom start`, `right bottom` = `right end`). Defaults: leaf nodes `center`, compound agents `top start`, compound storages `top center`. Compound nodes reserve the label's space on that side; compound storages also reserve it on the opposite side, so the children sit centered between the rounded ends On edges: `top`/`bottom` for horizontal lines, `left`/`right` for vertical ones, `center` on the line; the label moves to the longest segment that can take the side, and only an edge without one keeps the default (below / left). The alignment aligns multi-line text inside the label block (default: towards the line, centered above/below). On `-R>` the R marker moves to the other side |
| `text-align` | `text-align: left\|center\|right`: how the lines of a node or edge label line up inside its text block; the block itself stays where `label` puts it. Default: left for labels with a list, else by the label's position |
| `table-align` | storages with a table: `table-align: bottom right`, `table-align: left` (see [Tables](#tables)) |
| `r-marker` | `-R>` edges: `r-marker: top\|bottom\|left\|right` puts the `R▶` marker on that side of the channel circle. Default: above horizontal and right of vertical lines, on the other side if the label is there; on a bend, a side the line doesn't use |
| `responder` | `channel` nodes: `responder: <agent>` makes the shared channel a request/response channel towards that agent (see [Shared channels](#shared-channels)); `r-marker` on the channel node places its marker |
| `channel-at` | edges: `channel-at: bend` puts the channel (and label) on the first bend of the path; `bend 2` on the second (the last one if there are fewer), `start` / `end` near the respective node, `middle` halfway along the path. Overrides automatic alignment and `align` |
| `relation-at` | ER diagrams, edges: the same for the relation square (and its qualifier), e.g. `relation-at: middle`. In ER diagrams it replaces `channel-at`, which is reserved for the other types (each name is an error in the other's diagrams) |
| `route-x`, `route-y` | edges: where the path's vertical / horizontal part runs: `<node> <node>` (the gap), `<node> <side>`, `<node>` (its center) or a named edge (its line); see [Routing](#routing). On nodes: warning |
| `align` | nodes: `align: <node> <top\|bottom\|left\|right\|center\|middle …>` moves those sides of a node's box onto the same sides of another node, e.g. `align: fleet_images top` (the other node may be nested elsewhere). `center` / `middle` line up the horizontal / vertical center instead and keep the box's own size (`align: ready center`); for these the box may also move into the empty cells (`.`) beside its cell area, across its whole span (a start state in row 1 next to a composite state spanning rows 1–2 centers on it when the cell below it is empty); where the box would leave that area it shrinks evenly on both sides. Per side: `align-top`, `align-bottom`, `align-left`, `align-right`, `align-center`, `align-middle: <node>`, so different sides can follow different nodes (`align-top: game_backups; align-bottom: fleet_images`). The box only shrinks within its own cell area; reaching outside it gives a warning. A node with children lays them out again inside its new box (a warning if they no longer fit); it cannot align with its own children or parents. Not available for non-rectangular (L/T/U) nodes. The other node can also be a port, `<node>.<side>[_<percent>]`, which stands for that point on its outline: `align: node_1.fleet_agent.right_75 middle` centers a node on the point where an edge from `right_75` leaves, so that edge runs straight. Small fixed-size nodes (channels, places, relation squares, NOPs) keep their size and move instead: the named side onto the other node's side (both of `top`/`bottom` or `left`/`right`: centered between them), `center` / `middle` onto its center; they too stay within their cell area. Edges: `align: <id>` puts the channel/label at the same height (vertical line) or x position (horizontal line) as the channel/label of the named edge (`#name`; a label beside a vertical line lines up with the text of that edge's label above or below its horizontal line), the center of the node `<id>`, or a port `<node>.<side>[_<percent>]` (`align: build.left_25`: a quarter of the way down build's left side). `align: <node> <node>` puts it in the middle of the gap between the facing sides of the two nodes instead, e.g. `align: node game_files` for every line running from `node` down to `game_files`, wherever inside them the lines start and end (on an axis where the nodes overlap, halfway between their centers). It moves along the line, between the box borders it crosses; if the line has no matching point, the default position is kept. Unknown ids and circular references are errors. Node-only attributes (`align-top` …, `table-align`, `human-size`) give a warning on edges |
| `corner-radius` | `corner-radius: 12`. On edges: rounded bends (default `8`; `0` = sharp). On storages: corner radius of the outline, capped at a pill (default: as round as possible). Agents are always angular; setting it on an agent gives a warning |
| `human-size` | `human-size: 40` (height of the human figure in px, default `40`) |
| `min-width`, `min-height` | nodes: smallest box size, in px or as large as other nodes: `min-width: 150`, `min-width: change_game_server`, mixed `min-width: a b 120` (the largest wins). The box still grows when its label needs more. A named node counts with the size its own content (and its own `min-*`) needs; nodes naming each other all get the largest. One rule gives all transitions the same size: `style transition { min-width: 150; min-height: 50 }` or `{ min-width: longest_one }`. Unknown ids are errors. No effect on fixed-size nodes (places, NOPs, channels: a warning) |
| `icon` | nodes: `icon: database`, a Lucide icon (see [Icons and pictures](#icons-and-pictures)) |
| `image` | nodes: `image: "logo.png"`, a picture (URL, data URI; CLI: also a file path) |
| `icon-position` | nodes: `top\|bottom\|left\|right` next to the label (default `top`), or a spot inside the node: `top left`, `bottom center`, `center`, … |
| `icon-size` | nodes: icon / picture size in px (default `24` / `32`) |
| `icon-color` | nodes: icon line color (default: the node's `stroke`) |
| `shape` | state diagrams: `shape: rounded\|circle` for states (default `rounded`); `style state { shape: circle }` for all of them |
| `start` | state diagrams: `start: true` marks a start state (second, thinner outline inside) |
| `capacity` | Petri net places: `capacity: 5` (larger circle, `cap. 5` below), `capacity: inf` (double circle) |
| `weight` | Petri net arcs: `weight: 2`, drawn as `[2]` beside the arc |
| `card-from`, `card-to`, `role-from`, `role-to` | ER diagrams, edges: cardinality range and role at the `from` / `to` end, e.g. `card-to: 0..n; role-from: sender` (see [ER diagrams](#er-diagrams-fmc-er)) |

Where they apply, from lowest to highest priority:

1. the theme (`theme <name> { … }`, see [Themes](#themes))
2. `style agent|storage|state|entity|relation|transition|place|nop|lane|edge|partition { … }` (`style title { … }` styles the title, see [Header](#header))
3. classes: `style .name { … }`, applied in the order the element lists them
4. `style <id> { … }`
5. inline `{ … }` on the node or edge

Unknown attribute names produce a warning.

A `style` rule written **inside a block** (a lane, a subnet, any compound node) applies only to the nodes and edges declared in that block, at any depth. Within each step above, global rules come first, then the rules of the enclosing blocks from the outermost to the innermost, so the nearest block wins:

```
style transition { fill: #f6f8fa }               // every transition
lane user "User" {
  style transition { min-width: change_game_server; min-height: change_game_server }   // only the User lane's
  transition change_preset      "Change a Preset"
  transition change_game_server "Change a Game Server"
  transition action_exec        "Start" { min-width: default }                      // the exception
}
```

**`<key>: default`** takes an attribute back to the theme's value: it drops every value of that key from the steps before it (`fill: default`, `min-width: default`). Each key resets on its own: `font-size: default` does not undo `font`.

### Themes

A theme sets the look of the whole diagram: colours, fonts and line widths of every element kind. Name a built-in theme in one top-level line, usually right under the header:

```
diagram fmc-block "Shop"
theme pastel
```

| theme | look |
|---|---|
| `default` | black lines on white, Helvetica (the FMC reference sheets); the same as no `theme` line |
| `print` | pure black on white, heavier lines, a serif font, for paper |
| `mono` | greys and a monospace font, like a technical drawing |
| `pastel` | soft colours per element kind (agents blue, storages amber, transitions sky, places rose …), Inter |
| `blueprint` | white lines on blueprint blue, monospace |
| `dark` | light lines on a dark background |
| `sketch` | hand-drawn: wobbly pen lines, warm paper, brown ink and a handwriting font |
| `bold` | thick lines and larger text, for slides |

A block after the name adjusts the theme for every element kind at once:

```
theme dark { font-family: "Inter"; font-scale: 1.1; line-scale: 1.5; background: #000000 }
```

| key | effect |
|---|---|
| `background` | canvas colour (also behind edge labels, channels and relation squares) |
| `fill` | fill of every node |
| `stroke` | colour of every line: nodes, edges, lane dividers |
| `color` | colour of every text |
| `font-family` | font of every label |
| `font-scale` | multiplies every font size, e.g. `1.2` |
| `line-scale` | multiplies every line width, e.g. `1.5` |
| `subnet-fill` | fill of Petri subnets that have no `fill` of their own |
| `roughness` | hand-drawn lines: `0` exact (the default except for `sketch`), `1` a steady hand, `3` a hasty one; outlines become wobbly double pen strokes, fills and text stay exact |

Single kinds, classes and elements are styled with `style` rules as usual: they apply on top of the theme (`theme dark` plus `style storage { fill: #3b2f00 }`). `<key>: default` goes back to the theme's value. An unknown theme name is an error, an unknown key or a bad value a warning; `theme` belongs at the top level and only once.

The editor's **Theme** menu switches the theme (it edits the `theme` line and keeps its block), and the CLI draws with another one with `--theme <name>` (the block still applies).

#### Palette

Every theme has named colours for roles. Use them wherever a colour goes, and as classes; switching the theme recolours them:

```
agent   api   "API"     .primary        // soft primary fill, primary outline
storage db    "Orders"  .error
agent   cache "Cache"   { stroke: accent; fill: accent-soft }
api -> db .warning                       // a warning-coloured arc
style .legacy { stroke: muted; color: muted }
```

| role | for |
|---|---|
| `primary` | the key elements |
| `secondary` | supporting elements |
| `tertiary` | a further group |
| `accent` | highlights, the path to look at |
| `info` | informational, neutral notes |
| `success` | success, healthy, done |
| `warning` | warning, degraded, needs attention |
| `error` | error, failure, critical |
| `muted` | de-emphasised: optional, external, legacy |
| `transient` | changes at run time: parts created, removed or reconnected (structure variance, e.g. with `variant`; default theme: black outline on a #c0c0c0 fill) |

- Each role also has a `-soft` tint (`primary-soft`) for fills: the role mixed into the background, light on light themes and dark on dark ones, so the label stays readable.
- `examples/palette.am` shows every role (Examples menu in the editor).
- A palette name as a class (`.error`) gives a node the soft fill and the colour as outline and icon colour (`.muted` greys the text too), and an arc the colour as its line. A class the diagram defines itself (`style .error { … }`) replaces this.
- An own theme sets or adds colours in a `palette` block; added names work the same way (`stroke: brand`, `.brand`). A tint is mixed for every colour that has no `-soft` of its own:

```
theme corp: dark {
  palette { primary: #2f81f7; brand: #00a884; brand-soft: #0b2e26 }
  storage { fill: brand-soft; stroke: brand }
}
```

The editor suggests the palette with a colour sample for every colour attribute, and the roles as classes.

#### Own themes

Give a theme its own name and the built-in theme it starts from, and put your changes in its block: the keys above for the whole diagram, and a block per element kind for single kinds:

```
theme corp: dark {
  background: #101820
  font-family: "Inter"
  line-scale: 1.2
  storage { fill: #3b2f00; stroke: #ffcc00 }
  transition { fill: #1e3a5f; stroke-width: 2 }
  edge { stroke: #ffcc00 }
}
```

- The kinds are `agent`, `storage`, `channel`, `state`, `entity`, `relation`, `transition`, `place`, `nop`, `lane` and `edge`; `palette { … }` sets named colours (see [Palette](#palette)). Their blocks take the attributes of `style` rules (`fill`, `stroke`, `stroke-width`, `color`, `font-size`, `font-family`, …).
- The whole-diagram keys apply first, then the kind blocks; `font-scale` and `line-scale` scale the result.
- The name may not be a built-in theme's (`theme dark: pastel` is an error), and a name without a parent must be a built-in theme.
- An own theme lives in its diagram: it cannot be shared between files yet.
- The editor's **Theme** menu and the CLI's `--theme` change the built-in theme an own theme starts from; its name and block stay.
- The editor's **Theme configurator** (Theme menu) builds an own theme with a live preview: pick the theme it starts from, generate the palette from one colour (its shades, or analogous, complementary or triadic hues) or from a pasted colour scale (any text with hex colours, e.g. CSS variables), and set the keys and every palette colour. It writes only what differs from the starting theme, keeps the theme's kind blocks, and replaces the source's `theme` line as one undoable edit.

### Classes

Define a class with a leading dot, and apply it with `.name` after a node's label and flags, or after an edge's label:

```
style .critical { stroke: #c0392b; fill: #fdecea }
style .muted    { color: #888 }

agent   api "API" human .critical .muted
storage db  "DB" .critical
api -> db "write" .critical
```

Class names may contain letters, digits, `_` and `-`. A class needs a space before the dot, so `a.bottom` stays a port and `a .bottom` is a class. Using a class that is never defined gives a warning.
