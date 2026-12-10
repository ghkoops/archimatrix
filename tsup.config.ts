import { defineConfig } from "tsup";

export default defineConfig([
  {
    entry: { index: "src/index.ts", png: "src/png.ts", browser: "src/browser.ts" },
    format: ["esm", "cjs"],
    dts: true,
    clean: true,
    sourcemap: true,
  },
  {
    entry: { cli: "src/cli/index.ts" },
    format: ["esm"],
    banner: { js: "#!/usr/bin/env node" },
  },
  {
    // oclif "explicit" strategy loads commands from this file (see package.json "oclif").
    entry: { commands: "src/cli/commands.ts" },
    format: ["esm"],
  },
]);
