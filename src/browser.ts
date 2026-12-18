/**
 * archimatrix for web pages, like mermaid: include the script and every
 * `<pre class="archimatrix">` (or `<div class="archimatrix">`, or a Markdown code block
 * `<pre><code class="language-archimatrix">`) is replaced by its rendered SVG.
 *
 *   <script src="archimatrix.min.js"></script>
 *   <pre class="archimatrix">
 *     diagram fmc-block "Web Shop"
 *     agent browser "Browser" human
 *     …
 *   </pre>
 *
 * Each diagram gets controls (all on by default): drag to pan, zoom in / out / reset (also
 * Ctrl or ⌘ + wheel, and pinch), and a link that opens its source in the live editor.
 *
 * Dark pages: `initialize({ colorScheme: "auto" })` draws diagrams with the `dark` theme while
 * the page is dark (and redraws them when it changes); `renderOptions: { background: "transparent" }`
 * shows the page behind them.
 *
 * Global `archimatrix`: initialize(), run(), render(), renderSvg(), renderAscii(), format(),
 * editorLink(), pageIsDark().
 * The ES module build exports the same names.
 */
import { format, formatDiagnostics, render, renderAscii, renderSvg, type Diagnostic, type RenderOptions } from "./index.js";

export interface BrowserConfig {
  /** Render matching elements once the page has loaded (default true). */
  startOnLoad: boolean;
  /** Elements to render (default: `.archimatrix` and `language-archimatrix` / `language-am` code blocks). */
  selector: string;
  /** Scale SVGs down to the width of their container (default true). */
  responsive: boolean;
  /** Show errors in place of the diagram (default true); otherwise only in the console. */
  showErrors: boolean;
  /** Passed to the renderer: themeName, background, width, height, scale, measureText. */
  renderOptions: RenderOptions;
  /**
   * Light or dark diagrams (default `light`): `light` draws the theme the source names; `dark`
   * draws `darkTheme` instead; `auto` follows the page (see `pageIsDark`) and redraws the
   * diagrams when the page switches. An explicit `renderOptions.theme` object is always used.
   */
  colorScheme: "light" | "dark" | "auto";
  /** The built-in theme for dark mode (default `dark`). */
  darkTheme: string;
  /** Drag the diagram to move it (default true). */
  pan: boolean;
  /** Zoom buttons (in, out, reset), Ctrl or ⌘ + wheel, and pinch (default true). */
  zoom: boolean;
  /** A button that opens the diagram's source in the live editor (default true). */
  editorLink: boolean;
  /** The live editor the link opens; the source goes in the URL's hash (default: the hosted editor). */
  editorUrl: string;
}

/** The hosted live editor. */
export const EDITOR_URL = "https://ghkoops.github.io/archimatrix/";

const DEFAULT_SELECTOR = ".archimatrix, pre > code.language-archimatrix, pre > code.language-am";

const config: BrowserConfig = {
  startOnLoad: true,
  selector: DEFAULT_SELECTOR,
  responsive: true,
  showErrors: true,
  renderOptions: {},
  colorScheme: "light",
  darkTheme: "dark",
  pan: true,
  zoom: true,
  editorLink: true,
  editorUrl: EDITOR_URL,
};

/** Change the configuration. Call it before the page has loaded to turn off `startOnLoad`. */
export function initialize(options: Partial<BrowserConfig> = {}): void {
  Object.assign(config, options);
}

/**
 * Whether the page is dark: a `dark` / `light` class or a `data-theme` (`data-color-scheme`,
 * `data-mode`) attribute on `<html>` or `<body>`, else the system setting (prefers-color-scheme).
 */
export function pageIsDark(): boolean {
  if (typeof document === "undefined") return false;
  for (const el of [document.documentElement, document.body]) {
    if (!el) continue;
    if (el.classList.contains("dark")) return true;
    if (el.classList.contains("light")) return false;
    const mode = (el.getAttribute("data-theme") ?? el.getAttribute("data-color-scheme") ?? el.getAttribute("data-mode") ?? el.style.colorScheme ?? "").toLowerCase();
    if (mode.includes("dark")) return true;
    if (mode.includes("light")) return false;
  }
  return typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches;
}

const darkNow = () => config.colorScheme === "dark" || (config.colorScheme === "auto" && pageIsDark());

/** The renderer's options for the current colour scheme. */
function currentRenderOptions(dark: boolean): RenderOptions {
  return dark && !config.renderOptions.theme ? { ...config.renderOptions, themeName: config.darkTheme } : config.renderOptions;
}

let watching = false;
/** With `colorScheme: "auto"`: redraw the rendered diagrams when the page turns dark or light. */
function watchColorScheme() {
  if (watching || typeof MutationObserver === "undefined") return;
  watching = true;
  let last = pageIsDark();
  const check = () => {
    if (config.colorScheme !== "auto") return;
    const now = pageIsDark();
    if (now === last) return;
    last = now;
    const nodes = Array.from(document.querySelectorAll('[data-processed="true"][data-source]'));
    for (const el of nodes) el.removeAttribute("data-processed");
    run({ nodes });
  };
  if (typeof matchMedia === "function") matchMedia("(prefers-color-scheme: dark)").addEventListener("change", check);
  const observer = new MutationObserver(check);
  for (const el of [document.documentElement, document.body]) {
    if (el) observer.observe(el, { attributes: true, attributeFilter: ["class", "data-theme", "data-color-scheme", "data-mode", "style"] });
  }
}

export interface RunOptions {
  /** CSS selector of the elements to render (default: the configured selector). */
  querySelector?: string;
  /** Elements to render instead of a selector. */
  nodes?: ArrayLike<Element>;
  /** Called for every element that failed to render. */
  onError?: (element: Element, diagnostics: Diagnostic[]) => void;
}

/** What `run` did: how many elements were rendered, and which failed. */
export interface RunResult {
  rendered: number;
  failed: { element: Element; diagnostics: Diagnostic[] }[];
}

/**
 * Render matching elements in place. Already rendered elements (`data-processed`) are skipped.
 * A code block inside a `<pre>` replaces the whole `<pre>`.
 */
export function run(options: RunOptions = {}): RunResult {
  if (config.colorScheme === "auto") watchColorScheme();
  const result: RunResult = { rendered: 0, failed: [] };
  const nodes = options.nodes ?? document.querySelectorAll(options.querySelector ?? config.selector);
  for (const el of Array.from(nodes)) {
    // `<pre><code class="language-am">`: the <pre> is the element that gets replaced.
    const target = el.tagName === "CODE" && el.parentElement?.tagName === "PRE" ? el.parentElement : el;
    if (target.getAttribute("data-processed") === "true") continue;
    const source = dedent(target.getAttribute("data-source") ?? el.textContent ?? "");
    const dark = darkNow();
    const { svg, diagnostics } = render(source, currentRenderOptions(dark));
    const warnings = diagnostics.filter((d) => d.severity === "warning");
    if (warnings.length) console.warn(`archimatrix:\n${formatDiagnostics(source, warnings, "diagram.am")}`);

    // A <div> keeps its attributes (id, classes); a <pre> becomes a <div> so its styles don't apply.
    const host = target.tagName === "PRE" ? replaceWithDiv(target) : target;
    host.setAttribute("data-processed", "true");
    host.classList.toggle("archimatrix-dark", dark);
    host.setAttribute("data-source", source);
    if (svg) {
      host.innerHTML = svg;
      host.classList.remove("archimatrix-error");
      const el = host.querySelector("svg");
      if (config.responsive && el) {
        el.style.maxWidth = "100%";
        el.style.height = "auto";
      }
      if (el) addControls(el, source);
      result.rendered++;
    } else {
      const errors = diagnostics.filter((d) => d.severity === "error");
      const text = formatDiagnostics(source, errors, "diagram.am");
      console.error(`archimatrix:\n${text}`);
      if (config.showErrors) {
        host.classList.add("archimatrix-error");
        const pre = document.createElement("pre");
        pre.style.cssText = "color:#cf222e;white-space:pre-wrap;font:12px/1.4 Menlo,Consolas,monospace;margin:0";
        pre.textContent = text;
        host.replaceChildren(pre);
        // A broken diagram can still be fixed in the editor.
        if (config.editorLink) {
          const bar = toolbar(host);
          bar.style.opacity = "1";
          bar.append(editorButton(source));
        }
      }
      result.failed.push({ element: host, diagnostics: errors });
      options.onError?.(host, errors);
    }
  }
  return result;
}

/** Render a source into `element` (replacing its content, also when rendered before). Returns the errors. */
export function renderTo(element: Element, source: string): Diagnostic[] {
  element.removeAttribute("data-processed");
  element.setAttribute("data-source", source);
  return run({ nodes: [element] }).failed[0]?.diagnostics ?? [];
}

/**
 * The live editor's URL with `source` in its hash: `#source=` deflate-compressed base64url
 * (`#text=` plain base64url where the browser has no CompressionStream).
 */
export async function editorLink(source: string, editorUrl: string = config.editorUrl): Promise<string> {
  const base = editorUrl.replace(/#.*$/, "");
  const bytes = new TextEncoder().encode(source);
  if (typeof CompressionStream === "function") {
    try {
      const packed = await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer();
      return `${base}#source=${base64url(new Uint8Array(packed))}`;
    } catch {
      // No deflate-raw support: plain text below.
    }
  }
  return `${base}#text=${base64url(bytes)}`;
}

function base64url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const ICONS = {
  in: '<path d="M8 3v10M3 8h10"/>',
  out: '<path d="M3 8h10"/>',
  reset: '<path d="M3 6V3h3M10 3h3v3M13 10v3h-3M6 13H3v-3"/>',
  editor: '<path d="M9 3h4v4M13 3 7 9M11 9.5V13H3V5h3.5"/>',
};

const CSS = `
.archimatrix-host{position:relative}
.archimatrix-frame{position:relative;width:fit-content;max-width:100%}
.archimatrix-viewport{overflow:hidden;cursor:grab;outline:none}
.archimatrix-viewport.archimatrix-panning{cursor:grabbing}
.archimatrix-viewport.archimatrix-nopan{cursor:auto}
.archimatrix-viewport>svg{display:block;transform-origin:0 0}
.archimatrix-toolbar{position:absolute;top:6px;right:6px;display:flex;gap:2px;padding:2px;border-radius:6px;background:rgba(255,255,255,.92);box-shadow:0 1px 3px rgba(0,0,0,.25);opacity:0;transition:opacity .15s}
.archimatrix-host:hover>.archimatrix-toolbar,.archimatrix-frame:hover>.archimatrix-toolbar,.archimatrix-toolbar:focus-within{opacity:1}
@media (hover:none){.archimatrix-toolbar{opacity:1}}
.archimatrix-dark .archimatrix-toolbar{background:rgba(22,27,34,.92);box-shadow:0 1px 3px rgba(0,0,0,.6)}
.archimatrix-dark .archimatrix-toolbar button,.archimatrix-dark .archimatrix-toolbar a{color:#e6edf3}
.archimatrix-dark .archimatrix-toolbar button:hover,.archimatrix-dark .archimatrix-toolbar a:hover{background:rgba(255,255,255,.12)}
.archimatrix-toolbar button,.archimatrix-toolbar a{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;padding:0;border:0;border-radius:4px;background:none;color:#1f2328;cursor:pointer}
.archimatrix-toolbar button:hover,.archimatrix-toolbar a:hover{background:rgba(0,0,0,.08)}
.archimatrix-toolbar button:focus-visible,.archimatrix-toolbar a:focus-visible{outline:2px solid #0969da;outline-offset:-2px}
.archimatrix-toolbar svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
`;

function injectStyle() {
  if (document.getElementById("archimatrix-style")) return;
  const style = document.createElement("style");
  style.id = "archimatrix-style";
  style.textContent = CSS;
  document.head.append(style);
}

/** A toolbar in the top right corner of `host` (positioned). */
function toolbar(host: Element): HTMLElement {
  injectStyle();
  if (!host.classList.contains("archimatrix-frame")) host.classList.add("archimatrix-host");
  const bar = document.createElement("div");
  bar.className = "archimatrix-toolbar";
  host.append(bar);
  return bar;
}

function button(icon: keyof typeof ICONS, label: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.title = label;
  b.setAttribute("aria-label", label);
  b.innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true">${ICONS[icon]}</svg>`;
  b.addEventListener("click", onClick);
  return b;
}

function editorButton(source: string): HTMLAnchorElement {
  const a = document.createElement("a");
  a.href = config.editorUrl;
  a.target = "_blank";
  a.rel = "noopener";
  a.title = "Open in the live editor";
  a.setAttribute("aria-label", "Open in the live editor");
  a.innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true">${ICONS.editor}</svg>`;
  // The link is ready a moment later (compression is asynchronous); until then it opens the editor.
  void editorLink(source).then((url) => (a.href = url), () => {});
  return a;
}

const MIN_ZOOM = 0.2;
const MAX_ZOOM = 8;

/** Pan, zoom and the editor link around a rendered diagram. */
function addControls(svg: SVGSVGElement, source: string) {
  if (!config.pan && !config.zoom && !config.editorLink) return;
  injectStyle();
  // The frame is as wide as the diagram, so the toolbar sits at the diagram's corner.
  const frame = document.createElement("div");
  frame.className = "archimatrix-frame";
  const view = document.createElement("div");
  view.className = "archimatrix-viewport";
  svg.replaceWith(frame);
  frame.append(view);
  view.append(svg);
  let scale = 1;
  let x = 0;
  let y = 0;
  const apply = () => {
    svg.style.transform = scale === 1 && !x && !y ? "" : `translate(${x}px, ${y}px) scale(${scale})`;
    // Touch: the page scrolls until the diagram is zoomed or moved, then gestures move the diagram.
    view.style.touchAction = config.pan && svg.style.transform ? "none" : "";
  };
  /** Zoom by `factor` keeping the point (px, py) of the viewport in place. */
  const zoomAt = (factor: number, px: number, py: number) => {
    const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale * factor));
    x = px - ((px - x) * next) / scale;
    y = py - ((py - y) * next) / scale;
    scale = next;
    apply();
  };
  const zoomCenter = (factor: number) => zoomAt(factor, view.clientWidth / 2, view.clientHeight / 2);
  const reset = () => {
    scale = 1;
    x = y = 0;
    apply();
  };

  if (config.zoom) {
    view.addEventListener(
      "wheel",
      (e) => {
        // Plain wheel scrolls the page; Ctrl / ⌘ + wheel (and trackpad pinch) zooms.
        if (!e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        const r = view.getBoundingClientRect();
        zoomAt(Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.002)), e.clientX - r.left, e.clientY - r.top);
      },
      { passive: false },
    );
  }

  if (config.pan || config.zoom) {
    // Pointers on the diagram: one drags it, two pinch-zoom it.
    const pointers = new Map<number, { x: number; y: number }>();
    let pinch = 0;
    view.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      view.setPointerCapture(e.pointerId);
      if (pointers.size === 2) pinch = distance();
      if (config.pan) view.classList.add("archimatrix-panning");
    });
    const distance = () => {
      const [a, b] = [...pointers.values()];
      return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
    };
    view.addEventListener("pointermove", (e) => {
      const last = pointers.get(e.pointerId);
      if (!last) return;
      const dx = e.clientX - last.x;
      const dy = e.clientY - last.y;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 2 && config.zoom) {
        const d = distance();
        const [a, b] = [...pointers.values()];
        const r = view.getBoundingClientRect();
        if (pinch && d) zoomAt(d / pinch, (a!.x + b!.x) / 2 - r.left, (a!.y + b!.y) / 2 - r.top);
        pinch = d;
      } else if (pointers.size === 1 && config.pan && (dx || dy)) {
        // Touch at the start size scrolls the page (touch-action), so only mouse and pen move it then.
        if (e.pointerType === "touch" && !svg.style.transform) return;
        x += dx;
        y += dy;
        apply();
      }
    });
    const up = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      pinch = 0;
      if (!pointers.size) view.classList.remove("archimatrix-panning");
    };
    view.addEventListener("pointerup", up);
    view.addEventListener("pointercancel", up);
    if (config.zoom) view.addEventListener("dblclick", reset);
  }
  if (!config.pan) view.classList.add("archimatrix-nopan");

  const bar = toolbar(frame);
  if (config.zoom) {
    bar.append(button("in", "Zoom in", () => zoomCenter(1.25)), button("out", "Zoom out", () => zoomCenter(0.8)), button("reset", "Reset zoom", reset));
  } else if (config.pan) {
    bar.append(button("reset", "Reset position", reset));
  }
  if (config.editorLink) bar.append(editorButton(source));
}

function replaceWithDiv(pre: Element): Element {
  const div = document.createElement("div");
  for (const a of Array.from(pre.attributes)) div.setAttribute(a.name, a.value);
  pre.replaceWith(div);
  return div;
}

/** Remove the indentation HTML adds (common leading whitespace) and blank edge lines. */
export function dedent(text: string): string {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  while (lines.length && !lines[0]!.trim()) lines.shift();
  while (lines.length && !lines[lines.length - 1]!.trim()) lines.pop();
  const indent = Math.min(...lines.filter((l) => l.trim()).map((l) => /^[ \t]*/.exec(l)![0].length));
  return lines.map((l) => l.slice(Number.isFinite(indent) ? indent : 0)).join("\n") + "\n";
}

declare const __VERSION__: string;
export const version: string = typeof __VERSION__ === "string" ? __VERSION__ : "dev";
export { render, renderSvg, renderAscii, format, formatDiagnostics };

// Start once the document is ready; a later initialize({ startOnLoad: false }) in an inline
// script still runs first, because the DOM isn't ready while the page is being parsed.
if (typeof document !== "undefined") {
  const start = () => {
    if (config.startOnLoad) run();
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else setTimeout(start, 0);
}
