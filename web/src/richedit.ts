/**
 * The label editor's two views of a label: the string as written in the source (`raw`: `\n`,
 * `\"`, `\\` escapes, Markdown markers) and styled runs per line, edited in a contenteditable.
 */
import { parseInline, type Run } from "../../src/render/rich.js";

/** The text a source string stands for: `\n` → line break, `\"` → `"`, `\\` → `\`. */
export const rawToText = (raw: string) => raw.replace(/\\(["\\n])/g, (_, c: string) => (c === "n" ? "\n" : c));

/** Back into a source string: `\`, `"` and line breaks escaped. */
export const textToRaw = (text: string) => text.replace(/[\\"]/g, (c) => `\\${c}`).replace(/\n/g, "\\n");

/** Styled runs of each line of a label's text (Markdown parsed). */
export const textToLines = (text: string): Run[][] => text.split("\n").map((l) => parseInline(l));

/** List marker at the start of a line (kept as written, not escaped). */
const LIST = /^(\s*(?:[-*+]|\d+[.)])\s+)/;

/**
 * Markdown text for styled runs per line: `**bold**`, `*italic*`, `` `code` ``; literal `*`, `_`,
 * `` ` `` and `\` in plain text are escaped (a list marker at the line start is not).
 */
export function linesToText(lines: Run[][]): string {
  return lines
    .map((runs) => {
      // Neighbouring runs with the same style become one.
      const merged: Run[] = [];
      for (const r of runs) {
        if (!r.text) continue;
        const last = merged[merged.length - 1];
        if (last && !!last.bold === !!r.bold && !!last.italic === !!r.italic && !!last.code === !!r.code) last.text += r.text;
        else merged.push({ ...r });
      }
      let out = "";
      merged.forEach((r, i) => {
        let t: string;
        if (r.code) t = `\`${r.text.replace(/`/g, "")}\``;
        else {
          let body = r.text;
          let lead = "";
          if (i === 0 && !out) {
            const m = LIST.exec(body);
            if (m) {
              lead = m[1]!;
              body = body.slice(lead.length);
            }
          }
          t = lead + body.replace(/[\\*_`]/g, (c) => `\\${c}`);
        }
        // Markers hug the text: spaces at the edges stay outside them.
        const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(t)!;
        let core = m[2]!;
        if (!core) {
          out += t;
          return;
        }
        if (r.italic) core = `*${core}*`;
        if (r.bold) core = `**${core}**`;
        out += m[1] + core + m[3];
      });
      return out;
    })
    .join("\n");
}
