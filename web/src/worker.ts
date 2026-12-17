import { render, renderAscii, type Diagnostic } from "../../src/index.js";
import { describe, type SourceMap } from "./sourcemap.js";

export type { SourceMap, SourceAttr } from "./sourcemap.js";

/**
 * Renders off the main thread, so the editor stays responsive while a large diagram is laid
 * out and routed. One request at a time; the page only ever sends the newest source.
 */

export interface RenderRequest {
  id: number;
  text: string;
  /** Also produce the ASCII art (the ASCII tab is open). */
  ascii: boolean;
}

export interface RenderResult {
  id: number;
  text: string;
  svg: string | null;
  diagnostics: Diagnostic[];
  /** null: not requested, or the source has errors. */
  ascii: string | null;
  /** For the status bar; null when the source does not parse. */
  stats: { type: string; nodes: number; edges: number } | null;
  /** Time spent rendering, in milliseconds. */
  ms: number;
  /** Where nodes and edges are declared, to link the source and the picture; null when it does not parse. */
  map: SourceMap | null;
  /** The theme's named colours (`primary`, `error-soft`, …), for suggestions and swatches. */
  palette: Record<string, string>;
}

// The worker's global scope (typed here so the file also checks against the DOM lib).
const scope = self as unknown as {
  onmessage: (e: MessageEvent<RenderRequest>) => void;
  postMessage: (result: RenderResult) => void;
};

scope.onmessage = (e) => {
  const { id, text, ascii } = e.data;
  const t0 = performance.now();
  const { svg, diagnostics, theme } = render(text);
  const ms = performance.now() - t0;
  scope.postMessage({ id, text, svg, diagnostics, ascii: ascii ? renderAscii(text).text : null, ...describe(text), ms, palette: theme.palette ?? {} });
};
