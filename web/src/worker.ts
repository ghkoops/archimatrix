import { render, renderAscii, type Diagnostic } from "../../src/index.js";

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
}

// The worker's global scope (typed here so the file also checks against the DOM lib).
const scope = self as unknown as {
  onmessage: (e: MessageEvent<RenderRequest>) => void;
  postMessage: (result: RenderResult) => void;
};

scope.onmessage = (e) => {
  const { id, text, ascii } = e.data;
  const { svg, diagnostics } = render(text);
  scope.postMessage({ id, text, svg, diagnostics, ascii: ascii ? renderAscii(text).text : null });
};
