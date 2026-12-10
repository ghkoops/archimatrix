import { Args, Command } from "@oclif/core";
import { compile, hasErrors } from "../../index.js";
import { displayName, readSource, report } from "../io.js";

export default class Check extends Command {
  static override summary = "Validate .am diagrams without rendering.";
  static override description = "Prints errors and warnings; exits with 1 if any file has errors.";

  static override examples = ["<%= config.bin %> <%= command.id %> diagram.am", "<%= config.bin %> <%= command.id %> examples/*.am"];

  static override strict = false; // any number of files
  static override args = {
    file: Args.string({ description: "Input .am file(s) ('-' reads stdin).", required: true }),
  };

  async run(): Promise<void> {
    const { argv } = await this.parse(Check);
    let failed = false;
    for (const file of argv as string[]) {
      let source: string;
      try {
        source = readSource(file);
      } catch (e) {
        this.logToStderr(`Cannot read ${displayName(file)}: ${(e as Error).message}`);
        failed = true;
        continue;
      }
      const { diagnostics } = compile(source);
      report(source, diagnostics, file);
      if (hasErrors(diagnostics)) failed = true;
    }
    if (failed) this.exit(1);
  }
}
