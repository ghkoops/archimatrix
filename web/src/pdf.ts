/**
 * PDF export of the live editor (web/dist/pdf.js): the diagram's SVG drawn as vector graphics
 * with jsPDF and svg2pdf.js. A bundle of its own, loaded on the first PDF export, so the editor
 * itself stays small. Sets `window.archimatrixPdf`.
 *
 * Text uses the PDF's built-in fonts: sans-serif stacks become Helvetica, serif stacks Times and
 * monospace stacks Courier. They cover Latin text (Windows-1252); other characters may be lost.
 */
import { jsPDF } from "jspdf";
import { svg2pdf } from "svg2pdf.js";
import { pdfText } from "./pdftext.js";

/** CSS px to PDF points. */
const PT = 0.75;

const SERIF = /\b(serif|georgia|times|garamond|cambria|palatino)\b/i;
const MONO = /\b(mono|monospace|courier|consolas|menlo)\b/i;

/** The built-in PDF font for a CSS font stack. */
function pdfFont(stack: string): string {
  if (MONO.test(stack)) return "courier";
  if (SERIF.test(stack) && !/sans-serif/i.test(stack)) return "times";
  return "helvetica";
}

/** The diagram as a one-page PDF, the page exactly the diagram's size. */
export async function svgToPdf(svgText: string, title: string): Promise<Blob> {
  const svg = new DOMParser().parseFromString(svgText, "image/svg+xml").documentElement as unknown as SVGSVGElement;
  const box = svg.getAttribute("viewBox")?.split(/[\s,]+/).map(Number);
  const width = Number.parseFloat(svg.getAttribute("width") ?? "") || box?.[2] || 800;
  const height = Number.parseFloat(svg.getAttribute("height") ?? "") || box?.[3] || 600;
  // Font stacks the PDF cannot embed: name the matching built-in font instead.
  for (const el of [svg, ...svg.querySelectorAll<SVGElement>("[font-family]")]) {
    const stack = el.getAttribute("font-family");
    if (stack) el.setAttribute("font-family", pdfFont(stack));
  }
  // Sizes in % (the background rect): svg2pdf resolves them against the wrong box.
  for (const el of svg.querySelectorAll<SVGElement>("[width$='%'], [height$='%']")) {
    if (el.tagName === "svg") continue;
    for (const [attr, full] of [["width", width], ["height", height]] as const) {
      const v = el.getAttribute(attr);
      if (v?.endsWith("%")) el.setAttribute(attr, String((Number.parseFloat(v) / 100) * full));
    }
  }
  const walker = document.createTreeWalker(svg, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) n.nodeValue = pdfText(n.nodeValue ?? "");
  // svg2pdf reads computed styles: the SVG has to be in the document while it is drawn.
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;left:-100000px;top:0;visibility:hidden";
  host.append(svg);
  document.body.append(host);
  try {
    const w = width * PT;
    const h = height * PT;
    const pdf = new jsPDF({ orientation: w > h ? "landscape" : "portrait", unit: "pt", format: [w, h], compress: true });
    await svg2pdf(svg, pdf, { x: 0, y: 0, width: w, height: h });
    pdf.setProperties({ title, creator: "archimatrix" });
    return pdf.output("blob");
  } finally {
    host.remove();
  }
}

if (typeof window !== "undefined") (window as unknown as { archimatrixPdf: { svgToPdf: typeof svgToPdf } }).archimatrixPdf = { svgToPdf };
