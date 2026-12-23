<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo-white.svg" />
    <img src="docs/logo.svg" alt="archimatrix" width="360" />
  </picture>
</h1>

<p align="center">
  Text to SVG, like mermaid, but the layout is yours: you draw the arrangement as a matrix of ids, and the renderer keeps it.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/archimatrix">
    <img src="https://img.shields.io/npm/v/archimatrix?label=" alt="npm version" />
  </a>
</p>

<h3 align="center">
  <a href="https://ghkoops.github.io/archimatrix/">Live Editor!</a>
</h3>

<p align="center">
  <a href="https://github.com/ghkoops/archimatrix/blob/main/docs/spec.md">📖 Documentation</a> |
  <a href="#installation">🚀 Getting Started</a> |
  <a href="#in-a-web-page-like-mermaid">🌐 CDN</a> |
  <a href="https://github.com/ghkoops/archimatrix/tree/main/examples">🧩 Examples</a>
</p>

---

Diagram types: the **FMC block diagram** (`fmc-block`: agents, storages, access edges and channels) the **FMC state diagram** (`fmc-state`: states, start states and transitions, see [examples/states.am](examples/states.am)) the **FMC ER diagram** (`fmc-er`: entity sets, relations, cardinalities, partitioning, see [examples/er.am](examples/er.am)) and **FMC Petri nets** (`fmc-petri`: places, transitions, compact sequences, subnets, swimlanes, see [examples/petri.am](examples/petri.am)).

```
diagram fmc-block "Web Shop"

layout {
  browser  .  server
  cache    .  db
}

agent   browser "Web Browser" human
agent   server  "Web Server"  stacked
storage db      "Orders DB"
storage cache   "Cache"

browser -R> server "HTTP"
server  ->  db
server  <-  cache
```

See [docs/spec.md](docs/spec.md) for the language (templates, tables, title blocks, …), [examples/](examples) for more, or try it directly in the **[Live Editor](https://ghkoops.github.io/archimatrix/)**.

## Installation

Requires Node ≥ 22 for the CLI and Node library.

```bash
# CLI (global)
npm install -g archimatrix

# Or run without installing
npx archimatrix render diagram.am -o diagram.svg

# Library (in a project)
npm install archimatrix
```

For browser usage without a build step, load the bundle directly from a CDN:

```html
<script src="https://cdn.jsdelivr.net/npm/archimatrix/dist/browser/archimatrix.min.js"></script>
<!-- or: https://unpkg.com/archimatrix -->
```

## CLI

```
archimatrix render diagram.am -o diagram.svg   # stdout if -o is omitted; "-" reads stdin
archimatrix render diagram.am -o diagram.png   # PNG (type from the extension, or -t png|svg)
archimatrix render diagram.am -o d.png --width 1600   # size: --width, --height (fit inside), --scale 2
archimatrix render diagram.am -o d.svg -o d.png -w    # several outputs (also with watch)
archimatrix render diagram.am -t txt                  # ASCII art (or -o d.txt); no title block
archimatrix render diagram.am -o d.png --theme dark   # another built-in theme than the diagram's `theme` line
archimatrix watch diagram.am -o out.svg        # re-render on change (same as render -w)
archimatrix watch diagram.am -o out.svg -f     # ...and reformat the .am file on every change
archimatrix check diagram.am other.am          # validate only, exit 1 on errors
archimatrix format diagram.am                  # pretty-print to stdout
archimatrix format -w *.am                     # rewrite in place
archimatrix format --check *.am                # exit 1 if not formatted (CI)
archimatrix help [COMMAND]
archimatrix --version                          # or -v, or `version`: archimatrix/<version> <platform> node-<version>
archimatrix version --short                    # only the version number, e.g. 0.2.1 (or -s)
```

Errors and warnings are reported as `file:line:col` with a code frame. `render` also warns (stderr, exit code unchanged) when the input is not formatted.

### Shell completion

```
archimatrix autocomplete        # prints setup instructions for your shell (zsh, bash, powershell)
archimatrix autocomplete zsh
```

## Live editor

Try it online at **[ghkoops.github.io/archimatrix](https://ghkoops.github.io/archimatrix/)** — a browser editor with live SVG preview, error list (click to jump), formatter, the examples, the spec (its examples open in the editor), and downloads as `.am`, SVG, PNG (with scale), PDF (vector, one page the size of the diagram) and ASCII. Everything renders in the browser.

### Editing on the canvas

The preview is an editor too. Every change is written into the source as one undoable step, so the text stays the single truth:

- **Select** a node or edge with a click; its context bar has Label, Move, Group (nodes), Style, Type (edges), duplicate and delete. **Delete** / **Backspace** removes the selection.
- **Add:** a selected node shows `+` handles on its sides. Click one for the nodes that fit (from a storage: an agent with `->`, `<-` or `<->`; from an agent: a storage, another agent with `-o-` or `-R>`, a shared channel), placed in the next free cell. Drag a `+` to an empty cell to put it there, or onto another node to add only the edge. **Add node** in the preview header places an unconnected node in the cell you click.
- **Move:** drag a node to another cell of its layout matrix (rows and columns are added past the edges). In a diagram or compound node without `layout`, the first drag adds a layout matrix with the nodes where they are drawn. Guides show when its sides or center line up with another node; dropping on one writes `align: <node> <side>`, dropping elsewhere removes the node's `align` attributes. Hold Shift to drop without guides. The Style panel's "Align with another node" does the same by picking the node.
- **Groups:** *Group* in a node's context bar turns it into a group by adding its first inner node (a new one, or an existing one you click), and lists the nodes inside a group to add more, take them out or delete them. You can also drag a node into a group, or well past the group's outline to take it out; its edges stay. A group that loses its last inner node is a plain node again. **Add node** works inside groups too.
- **Size:** a selected node has handles on its right edge (width), bottom edge (height) and bottom-right corner (both). Dragging writes `min-width` / `min-height` in 10 px steps, or another node's name when the edge reaches that node's size (Shift: no snapping). The box still fills its matrix row and column and grows for its label, so the whole row or column follows. Double-click a handle to go back to automatic. Places, channels, NOPs, relation squares and lanes have no size handles.
- **Edges:** Type switches the operator among those the two ends allow, or reverses the edge. Drag an end dot along the node's outline to set a port (`a.bottom_25`; 25 % steps, Shift for 5 %), or onto another node to re-attach it. Drag a grip on an inner segment onto a gap or a node's side to write `route-x` / `route-y`. Double-click an end dot or grip to go back to automatic.
- **Labels:** drag a selected node's label to one of nine positions (`label: top start`, …), an edge's label to a side of its line, a channel circle or relation square to `start`, `middle`, `end` or a bend (`channel-at` / `relation-at`).

Esc cancels a drag, placing or picking.

To run it locally or self-host:

```
npm run web            # build and serve on http://localhost:8181
npm run docker         # build the image and run it: http://localhost:8181
npm run docker:build   # docker build -t archimatrix-editor .
npm run docker:run     # docker run --rm -p 8181:8181 archimatrix-editor
```

The editor remembers your last diagram in the browser (localStorage); first visits start with an example. `PORT` and `HOST` change where the server listens.

### Docker image

Each release is published as a Docker image on the GitHub Container Registry, for `linux/amd64` and `linux/arm64`:

```sh
docker run --rm -p 8181:8181 ghcr.io/ghkoops/archimatrix
```

Then open http://localhost:8181. The image only serves the editor's static files (a small Node.js server, no dependencies, running as the unprivileged `node` user); diagrams are rendered and stored in the browser, never on the server.

| Tag | Image |
| --- | --- |
| `latest` | newest release |
| `0.2.1` | exact release (`v0.2.1`) |
| `0.2` | newest patch release of 0.2 |
| `sha-<commit>` | build of that commit |

Pin a version for deployments, e.g. `ghcr.io/ghkoops/archimatrix:0.2`.

Another host port: map it, e.g. `-p 9000:8181`. The server inside listens on `PORT` (default `8181`) and `HOST` (default `0.0.0.0`).

Run it in the background, restarting with the machine:

```sh
docker run -d --name archimatrix --restart unless-stopped -p 8181:8181 ghcr.io/ghkoops/archimatrix:0.2
```

Or with Docker Compose (`compose.yaml`):

```yaml
services:
  archimatrix:
    image: ghcr.io/ghkoops/archimatrix:0.2
    ports:
      - "8181:8181"
    restart: unless-stopped
```

Update to the newest image: `docker pull ghcr.io/ghkoops/archimatrix:0.2`, then recreate the container (`docker compose up -d`).

Copying to the clipboard (Export menu) needs a secure page: it works on `localhost`, but when the editor is reached over the network it must be served via HTTPS, e.g. behind a reverse proxy (Caddy, nginx, Traefik) that terminates TLS and forwards to port 8181. Over plain HTTP, use the downloads instead.

To build the image yourself from a checkout: `npm run docker:build` (tags it `archimatrix-editor`), then `npm run docker:run`.

## Library

Works in Node and the browser. The library code imports nothing at runtime (only the CLI uses oclif), so browser bundles stay small.

```ts
import {
  renderSvg,
  render,
  renderAscii,
  parse,
  format,
  formatDiagnostics,
} from "archimatrix";

const svg = renderSvg(source); // throws AmError (with .diagnostics) on errors

const { svg: out, diagnostics } = render(source); // never throws
if (!out) console.error(formatDiagnostics(source, diagnostics, "diagram.am"));

const { text } = format(source); // pretty-printed source, or null on syntax errors

const sized = renderSvg(source, { width: 1200 }); // also height, scale; the viewBox stays
const { text: ascii } = renderAscii(source); // ASCII art; null on errors
```

PNG (Node only, uses the native [resvg](https://github.com/RazrFalcon/resvg) renderer; kept out of the main entry so browser bundles stay small):

```ts
import { renderPng, svgToPng } from "archimatrix/png";

const png = renderPng(source, { scale: 2 }); // Buffer; throws AmError on errors
```

Options:

- `width`, `height`, `scale`: output size (only one of width/height: aspect ratio kept; both: fit inside).
- `theme`: override colors and fonts.
- `measureText(text, size, family)`: exact text widths (e.g. from a canvas). The default is a deterministic estimate.

## In a web page (like mermaid)

Include the self-contained browser bundle (about 130 KB, no dependencies) from a CDN (`https://cdn.jsdelivr.net/npm/archimatrix/dist/browser/archimatrix.min.js` or `https://unpkg.com/archimatrix`), or build it locally with `npm run build:browser` into `dist/browser/`:

- `archimatrix.min.js`: classic `<script>`, global `archimatrix`
- `archimatrix.esm.min.js`: ES module
- `example.html`: demo page (open it next to the bundle)

`npm run build` creates it too. Include the script, and every `.archimatrix` element and every Markdown code block `<pre><code class="language-archimatrix">` (or `language-am`) is replaced by its diagram when the page has loaded. Indentation from the HTML is removed. Errors appear in place of the diagram (and in the console); warnings go to the console.

Each diagram gets a small toolbar in its top right corner (shown on hover):

- **Pan:** drag the diagram (on touch screens once it is zoomed).
- **Zoom:** zoom in, zoom out and reset buttons; also Ctrl / ⌘ + mouse wheel, trackpad pinch, and double-click to reset.
- **Open in the live editor:** opens the diagram's source in the [live editor](https://ghkoops.github.io/archimatrix/), in a new tab. A diagram with errors keeps this button, so it can be fixed there.

All are on by default; turn them off or point the link to your own editor with `initialize` (below).

```html
<script src="https://cdn.jsdelivr.net/npm/archimatrix/dist/browser/archimatrix.min.js"></script>

<pre class="archimatrix">
  diagram fmc-state
  layout {
    idle  running
  }
  state idle    "Idle" { start: true }
  state running "Running"
  idle -> running "start"
</pre>
```

API (global `archimatrix`, or the module's exports):

```js
archimatrix.initialize({
  startOnLoad: true, // render on page load
  selector:
    ".archimatrix, pre > code.language-archimatrix, pre > code.language-am",
  responsive: true, // SVGs at most as wide as their container
  showErrors: true, // error text in place of a broken diagram
  renderOptions: {}, // themeName, background, width, height, scale, measureText
  colorScheme: "light", // "dark", or "auto": follow the page (and redraw when it switches)
  darkTheme: "dark", // built-in theme used in dark mode
  pan: true, // drag to move the diagram
  zoom: true, // zoom buttons, Ctrl/⌘ + wheel, pinch
  editorLink: true, // "Open in the live editor" button
  editorUrl: "https://ghkoops.github.io/archimatrix/", // e.g. your own hosted editor
});
archimatrix.run(); // render (new) matching elements now
archimatrix.run({
  querySelector: ".diagram",
  onError: (el, diagnostics) => {},
});
archimatrix.renderTo(element, source); // (re)render into an element; returns errors
archimatrix.render(source); // { svg, diagnostics }, no DOM
archimatrix.renderSvg(source); // SVG string or throws
archimatrix.renderAscii(source);
archimatrix.format(source);
await archimatrix.editorLink(source); // the editor URL with the source in its hash
archimatrix.version;
```

**Dark pages:** `colorScheme: "auto"` draws the diagrams with `darkTheme` while the page is dark, and redraws them when it switches. The page counts as dark with a `dark` class or a `data-theme` / `data-color-scheme` / `data-mode` attribute containing `dark` on `<html>` or `<body>` (`light` there means light), otherwise when the system is set to dark (`prefers-color-scheme`); `archimatrix.pageIsDark()` tells. Add `renderOptions: { background: "transparent" }` to show the page's own background behind the diagram:

```js
archimatrix.initialize({ colorScheme: "auto", renderOptions: { background: "transparent" } });
```

Use a built-in theme for dark mode rather than recolouring a light one: a theme also sets the Petri subnet fill, the palette and its tints, and the title block.

The editor link carries the source in the URL's hash (`#source=`: deflate-compressed, base64url; `#text=`: plain base64url in browsers without `CompressionStream`), so it never reaches a server. The editor replaces its text with it as one undoable step (Ctrl / ⌘ + Z brings the previous text back).

Rendered elements get `data-processed="true"` (skipped by later `run()` calls) and keep their source in `data-source`. A `<pre>` is replaced by a `<div>` with the same attributes. With a bundler, `import { run, renderTo } from "archimatrix/browser"` (it also renders on load unless `initialize({ startOnLoad: false })` is called first).

## Development

```sh
npm install
npm test                # generates the parser, runs vitest
npm run build           # dist/ (ESM + CJS + d.ts, CLI)
npm link                # put `archimatrix` on your PATH (needed for autocomplete)
npm run web             # runs the live editor (localhost:8181)
npm run web:dev         # runs the live editor (localhost:8181) with hot reload
npm run docker          # runs the live editor in docker (localhost:8181)
npm run docker:build    # build the image
npm run docker:run      # run the image
```

The grammar lives in `src/syntax/am.peggy`. `npm run gen` generates the parser from it into `src/syntax/generated/`, which is git-ignored.

Bump version and release
```sh
npm version <newversion> | major | minor | patch
git push --follow-tags
```
The pushed tag publishes the npm package and the GitHub release (`.github/workflows/publish-npm.yml`) and the Docker image `ghcr.io/ghkoops/archimatrix` (`.github/workflows/docker.yml`).