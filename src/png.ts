import { Resvg } from "@resvg/resvg-js";
import { render, type RenderOptions } from "./index.js";
import { AmError } from "./diagnostics.js";

/**
 * PNG output (Node only: uses the native resvg renderer). Imported separately from the
 * main entry (`archimatrix/png`) so browser bundles don't pull it in.
 */

/** Rasterize an SVG at its own width/height (set them with the size options of `render`). */
export function svgToPng(svg: string): Buffer {
  const resvg = new Resvg(svg, {
    font: { loadSystemFonts: true, defaultFontFamily: "Helvetica" },
    background: "rgba(0,0,0,0)",
  });
  return resvg.render().asPng();
}

/**
 * Like `renderSvg`, but PNG bytes; throws AmError (with .diagnostics) on errors. For
 * diagnostics without throwing, use `render` and pass its SVG to `svgToPng`.
 */
export function renderPng(source: string, options: RenderOptions = {}): Buffer {
  const { svg, diagnostics } = render(source, options);
  if (svg === null) throw new AmError(diagnostics);
  return svgToPng(svg);
}
