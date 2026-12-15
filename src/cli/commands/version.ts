import { Command, Flags } from "@oclif/core";

export default class Version extends Command {
  static override summary = "Print the archimatrix version.";
  static override description = "Same as --version (or -v): version, platform and Node.js version. With --short, only the version number.";

  static override examples = ["<%= config.bin %> <%= command.id %>", "<%= config.bin %> <%= command.id %> --short"];

  static override flags = {
    short: Flags.boolean({ char: "s", description: "Print only the version number (e.g. 0.2.1)." }),
  };

  async run(): Promise<void> {
    const { flags } = await this.parse(Version);
    this.log(flags.short ? this.config.version : this.config.userAgent);
  }
}
