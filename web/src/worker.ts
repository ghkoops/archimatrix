import { buildModel, parse, render, renderAscii, type Diagnostic } from "../../src/index.js";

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
}

/** Source ranges (text offsets) of the elements: nodes by id (SVG data-id), edges by index (data-edge). */
export interface SourceMap {
  nodes: { id: string; start: number; end: number; idStart: number; idEnd: number }[];
  edges: { start: number; end: number }[];
  /** Node ids in layout matrices (a template's cells once per instance, with the template's offsets). */
  cells: { id: string; start: number; end: number }[];
}

// The worker's global scope (typed here so the file also checks against the DOM lib).
const scope = self as unknown as {
  onmessage: (e: MessageEvent<RenderRequest>) => void;
  postMessage: (result: RenderResult) => void;
};

scope.onmessage = (e) => {
  const { id, text, ascii } = e.data;
  const t0 = performance.now();
  const { svg, diagnostics } = render(text);
  const ms = performance.now() - t0;
  scope.postMessage({ id, text, svg, diagnostics, ascii: ascii ? renderAscii(text).text : null, ...describe(text), ms });
};

/** Counts for the status bar and the source map, from the model. */
function describe(text: string): Pick<RenderResult, "stats" | "map"> {
  try {
    const { ast } = parse(text);
    if (!ast) return { stats: null, map: null };
    const { model } = buildModel(ast);
    return {
      stats: { type: model.type, nodes: model.nodes.size, edges: model.edges.length },
      map: {
        nodes: [...model.nodes.values()].map((n) => ({
          id: n.id,
          start: n.loc.start.offset,
          end: n.loc.end.offset,
          idStart: n.idLoc.start.offset,
          idEnd: n.idLoc.end.offset,
        })),
        edges: model.edges.map((e) => ({ start: e.loc.start.offset, end: e.loc.end.offset })),
        cells: [model, ...model.nodes.values()].flatMap((scope) =>
          (scope.layout?.rows ?? []).flatMap((row) =>
            row.cells.flatMap((c) => (c.id === null ? [] : [{ id: c.id, start: c.loc.start.offset, end: c.loc.end.offset }])),
          ),
        ),
      },
    };
  } catch {
    return { stats: null, map: null };
  }
}
