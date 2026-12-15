import type { Diagnostic } from "../diagnostics.js";
import type { Model, ModelNode } from "../model.js";
import type { Box, LayoutResult } from "../layout/grid.js";
import type { RoutedEdge } from "../layout/route.js";
import type { Style, Theme } from "../render/theme.js";
import type { MeasureText } from "../render/text.js";

export interface RenderContext {
  model: Model;
  layout: LayoutResult;
  theme: Theme;
  measure: MeasureText;
  edgeStyle: (route: RoutedEdge) => Style;
  /** All routed edges (nodes are drawn before edges, but may need to know where edges attach). */
  routes: RoutedEdge[];
  /** Report drawn content outside the layout boxes (e.g. edge labels); the canvas grows to fit it. */
  extend: (box: Box) => void;
}

/** A diagram type selected by the `diagram <type>` header. */
export interface DiagramType {
  name: string;
  /** Type-specific semantic checks (edge rules, allowed flags, ...). */
  validate(model: Model): Diagnostic[];
  /** SVG markup for one node. Parents render before children. */
  renderNode(ctx: RenderContext, node: ModelNode, box: Box): string;
  /** SVG markup for one routed edge. */
  renderEdge(ctx: RenderContext, route: RoutedEdge): string;
}

const registry = new Map<string, DiagramType>();

export function registerDiagramType(type: DiagramType): void {
  registry.set(type.name, type);
}

export function getDiagramType(name: string): DiagramType | undefined {
  return registry.get(name);
}

export function diagramTypeNames(): string[] {
  return [...registry.keys()];
}
