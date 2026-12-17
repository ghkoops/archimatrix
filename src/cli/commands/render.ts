import { watch, writeFileSync } from "node:fs";
import { Args, Command, Flags } from "@oclif/core";
import { THEMES, format, render, renderAscii } from "../../index.js";
import { svgToPng } from "../../png.js";
import { displayName, imageResolver, readSource, report } from "../io.js";

export default class Render extends Command {
  static override summary = "Render an .am diagram to SVG, PNG or ASCII art.";
  static override description =
    "Reads the diagram, reports errors and warnings as file:line:col with a code frame, and writes the SVG or PNG to --output or stdout. " +
    "The output type follows the --output extension (.svg, .png, .txt) unless --type is given. ASCII art (txt) leaves out the title block.";

  static override examples = [
    "<%= config.bin %> <%= command.id %> diagram.am -o diagram.svg",
    "<%= config.bin %> <%= command.id %> diagram.am > diagram.svg",
    "cat diagram.am | <%= config.bin %> <%= command.id %> - > diagram.svg",
    "<%= config.bin %> <%= command.id %> diagram.am -o diagram.svg --watch",
    "<%= config.bin %> <%= command.id %> diagram.am -o diagram.svg --watch --format",
    "<%= config.bin %> <%= command.id %> diagram.am -o diagram.png --width 1600",
    "<%= config.bin %> <%= command.id %> diagram.am -t png --scale 2 > diagram.png",
    "<%= config.bin %> <%= command.id %> diagram.am -o diagram.svg -o diagram.png --watch",
    "<%= config.bin %> <%= command.id %> diagram.am -t txt",
    "<%= config.bin %> <%= command.id %> diagram.am -o diagram.png --theme dark",
  ];

  static override args = {
    file: Args.string({ description: "Input .am file ('-' reads stdin).", required: true }),
  };

  static override flags = {
    output: Flags.string({
      char: "o",
      description: "Write to this file instead of stdout (.svg, .png or .txt). Repeat for several files: -o d.svg -o d.png.",
      multiple: true,
      multipleNonGreedy: true,
    }),
    type: Flags.string({
      char: "t",
      description: "Output type for stdout and for output files without .svg/.png/.txt extension (default: svg). txt = ASCII art.",
      options: ["svg", "png", "txt"],
    }),
    width: Flags.integer({ description: "Output width in px (height follows; with --height the diagram fits inside).", min: 1 }),
    height: Flags.integer({ description: "Output height in px (width follows; with --width the diagram fits inside).", min: 1 }),
    scale: Flags.string({ description: "Multiply the natural size, e.g. 2 for a sharper PNG (ignored with --width/--height)." }),
    theme: Flags.string({
      description: `Draw with this built-in theme instead of the one the diagram names (\`theme <name>\`) or starts its own theme from (\`theme corp: <name>\`): ${THEMES.map((t) => t.name).join(", ")}.`,
      options: THEMES.map((t) => t.name),
    }),
    watch: Flags.boolean({
      char: "w",
      description: "Re-render whenever the input file changes.",
      dependsOn: ["output"],
    }),
    format: Flags.boolean({
      char: "f",
      description: "Reformat the input file in place on every change (only with --watch).",
      dependsOn: ["watch"],
    }),
  };

  async run(): Promise<void> {
    const { args, flags } = await this.parse(Render);
    if (flags.watch && args.file === "-") this.error("--watch needs a file, not stdin", { exit: 2 });
    // Each output's type follows its extension; --type covers stdout and other extensions.
    type OutType = "svg" | "png" | "txt";
    const typeOf = (file: string | null): OutType => {
      const ext = file?.toLowerCase().match(/\.(svg|png|txt)$/)?.[1] as OutType | undefined;
      if (ext && flags.type && ext !== flags.type) this.warn(`--type ${flags.type} ignored for ${file} (its extension decides)`);
      return ext ?? (flags.type as OutType | undefined) ?? "svg";
    };
    const outputs = (flags.output?.length ? flags.output : [null]).map((file) => ({ file, type: typeOf(file) }));
    const scale = flags.scale === undefined ? undefined : Number(flags.scale);
    if (scale !== undefined && !(scale > 0)) this.error(`--scale must be a positive number, got "${flags.scale}"`, { exit: 2 });
    const size = { width: flags.width, height: flags.height, scale, themeName: flags.theme };

    let last: string | undefined;
    const once = (): boolean => {
      let source: string;
      try {
        source = readSource(args.file);
      } catch (e) {
        this.logToStderr(`Cannot read ${displayName(args.file)}: ${(e as Error).message}`);
        return false;
      }
      // Editors often fire several events per save, and our own reformat fires one more.
      if (source === last) return true;
      const formatted = format(source).text;
      if (flags.format && formatted !== null && formatted !== source) {
        try {
          writeFileSync(args.file, formatted);
          this.logToStderr(`Formatted ${args.file}`);
          source = formatted;
        } catch (e) {
          this.logToStderr(`Cannot write ${displayName(args.file)}: ${(e as Error).message}`);
        }
      }
      last = source;
      const resolveImage = imageResolver(args.file, outputs.some((o) => o.type === "png"), (m) => this.logToStderr(m));
      const { svg, diagnostics } = render(source, { ...size, resolveImage });
      report(source, diagnostics, args.file);
      // Style hint only: never changes the exit code.
      if (formatted !== null && formatted !== source) {
        const fix = args.file === "-" ? `${this.config.bin} format -` : `${this.config.bin} format -w ${args.file}`;
        this.logToStderr(`${displayName(args.file)}: warning: file is not formatted (run \`${fix}\`)`);
      }
      if (svg === null) return false;
      let png: Buffer | undefined;
      let txt: string | undefined;
      let ok = true;
      for (const { file, type } of outputs) {
        const out =
          type === "png" ? (png ??= svgToPng(svg)) :
          type === "txt" ? (txt ??= renderAscii(source, { themeName: flags.theme }).text ?? "") :
          svg;
        if (!file) {
          process.stdout.write(out);
          continue;
        }
        try {
          writeFileSync(file, out);
          if (flags.watch) this.logToStderr(`Wrote ${file}`);
        } catch (e) {
          this.logToStderr(`Cannot write ${file}: ${(e as Error).message}`);
          ok = false;
        }
      }
      return ok;
    };

    const ok = once();
    if (!flags.watch) {
      if (!ok) this.exit(1);
      return;
    }

    this.logToStderr(`Watching ${args.file}...`);
    let timer: NodeJS.Timeout | undefined;
    watch(args.file, () => {
      clearTimeout(timer);
      timer = setTimeout(once, 50);
    });
    await new Promise(() => {}); // keep running until interrupted
  }
}
