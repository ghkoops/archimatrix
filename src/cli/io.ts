import { readFileSync } from "node:fs";
import { formatDiagnostics, type Diagnostic } from "../index.js";

/** Read a source file, or stdin for "-". */
export function readSource(file: string): string {
  return readFileSync(file === "-" ? 0 : file, "utf8");
}

export const displayName = (file: string) => (file === "-" ? "<stdin>" : file);

/** Print diagnostics (errors and warnings) to stderr. */
export function report(source: string, diagnostics: Diagnostic[], file: string): void {
  if (diagnostics.length) process.stderr.write(formatDiagnostics(source, diagnostics, displayName(file)) + "\n");
}
