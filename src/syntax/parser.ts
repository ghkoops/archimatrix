import type { Diagram } from "./ast.js";
import { error, type Diagnostic } from "../diagnostics.js";
import { parse as pegParse, SyntaxError as PegSyntaxError } from "./generated/parser.js";

export interface ParseResult {
  ast: Diagram | null;
  diagnostics: Diagnostic[];
}

/** Parse `.am` source into an AST. Syntax errors are returned, never thrown. */
export function parse(source: string): ParseResult {
  try {
    const ast = pegParse(source) as Diagram;
    return { ast, diagnostics: [] };
  } catch (e) {
    if (e instanceof PegSyntaxError) {
      const { start, end } = e.location;
      return {
        ast: null,
        diagnostics: [error(e.message, { start, end })],
      };
    }
    throw e;
  }
}
