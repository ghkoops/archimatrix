import { parse } from "./syntax/parser.js";
import type { Diagram, Statement } from "./syntax/ast.js";
import { error, type Diagnostic } from "./diagnostics.js";

/**
 * Pretty-print `.am` source. Works on the text (comments are kept) and uses the AST
 * only to recognise statements:
 * - 2-space indentation per block level, single spaces between tokens (strings untouched);
 * - layout matrices padded into aligned columns, so the grid is visible;
 * - consecutive node declarations aligned on kind and id, consecutive edges on the operator;
 * - trailing comments of a group aligned;
 * - at most one blank line in a row, none at the start or end of a block.
 * Returns `text: null` (and diagnostics) for invalid input. The result is re-parsed
 * and must yield the same structure, otherwise nothing is changed.
 */
export function format(source: string): { text: string | null; diagnostics: Diagnostic[] } {
  const { ast, diagnostics } = parse(source);
  if (!ast) return { text: null, diagnostics };

  const text = formatLines(source, ast);
  const again = parse(text);
  if (!again.ast || JSON.stringify(strip(again.ast)) !== JSON.stringify(strip(ast))) {
    return { text: null, diagnostics: [error("Formatting would change the diagram; file left unchanged (please report this)")] };
  }
  return { text, diagnostics: [] };
}

const INDENT = "  ";

type Kind = "blank" | "comment" | "node" | "edge" | "row" | "trow" | "other";

interface Line {
  kind: Kind;
  depth: number;
  /** Fields to align: node [kind, id, rest], edge [from, op, rest], row cells. */
  fields: string[];
  code: string;
  comment: string;
}

/** Split a line into code and trailing `//` comment, ignoring `//` inside strings. */
function splitComment(line: string): { code: string; comment: string } {
  let inStr = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (inStr) {
      if (c === "\\") i++;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === "/" && line[i + 1] === "/") return { code: line.slice(0, i), comment: line.slice(i).trimEnd() };
  }
  return { code: line, comment: "" };
}

/** Whitespace-separated tokens; strings stay whole. */
function tokens(code: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inStr = false;
  for (let i = 0; i < code.length; i++) {
    const c = code[i]!;
    if (inStr) {
      cur += c;
      if (c === "\\" && i + 1 < code.length) cur += code[++i];
      else if (c === '"') inStr = false;
    } else if (c === '"') {
      cur += c;
      inStr = true;
    } else if (/\s/.test(c)) {
      if (cur) out.push(cur);
      cur = "";
    } else cur += c;
  }
  if (cur) out.push(cur);
  return out;
}

function braceDelta(code: string): { opens: number; closes: number; leadingCloses: number } {
  let opens = 0;
  let closes = 0;
  let leadingCloses = 0;
  let leading = true;
  let inStr = false;
  for (let i = 0; i < code.length; i++) {
    const c = code[i]!;
    if (inStr) {
      if (c === "\\") i++;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    if (c === "{") opens++;
    if (c === "}") {
      closes++;
      if (leading) leadingCloses++;
    }
    if (!/\s|}/.test(c)) leading = false;
  }
  return { opens, closes, leadingCloses };
}

/** 1-based line numbers where node declarations and edges start, and layout row lines. */
function classify(ast: Diagram) {
  const nodes = new Set<number>();
  const edges = new Map<number, { op: string }>();
  const rows = new Set<number>();
  const trows = new Map<number, string[]>();
  /** Lines with arc chains (several statements in one): spaced, but not aligned. */
  const chains = new Set<number>();
  /** Later lines of a chain written over several lines: indented one level more. */
  const continued = new Set<number>();
  /** Lines of inline nodes' multi-line `{ … }` bodies: indented as a block, not as a chain line. */
  const bodies: [number, number][] = [];
  const chainEdges: { start: number; end: number }[] = [];
  const walk = (stmts: Statement[]) => {
    for (const s of stmts) {
      if (s.kind === "table") for (const r of s.rows) trows.set(r.loc.start.line, r.cells);
      else if (s.kind === "template") walk(s.body);
      else if (s.kind === "node" && s.inline) {
        chains.add(s.loc.start.line);
        if (s.loc.end.line > s.loc.start.line) bodies.push([s.loc.start.line + 1, s.loc.end.line]);
        walk(s.body);
      } else if (s.kind === "node") {
        nodes.add(s.loc.start.line);
        walk(s.body);
      } else if (s.kind === "edge" && s.chain) {
        chains.add(s.loc.start.line);
        chainEdges.push({ start: s.loc.start.line, end: s.loc.end.line });
      }
      else if (s.kind === "edge") edges.set(s.loc.start.line, { op: s.op });
      else if (s.kind === "layout") for (const r of s.rows) rows.add(r.loc.start.line);
    }
  };
  walk(ast.body);
  // A chain's later lines, except those inside an inline node's body it does not start in.
  const inBody = (l: number) => bodies.filter(([a, b]) => a <= l && l <= b);
  for (const e of chainEdges) {
    const own = inBody(e.start);
    for (let l = e.start + 1; l <= e.end; l++) if (inBody(l).every((b) => own.includes(b))) continued.add(l);
  }
  for (const line of [...chains, ...continued]) {
    nodes.delete(line);
    edges.delete(line);
  }
  return { nodes, edges, rows, trows, continued, chains };
}

function formatLines(source: string, ast: Diagram): string {
  const { nodes, edges, rows, trows, continued, chains } = classify(ast);
  const lines: Line[] = [];
  let depth = 0;

  source.split(/\r?\n/).forEach((raw, i) => {
    const lineNo = i + 1;
    // Table rows are verbatim text: no comments, braces don't count.
    const cells = trows.get(lineNo);
    if (cells) {
      lines.push({ kind: "trow", depth, fields: cells, code: raw.trim(), comment: "" });
      return;
    }
    const { code, comment } = splitComment(raw);
    const toks = tokens(code);
    const { opens, closes, leadingCloses } = braceDelta(code);
    // A chain's later lines sit one level deeper than its first.
    const d = Math.max(0, depth - leadingCloses) + (continued.has(lineNo) ? 1 : 0);
    depth = Math.max(0, depth + opens - closes);

    if (!toks.length) {
      lines.push({ kind: comment ? "comment" : "blank", depth: d, fields: [], code: "", comment });
      return;
    }
    // On chain lines, `-r>` / `<r-` are written uppercase too (elsewhere splitEdge does that).
    const joined = (chains.has(lineNo) || continued.has(lineNo) ? toks.map((t) => (t === "-r>" ? "-R>" : t === "<r-" ? "<R-" : t)) : toks).join(" ");
    // Only align single-statement lines that don't open a block.
    const single = opens === closes;
    if (rows.has(lineNo)) {
      lines.push({ kind: "row", depth: d, fields: toks, code: joined, comment });
    } else if (nodes.has(lineNo) && single && toks.length >= 2) {
      // Align kind and id; label, flags and classes follow as written.
      lines.push({ kind: "node", depth: d, fields: [toks[0]!, toks[1]!, toks.slice(2).join(" ")], code: joined, comment });
    } else if (edges.has(lineNo) && single) {
      lines.push({ kind: "edge", depth: d, fields: splitEdge(joined, edges.get(lineNo)!.op), code: joined, comment });
    } else if (edges.has(lineNo)) {
      // Edge opening a multi-line block: not aligned, but the operator is still normalized.
      lines.push({ kind: "other", depth: d, fields: [], code: splitEdge(joined, edges.get(lineNo)!.op).join(" "), comment });
    } else {
      lines.push({ kind: "other", depth: d, fields: [], code: joined, comment });
    }
  });

  return render(cleanBlanks(lines));
}

/** Split "a.bottom->b "x"" style code into [from, op, rest] (operator spaced). */
function splitEdge(code: string, op: string): string[] {
  // The source may spell -R> / <R- in lowercase; the output always uses `op` (uppercase).
  const i = code.toLowerCase().indexOf(op.toLowerCase());
  const from = code.slice(0, i).trim();
  const rest = code.slice(i + op.length).trim();
  return [from, op, rest];
}

/** Collapse blank runs; drop blanks at file start/end and right inside/before braces. */
function cleanBlanks(lines: Line[]): Line[] {
  const out: Line[] = [];
  for (const l of lines) {
    const prev = out[out.length - 1];
    if (l.kind === "blank") {
      if (!prev || prev.kind === "blank" || prev.code.endsWith("{")) continue;
    } else if (prev?.kind === "blank" && l.code.startsWith("}")) {
      out.pop();
    }
    out.push(l);
  }
  while (out.length && out[out.length - 1]!.kind === "blank") out.pop();
  return out;
}

function render(lines: Line[]): string {
  const out: string[] = new Array(lines.length);
  let i = 0;
  while (i < lines.length) {
    // A group: consecutive lines of the same alignable kind at the same depth.
    const kind = lines[i]!.kind;
    let j = i + 1;
    if (kind === "node" || kind === "edge" || kind === "row" || kind === "trow") {
      while (j < lines.length && lines[j]!.kind === kind && lines[j]!.depth === lines[i]!.depth) j++;
    }
    const group = lines.slice(i, j);
    const codes = alignGroup(kind, group);
    const codeW = Math.max(...codes.map((c) => c.length));
    group.forEach((l, k) => {
      const indent = INDENT.repeat(l.depth);
      const code = codes[k]!;
      const comment = l.comment ? (code ? " ".repeat(codeW - code.length + 2) : "") + l.comment : "";
      out[i + k] = (indent + code + comment).trimEnd();
    });
    i = j;
  }
  return out.join("\n") + "\n";
}

function alignGroup(kind: Kind, group: Line[]): string[] {
  const pad = (s: string, w: number) => s + " ".repeat(Math.max(0, w - s.length));
  const widths = (rows: string[][]) => {
    const n = Math.max(...rows.map((r) => r.length));
    return Array.from({ length: n }, (_, c) => Math.max(0, ...rows.map((r) => (r[c] ?? "").length)));
  };
  /** Pad every field but the last; drop empty trailing fields. */
  const join = (fields: string[], w: number[], sep: string) => {
    const used = fields.length - [...fields].reverse().findIndex((f) => f !== "");
    return fields
      .slice(0, used)
      .map((f, c) => (c < used - 1 ? pad(f, w[c]!) : f))
      .join(sep)
      .trimEnd();
  };

  switch (kind) {
    case "row": {
      const w = widths(group.map((l) => l.fields));
      return group.map((l) => join(l.fields, w, "  "));
    }
    case "trow": {
      // Markdown table: pad cells to column width; separator dashes fill the column (alignment colons kept).
      const sep = (c: string) => /^:?-+:?$/.test(c);
      const esc = (c: string) => c.replace(/\|/g, "\\|");
      const n = Math.max(...group.map((l) => l.fields.length));
      const w = Array.from({ length: n }, (_, c) =>
        Math.max(3, ...group.map((l) => (l.fields[c] !== undefined && !sep(l.fields[c]!) ? esc(l.fields[c]!).length : 0))),
      );
      return group.map((l) => {
        const isSep = l.fields.length > 0 && l.fields.every(sep);
        // Missing cells stay missing (they would change the parsed rows).
        const cells = l.fields.map((f, c) => {
          if (!isSep) return pad(esc(f), w[c]!);
          const left = f.startsWith(":") ? ":" : "-";
          const right = f.endsWith(":") && f.length > 1 ? ":" : "-";
          return left + "-".repeat(w[c]! - 2) + right;
        });
        return `| ${cells.join(" | ")} |`;
      });
    }
    case "node":
    case "edge": {
      const w = widths(group.map((l) => l.fields));
      return group.map((l) => join(l.fields, w, " "));
    }
    default:
      return group.map((l) => l.code);
  }
}

/** AST without locations, for the safety comparison. */
function strip(v: unknown): unknown {
  // Table separator cells only mean alignment: `----` and `---` are the same.
  const sep = (c: string) => (/^:?-+:?$/.test(c) ? c.replace(/-+/, "-") : c);
  return JSON.parse(
    JSON.stringify(v, (k, x) =>
      k === "loc" || k === "idLoc" || k === "nameLoc" || k === "classLocs" ? undefined : k === "cells" && Array.isArray(x) && x.every((c) => typeof c === "string") ? x.map(sep) : x,
    ),
  );
}

