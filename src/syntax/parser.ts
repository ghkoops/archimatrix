import type { Diagram } from "./ast.js";
import { error, type Diagnostic } from "../diagnostics.js";
import { parse as pegParse, SyntaxError as PegSyntaxError } from "./generated/parser.js";

export interface ParseResult {
  ast: Diagram | null;
  diagnostics: Diagnostic[];
}

/** The grammar's name for edge operators (the same for every diagram type). */
const ALL_OPS = "edge operator (->, <-, <->, -o-, -R>, <R-, --)";

/** What a diagram type actually connects with (syntax errors name only these). */
const OPS_BY_TYPE: Record<string, string> = {
  "fmc-petri": "arc (->)",
  "fmc-state": "transition (->)",
  "fmc-er": "edge operator (--, ->, <-, <->)",
};

/** Syntax error message in terms of the diagram's type (`diagram <type>` at the top). */
function forType(message: string, source: string): string {
  const type = /^\s*diagram\s+(\S+)/m.exec(source)?.[1];
  const ops = type ? OPS_BY_TYPE[type] : undefined;
  return ops ? message.replace(ALL_OPS, ops) : message;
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
        diagnostics: [error(forType(e.message, source), { start, end })],
      };
    }
    throw e;
  }
}
