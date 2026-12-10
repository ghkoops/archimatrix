/** Returns the rendered width of `text` in px. */
export type MeasureText = (text: string, fontSize: number, fontFamily: string) => number;

const NARROW = new Set("iljtfrI.,:;'|!()[] ");
const WIDE = new Set("mwMW@%");

/**
 * Deterministic width estimate for sans-serif (and monospace) fonts. Pure, so output is
 * identical in Node and browsers. Pass a real `measureText` for exact fit.
 */
export const estimateTextWidth: MeasureText = (text, fontSize, fontFamily) => {
  if (/mono/i.test(fontFamily)) return [...text].length * 0.6 * fontSize;
  let units = 0;
  for (const ch of text) {
    if (NARROW.has(ch)) units += 0.3;
    else if (WIDE.has(ch)) units += 0.85;
    else if (ch >= "A" && ch <= "Z") units += 0.66;
    else units += 0.54;
  }
  return units * fontSize;
};
