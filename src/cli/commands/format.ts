import { writeFileSync } from "node:fs";
import { Args, Command, Flags } from "@oclif/core";
import { format } from "../../index.js";
import { displayName, readSource, report } from "../io.js";

export default class Format extends Command {
  static override summary = "Pretty-print .am files (aligned layout matrices, declarations and edges).";
  static override description =
    "Prints the formatted source to stdout, or rewrites the files with --write. Comments are kept. Files with syntax errors are left untouched.";

  static override examples = [
    "<%= config.bin %> <%= command.id %> diagram.am",
    "<%= config.bin %> <%= command.id %> -w examples/*.am",
    "<%= config.bin %> <%= command.id %> --check examples/*.am",
  ];

  static override strict = false; // any number of files
  static override args = {
    file: Args.string({ description: "Input .am file(s) ('-' reads stdin).", required: true }),
  };

  static override flags = {
    write: Flags.boolean({ char: "w", description: "Rewrite the files in place.", exclusive: ["check"] }),
    check: Flags.boolean({ char: "c", description: "Only check; exit 1 if a file is not formatted." }),
  };

  async run(): Promise<void> {
    const { argv, flags } = await this.parse(Format);
    const files = argv as string[];
    if (flags.write && files.includes("-")) this.error("--write needs files, not stdin", { exit: 2 });

    let failed = false;
    for (const file of files) {
      let source: string;
      try {
        source = readSource(file);
      } catch (e) {
        this.logToStderr(`Cannot read ${displayName(file)}: ${(e as Error).message}`);
        failed = true;
        continue;
      }
      const { text, diagnostics } = format(source);
      if (text === null) {
        report(source, diagnostics, file);
        failed = true;
        continue;
      }
      if (flags.check) {
        if (text !== source) {
          this.logToStderr(`${displayName(file)}: not formatted`);
          failed = true;
        }
      } else if (flags.write) {
        if (text !== source) writeFileSync(file, text);
      } else {
        process.stdout.write(text);
      }
    }
    if (failed) this.exit(1);
  }
}
