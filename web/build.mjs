// Build the live editor into web/dist: bundles web/src/main.ts (with the archimatrix
// library) for the browser and copies the page, styles, examples and spec.
import { build } from "esbuild";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const web = dirname(fileURLToPath(import.meta.url));
const root = join(web, "..");
const out = join(web, "dist");

export async function buildWeb() {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });

  // The page (app.js) and the render worker (worker.js), each with the library bundled in.
  await build({
    // pdf.js: the PDF exporter (jsPDF, svg2pdf.js), loaded on the first PDF export.
    entryPoints: { app: join(web, "src/main.ts"), worker: join(web, "src/worker.ts"), pdf: join(web, "src/pdf.ts") },
    bundle: true,
    minify: true,
    sourcemap: true,
    format: "iife",
    target: "es2022",
    // jsPDF's optional extras (HTML and canvas rendering), never used by the PDF export.
    external: ["html2canvas", "canvg", "dompurify"],
    platform: "browser",
    outdir: out,
    // Shown in the top bar.
    define: { __VERSION__: JSON.stringify(JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version) },
  });

  for (const f of ["index.html", "style.css", "favicon.ico"]) copyFileSync(join(web, f), join(out, f));

  // Examples: every examples/*.am, simplest first.
  const order = ["notation", "webshop", "states", "er", "petri", "tables", "templates", "titleblock", "all-elements"];
  const examples = readdirSync(join(root, "examples"))
    .filter((f) => f.endsWith(".am"))
    .map((f) => ({ name: basename(f, ".am"), source: readFileSync(join(root, "examples", f), "utf8") }))
    .sort((a, b) => (order.indexOf(a.name) + 1 || 99) - (order.indexOf(b.name) + 1 || 99) || a.name.localeCompare(b.name));
  writeFileSync(join(out, "examples.json"), JSON.stringify(examples));
  copyFileSync(join(root, "docs/spec.md"), join(out, "spec.md"));

  // Lucide icon keywords (search by keyword, as on lucide.dev), from the devDependency
  // lucide-static (same version as lucide). Without it, icons are found by name only.
  const tagsFile = join(root, "node_modules/lucide-static/tags.json");
  let tags = 0;
  if (existsSync(tagsFile)) {
    const all = JSON.parse(readFileSync(tagsFile, "utf8"));
    tags = Object.keys(all).length;
    writeFileSync(join(out, "icon-tags.json"), JSON.stringify(all));
  }

  console.log(`web/dist: app.js, worker.js, ${examples.length} examples, spec${tags ? `, ${tags} icon keywords` : ", no icon keywords (npm install lucide-static)"}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await buildWeb();
}
