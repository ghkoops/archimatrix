// Development server for the live editor: watches examples, spec, web and src,
// rebuilds web/dist on change, and auto-reloads connected browsers via SSE.
//   PORT (default 8181), HOST (default 0.0.0.0)
import { execFile } from "node:child_process";
import { watch } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { buildWeb } from "./build.mjs";

const execFileAsync = promisify(execFile);

const web = dirname(fileURLToPath(import.meta.url));
const root = join(web, "..");
const dir = join(web, "dist");
const port = Number(process.env.PORT ?? 8181);
const host = process.env.HOST ?? "0.0.0.0";

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".map": "application/json",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".ico": "image/x-icon",
};

const RELOAD_SNIPPET =
  `<script>new EventSource("/__reload").onmessage = () => location.reload();</script>`;

const clients = new Set();

function notifyReload() {
  for (const res of clients) res.write("data: reload\n\n");
}

let timer = null;
let building = false;
let pending = false;
let needsGen = false;

async function rebuild() {
  if (building) {
    pending = true;
    return;
  }
  building = true;
  const runGen = needsGen;
  needsGen = false;
  try {
    if (runGen) {
      await execFileAsync("npm", ["run", "gen"], { cwd: root });
    }
    await buildWeb();
    notifyReload();
  } catch (err) {
    console.error("Rebuild failed:", err instanceof Error ? err.message : err);
  } finally {
    building = false;
    if (pending) {
      pending = false;
      rebuild();
    }
  }
}

function scheduleRebuild(reason, gen = false) {
  if (gen) needsGen = true;
  clearTimeout(timer);
  timer = setTimeout(() => {
    console.log(`changed: ${reason}`);
    rebuild();
  }, 100);
}

// Initial build before serving.
await buildWeb();

// Watch examples/, docs/spec.md, web/ (excluding dist/), and src/ (excluding generated parser).
watch(join(root, "examples"), { recursive: true }, (_event, filename) => {
  if (filename?.endsWith(".am")) scheduleRebuild(`examples/${filename}`);
});

watch(join(root, "docs"), (_event, filename) => {
  if (filename === "spec.md") scheduleRebuild("docs/spec.md");
});

watch(web, { recursive: true }, (_event, filename) => {
  if (!filename) return;
  const norm = filename.replaceAll("\\", "/");
  if (norm === "dist" || norm.startsWith("dist/") || norm === "dev.mjs" || norm === "server.mjs") return;
  scheduleRebuild(`web/${norm}`);
});

watch(join(root, "src"), { recursive: true }, (_event, filename) => {
  if (!filename) return;
  const norm = filename.replaceAll("\\", "/");
  if (norm.startsWith("syntax/generated/")) return;
  scheduleRebuild(`src/${norm}`, norm.endsWith(".peggy"));
});

const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);

  if (path === "/__reload") {
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
    });
    res.write(": connected\n\n");
    clients.add(res);
    req.on("close", () => clients.delete(res));
    return;
  }

  const file = normalize(join(dir, path === "/" ? "index.html" : path));
  if (!file.startsWith(dir.endsWith(sep) ? dir : dir + sep)) {
    res.writeHead(403).end("Forbidden");
    return;
  }

  try {
    let body = await readFile(file);
    const ext = extname(file);
    if (ext === ".html") {
      body = Buffer.from(body.toString("utf8").replace("</body>", `${RELOAD_SNIPPET}</body>`));
    }
    res.writeHead(200, {
      "content-type": TYPES[ext] ?? "application/octet-stream",
      "cache-control": "no-cache",
    });
    res.end(req.method === "HEAD" ? undefined : body);
  } catch {
    res.writeHead(404, { "content-type": "text/plain" }).end("Not found");
  }
});

server.listen(port, host, () =>
  console.log(`archimatrix dev editor on http://localhost:${port} (auto-reload enabled)`),
);
