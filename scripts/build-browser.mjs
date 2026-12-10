// Self-contained browser builds of archimatrix (no dependencies, like mermaid.min.js):
//   dist/browser/archimatrix.min.js      <script> tag, global `archimatrix`
//   dist/browser/archimatrix.esm.min.js  <script type="module"> / import
// plus dist/browser/example.html.
import { build } from "esbuild";
import { copyFileSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "dist/browser");
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
mkdirSync(out, { recursive: true });

const common = {
  entryPoints: [join(root, "src/browser.ts")],
  bundle: true,
  minify: true,
  sourcemap: true,
  target: "es2020",
  platform: "browser",
  define: { __VERSION__: JSON.stringify(version) },
  banner: { js: `/*! archimatrix ${version} | MIT */` },
  legalComments: "none",
};
await build({ ...common, format: "iife", globalName: "archimatrix", outfile: join(out, "archimatrix.min.js") });
await build({ ...common, format: "esm", outfile: join(out, "archimatrix.esm.min.js") });
copyFileSync(join(root, "browser/example.html"), join(out, "example.html"));

for (const f of ["archimatrix.min.js", "archimatrix.esm.min.js"]) {
  console.log(`dist/browser/${f}  ${(statSync(join(out, f)).size / 1024).toFixed(0)} KB`);
}
