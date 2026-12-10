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
 * Global `archimatrix`: initialize(), run(), render(), renderSvg(), renderAscii(), format().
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
  /** Passed to the renderer: theme, width, height, scale, measureText. */
  renderOptions: RenderOptions;
}

const DEFAULT_SELECTOR = ".archimatrix, pre > code.language-archimatrix, pre > code.language-am";

const config: BrowserConfig = {
  startOnLoad: true,
  selector: DEFAULT_SELECTOR,
  responsive: true,
  showErrors: true,
  renderOptions: {},
};

/** Change the configuration. Call it before the page has loaded to turn off `startOnLoad`. */
export function initialize(options: Partial<BrowserConfig> = {}): void {
  Object.assign(config, options);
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
  const result: RunResult = { rendered: 0, failed: [] };
  const nodes = options.nodes ?? document.querySelectorAll(options.querySelector ?? config.selector);
  for (const el of Array.from(nodes)) {
    // `<pre><code class="language-am">`: the <pre> is the element that gets replaced.
    const target = el.tagName === "CODE" && el.parentElement?.tagName === "PRE" ? el.parentElement : el;
    if (target.getAttribute("data-processed") === "true") continue;
    const source = dedent(target.getAttribute("data-source") ?? el.textContent ?? "");
    const { svg, diagnostics } = render(source, config.renderOptions);
    const warnings = diagnostics.filter((d) => d.severity === "warning");
    if (warnings.length) console.warn(`archimatrix:\n${formatDiagnostics(source, warnings, "diagram.am")}`);

    // A <div> keeps its attributes (id, classes); a <pre> becomes a <div> so its styles don't apply.
    const host = target.tagName === "PRE" ? replaceWithDiv(target) : target;
    host.setAttribute("data-processed", "true");
    host.setAttribute("data-source", source);
    if (svg) {
      host.innerHTML = svg;
      host.classList.remove("archimatrix-error");
      if (config.responsive) {
        const el = host.querySelector("svg");
        if (el) {
          el.style.maxWidth = "100%";
          el.style.height = "auto";
        }
      }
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
