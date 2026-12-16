import { readFileSync } from "node:fs";
import { dirname, extname, resolve } from "node:path";
import { formatDiagnostics, type Diagnostic } from "../index.js";

/** Read a source file, or stdin for "-". */
export function readSource(file: string): string {
  return readFileSync(file === "-" ? 0 : file, "utf8");
}

const IMAGE_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
};

/**
 * `image:` values for the CLI: local files (relative to the diagram, or the working directory
 * for stdin) are embedded as data URIs, so the SVG stands alone and PNG output shows them.
 * URLs stay as they are; `png` notes that PNG output cannot fetch them.
 */
export function imageResolver(file: string, png: boolean, warn: (message: string) => void): (href: string) => string | null {
  const seen = new Set<string>();
  const once = (key: string, message: string) => {
    if (!seen.has(key)) warn(message);
    seen.add(key);
  };
  return (href) => {
    if (href.startsWith("data:")) return href;
    if (/^https?:\/\//i.test(href)) {
      if (png) once(href, `${displayName(file)}: warning: the picture ${href} is not drawn in PNG output (only local files are embedded)`);
      return href;
    }
    const path = resolve(file === "-" ? process.cwd() : dirname(file), href.replace(/^file:\/\//, ""));
    const type = IMAGE_TYPES[extname(path).toLowerCase()];
    if (!type) {
      once(href, `${displayName(file)}: warning: unsupported picture type "${href}" (png, jpg, gif, webp, svg)`);
      return null;
    }
    try {
      return `data:${type};base64,${readFileSync(path).toString("base64")}`;
    } catch (e) {
      once(href, `${displayName(file)}: warning: cannot read the picture ${path}: ${(e as Error).message}`);
      return null;
    }
  };
}

export const displayName = (file: string) => (file === "-" ? "<stdin>" : file);

/** Print diagnostics (errors and warnings) to stderr. */
export function report(source: string, diagnostics: Diagnostic[], file: string): void {
  if (diagnostics.length) process.stderr.write(formatDiagnostics(source, diagnostics, displayName(file)) + "\n");
}
