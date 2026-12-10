import type { MeasureText } from "./text.js";
import type { Style } from "./theme.js";

/**
 * Basic Markdown for diagram texts:
 *   **bold**, *italic* or _italic_, `code` (monospace),
 *   list lines "- item" / "* item" (bullet) and "1. item" (numbered),
 *   backslash escapes (\*, \_, \`, \\).
 */

export const MONOSPACE = "Menlo, Consolas, 'DejaVu Sans Mono', monospace";

export interface Run {
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
}

export interface RichLine {
  runs: Run[];
  /** Left indent in px (continuation lines of list items). */
  indent: number;
  /** True for list item lines; such labels are left-aligned. */
  list: boolean;
}

/** Parse inline Markdown into styled runs. Unclosed markers are kept as literal text. */
export function parseInline(src: string): Run[] {
  const runs: Run[] = [];
  let bold = false;
  let italic = false;
  let buf = "";
  const flush = () => {
    if (buf) runs.push({ text: buf, ...(bold && { bold }), ...(italic && { italic }) });
    buf = "";
  };
  const closes = (marker: string, from: number) => src.indexOf(marker, from) !== -1;

  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (ch === "\\" && i + 1 < src.length && "*_`\\".includes(src[i + 1]!)) {
      buf += src[++i];
    } else if (ch === "`" && closes("`", i + 1)) {
      flush();
      const end = src.indexOf("`", i + 1);
      runs.push({ text: src.slice(i + 1, end), code: true, ...(bold && { bold }), ...(italic && { italic }) });
      i = end;
    } else if (src.startsWith("**", i) && (bold || closes("**", i + 2))) {
      flush();
      bold = !bold;
      i++;
    } else if ((ch === "*" || ch === "_") && (italic || closes(ch, i + 1)) && !isIntraword(src, i)) {
      flush();
      italic = !italic;
    } else {
      buf += ch;
    }
  }
  flush();
  return runs;
}

/** `_` inside a word (snake_case) is not emphasis. */
function isIntraword(src: string, i: number): boolean {
  if (src[i] !== "_") return false;
  const word = /[A-Za-z0-9]/;
  return word.test(src[i - 1] ?? "") && word.test(src[i + 1] ?? "");
}

export function plainText(runs: Run[]): string {
  return runs.map((r) => r.text).join("");
}

export function measureRun(run: Run, s: Style, measure: MeasureText): number {
  const w = measure(run.text, s.fontSize, run.code ? MONOSPACE : s.fontFamily);
  return run.bold ? w * 1.06 : w;
}

export function lineWidth(line: RichLine, s: Style, measure: MeasureText): number {
  return line.indent + line.runs.reduce((sum, r) => sum + measureRun(r, s, measure), 0);
}

const LIST = /^\s*(?:([-*+])|(\d+)[.)])\s+(.*)$/;

/** Parse Markdown text and greedily wrap it to `maxWidth`. Explicit newlines always break. */
/** `bullet`: marker drawn for `-`/`*`/`+` list items (ER entity attributes use "- "). */
export function wrapRich(text: string, maxWidth: number, s: Style, measure: MeasureText, bullet = "• "): RichLine[] {
  const out: RichLine[] = [];
  for (const source of text.split("\n")) {
    const m = LIST.exec(source);
    const marker: Run | null = m ? { text: m[1] ? bullet : `${m[2]}. ` } : null;
    const body = m ? m[3]! : source;
    const indent = marker ? measureRun(marker, s, measure) : 0;

    // Split runs into words that keep their style.
    const words: Run[][] = [[]];
    for (const run of parseInline(body)) {
      run.text.split(/(\s+)/).forEach((part, k) => {
        if (k % 2 === 1) words.push([]);
        else if (part) words[words.length - 1]!.push({ ...run, text: part });
      });
    }
    const filled = words.filter((w) => w.length);
    const space = measure(" ", s.fontSize, s.fontFamily);
    const wordW = (w: Run[]) => w.reduce((sum, r) => sum + measureRun(r, s, measure), 0);

    let line: RichLine = { runs: marker ? [marker] : [], indent: 0, list: !!marker };
    let width = indent;
    let empty = true;
    for (const w of filled) {
      const ww = wordW(w);
      if (!empty && width + space + ww > maxWidth) {
        out.push(line);
        line = { runs: [], indent, list: !!marker };
        width = indent;
        empty = true;
      }
      if (!empty) {
        line.runs.push({ text: " " });
        width += space;
      }
      line.runs.push(...w);
      width += ww;
      empty = false;
    }
    out.push(line);
  }
  return out.map((l) => ({ ...l, runs: mergeRuns(l.runs) }));
}

/** Merge neighbouring runs with the same style (keeps the SVG small). */
function mergeRuns(runs: Run[]): Run[] {
  const out: Run[] = [];
  for (const r of runs) {
    const last = out[out.length - 1];
    const same = (a: Run, b: Run) => !!a.bold === !!b.bold && !!a.italic === !!b.italic && !!a.code === !!b.code;
    if (last && same(last, r)) last.text += r.text;
    else out.push({ ...r });
  }
  return out;
}
