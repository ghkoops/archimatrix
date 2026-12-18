/** Text for the PDF export's built-in fonts (kept apart from pdf.ts, which needs a browser). */

/** Characters of Windows-1252 beyond Latin-1: the built-in PDF fonts have them too. */
const CP1252 = "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ";
const SUBSTITUTES: Record<string, string> = { "→": "->", "←": "<-", "↔": "<->", "⇒": "=>", "≤": "<=", "≥": ">=", "≠": "!=", "✓": "v", "✔": "v", "✗": "x", "✘": "x", "−": "-" };

/**
 * Text the built-in fonts can draw: a character outside Windows-1252 would switch jsPDF to an
 * encoding these fonts don't have and garble the whole string. Common symbols get ASCII stand-ins,
 * others become "?".
 */
export function pdfText(text: string): string {
  return [...text].map((c) => (c.charCodeAt(0) < 256 || CP1252.includes(c) ? c : (SUBSTITUTES[c] ?? "?"))).join("");
}
