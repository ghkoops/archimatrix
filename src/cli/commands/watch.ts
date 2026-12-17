import { Args, Command, Flags } from "@oclif/core";
import Render from "./render.js";

export default class Watch extends Command {
  static override summary = "Re-render an .am diagram to SVG or PNG whenever it changes.";
  static override description = "Same as `render --watch`. Keeps running until interrupted (Ctrl+C).";

  static override examples = [
    "<%= config.bin %> <%= command.id %> diagram.am -o diagram.svg",
    "<%= config.bin %> <%= command.id %> diagram.am -o diagram.png --scale 2",
    "<%= config.bin %> <%= command.id %> diagram.am -o diagram.svg -o diagram.png",
  ];

  static override args = {
    file: Args.string({ description: "Input .am file.", required: true }),
  };

  static override flags = {
    output: Flags.string({
      char: "o",
      description: "File to write (.svg or .png). Repeat for several files: -o d.svg -o d.png.",
      required: true,
      multiple: true,
      multipleNonGreedy: true,
    }),
    format: Flags.boolean({ char: "f", description: "Reformat the input file in place on every change." }),
    type: Render.flags.type,
    width: Render.flags.width,
    height: Render.flags.height,
    scale: Render.flags.scale,
    theme: Render.flags.theme,
  };

  async run(): Promise<void> {
    const { args, flags } = await this.parse(Watch);
    const pass = (name: string, v: string | number | undefined) => (v === undefined ? [] : [`--${name}`, String(v)]);
    await Render.run(
      [
        args.file,
        ...flags.output.flatMap((o) => ["--output", o]),
        "--watch",
        ...(flags.format ? ["--format"] : []),
        ...pass("type", flags.type),
        ...pass("width", flags.width),
        ...pass("height", flags.height),
        ...pass("scale", flags.scale),
        ...pass("theme", flags.theme),
      ],
      this.config,
    );
  }
}
