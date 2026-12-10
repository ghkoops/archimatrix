import type { Range } from "./syntax/ast.js";

export type Severity = "error" | "warning";

export interface Diagnostic {
  severity: Severity;
  message: string;
  range?: Range;
}

/** Thrown by `renderSvg` when the source has errors. */
export class AmError extends Error {
  readonly diagnostics: Diagnostic[];
  constructor(diagnostics: Diagnostic[]) {
    const first = diagnostics.find((d) => d.severity === "error") ?? diagnostics[0];
    const where = first?.range ? ` (${first.range.start.line}:${first.range.start.column})` : "";
    super(`${first?.message ?? "Invalid diagram"}${where}`);
    this.name = "AmError";
    this.diagnostics = diagnostics;
  }
}

export const error = (message: string, range?: Range): Diagnostic => ({ severity: "error", message, range });
export const warning = (message: string, range?: Range): Diagnostic => ({ severity: "warning", message, range });

export const hasErrors = (diagnostics: Diagnostic[]): boolean =>
  diagnostics.some((d) => d.severity === "error");

/** Format diagnostics as `file:line:col: severity: message` plus a code frame. */
export function formatDiagnostics(source: string, diagnostics: Diagnostic[], fileName = "<input>"): string {
  const lines = source.split(/\r?\n/);
  return diagnostics
    .map((d) => {
      if (!d.range) return `${fileName}: ${d.severity}: ${d.message}`;
      const { line, column } = d.range.start;
      const head = `${fileName}:${line}:${column}: ${d.severity}: ${d.message}`;
      const text = lines[line - 1] ?? "";
      const sameLine = d.range.end.line === line;
      const width = Math.max(1, sameLine ? d.range.end.column - column : text.length - column + 1);
      const gutter = String(line).padStart(4);
      return `${head}\n${gutter} | ${text}\n${" ".repeat(4)} | ${" ".repeat(column - 1)}${"^".repeat(width)}`;
    })
    .join("\n");
}
