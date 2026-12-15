import Check from "./commands/check.js";
import Format from "./commands/format.js";
import Render from "./commands/render.js";
import Version from "./commands/version.js";
import Watch from "./commands/watch.js";

/** oclif "explicit" command strategy: all commands bundled into one file. */
export const COMMANDS = {
  render: Render,
  check: Check,
  format: Format,
  watch: Watch,
  version: Version,
};
