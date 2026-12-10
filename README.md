# archimatrix

Text to SVG, like mermaid, but the layout is yours: you draw the arrangement as a matrix of ids, and the renderer keeps it.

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

See [docs/spec.md](docs/spec.md) for the language (templates, tables, title blocks, …) and [examples/](examples) for more.

## CLI

Requires Node ≥ 22.

```
archimatrix render diagram.am -o diagram.svg   # stdout if -o is omitted; "-" reads stdin
archimatrix render diagram.am -o diagram.png   # PNG (type from the extension, or -t png|svg)
archimatrix render diagram.am -o d.png --width 1600   # size: --width, --height (fit inside), --scale 2
archimatrix render diagram.am -o d.svg -o d.png -w    # several outputs (also with watch)
archimatrix render diagram.am -t txt                  # ASCII art (or -o d.txt); no title block
archimatrix watch diagram.am -o out.svg        # re-render on change (same as render -w)
archimatrix watch diagram.am -o out.svg -f     # ...and reformat the .am file on every change
archimatrix check diagram.am other.am          # validate only, exit 1 on errors
archimatrix format diagram.am                  # pretty-print to stdout
archimatrix format -w *.am                     # rewrite in place
archimatrix format --check *.am                # exit 1 if not formatted (CI)
archimatrix help [COMMAND]
```

Errors and warnings are reported as `file:line:col` with a code frame. `render` also warns (stderr, exit code unchanged) when the input is not formatted.

### Shell completion

```
archimatrix autocomplete        # prints setup instructions for your shell (zsh, bash, powershell)
archimatrix autocomplete zsh
```

## Live editor

A browser editor with live SVG preview, error list (click to jump), formatter, the examples, the spec (its examples open in the editor), and downloads as `.am`, SVG, PNG (with scale) and ASCII. Everything renders in the browser.

```
npm run web            # build and serve on http://localhost:8080
npm run docker         # build the image and run it: http://localhost:8080
npm run docker:build   # docker build -t archimatrix-editor .
npm run docker:run     # docker run --rm -p 8080:8080 archimatrix-editor
```

The editor remembers your last diagram in the browser (localStorage); first visits start with an example. `PORT` and `HOST` change where the server listens.

## Library

Works in Node and the browser. The library code imports nothing at runtime (only the CLI uses oclif), so browser bundles stay small.

```ts
import { renderSvg, render, renderAscii, parse, format, formatDiagnostics } from "archimatrix";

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

`npm run build:browser` creates a self-contained bundle (about 100 KB, no dependencies) in `dist/browser/`:

- `archimatrix.min.js`: classic `<script>`, global `archimatrix`
- `archimatrix.esm.min.js`: ES module
- `example.html`: demo page (open it next to the bundle)

`npm run build` creates it too. Include the script, and every `.archimatrix` element and every Markdown code block `<pre><code class="language-archimatrix">` (or `language-am`) is replaced by its diagram when the page has loaded. Indentation from the HTML is removed. Errors appear in place of the diagram (and in the console); warnings go to the console.

```html
<script src="archimatrix.min.js"></script>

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
  startOnLoad: true,      // render on page load
  selector: ".archimatrix, pre > code.language-archimatrix, pre > code.language-am",
  responsive: true,       // SVGs at most as wide as their container
  showErrors: true,       // error text in place of a broken diagram
  renderOptions: {},      // theme, width, height, scale, measureText
});
archimatrix.run();                                   // render (new) matching elements now
archimatrix.run({ querySelector: ".diagram", onError: (el, diagnostics) => {} });
archimatrix.renderTo(element, source);               // (re)render into an element; returns errors
archimatrix.render(source);                          // { svg, diagnostics }, no DOM
archimatrix.renderSvg(source);                       // SVG string or throws
archimatrix.renderAscii(source);  archimatrix.format(source);  archimatrix.version;
```

Rendered elements get `data-processed="true"` (skipped by later `run()` calls) and keep their source in `data-source`. A `<pre>` is replaced by a `<div>` with the same attributes. With a bundler, `import { run, renderTo } from "archimatrix/browser"` (it also renders on load unless `initialize({ startOnLoad: false })` is called first).

## Development

```
npm install
npm test          # generates the parser, runs vitest
npm run build     # dist/ (ESM + CJS + d.ts, CLI)
npm link          # put `archimatrix` on your PATH (needed for autocomplete)
```

The grammar lives in `src/syntax/am.peggy`. `npm run gen` generates the parser from it into `src/syntax/generated/`, which is git-ignored.
