import { icons } from "lucide";
import { attrs } from "./render/svg.js";

/**
 * Node icons from the Lucide set (https://lucide.dev, ISC license), by name: `icon: database`,
 * `icon: hard-drive` (also `HardDrive`). Drawn as nested SVGs on Lucide's 24×24 grid.
 */

type IconNode = [tag: string, attrs: Record<string, string | number>][];

/** Lookup key: case and dashes do not matter (`hard-drive`, `HardDrive`, `harddrive`). */
const key = (name: string) => name.replace(/[-_\s]/g, "").toLowerCase();

let byKey: Map<string, IconNode> | null = null;
let names: string[] | null = null;

function table(): Map<string, IconNode> {
  if (!byKey) {
    byKey = new Map();
    for (const [pascal, node] of Object.entries(icons as unknown as Record<string, IconNode>)) byKey.set(key(pascal), node);
  }
  return byKey;
}

/** The icon's shapes, or null for an unknown name. */
export function lucideIcon(name: string): IconNode | null {
  return table().get(key(name)) ?? null;
}

/** All icon names, in kebab case (`hard-drive`; digits as Lucide's own names may split them differently). */
export function iconNames(): string[] {
  if (!names) {
    names = [
      ...new Set(
        Object.keys(icons).map((p) =>
          p
            .replace(/([a-z])([A-Z0-9])/g, "$1-$2")
            .replace(/([0-9])([A-Za-z])/g, "$1-$2")
            .replace(/([A-Z])([A-Z][a-z])/g, "$1-$2")
            .toLowerCase(),
        ),
      ),
    ].sort();
  }
  return names;
}

/** Names close to `name`, for "did you mean" hints (same prefix, or containing it). */
export function similarIcons(name: string, max = 3): string[] {
  const k = key(name);
  const all = iconNames();
  const hits = all.filter((n) => key(n).startsWith(k.slice(0, Math.max(3, k.length - 2))));
  const more = k.length >= 3 ? all.filter((n) => key(n).includes(k) && !hits.includes(n)) : [];
  return [...hits, ...more].slice(0, max);
}

/** A Lucide icon as an SVG fragment: `size`×`size` with its top-left corner at (x, y). */
export function iconSvg(node: IconNode, x: number, y: number, size: number, color: string, strokeWidth = 2): string {
  const inner = node.map(([tag, a]) => `<${tag}${attrs(a)}/>`).join("");
  return `<svg${attrs({
    x,
    y,
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: color,
    "stroke-width": strokeWidth,
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    class: "am-icon",
  })}>${inner}</svg>`;
}
