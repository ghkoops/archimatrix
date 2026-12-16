/**
 * Keywords of the Lucide icons (as on lucide.dev: `cloud` finds `cloud-download`, `weather` finds
 * `cloud-rain`), from lucide-static's tags.json. web/build.mjs writes them to icon-tags.json;
 * they are fetched on first use. Until then (or without the file), icons match by name only.
 */

/** By name without dashes, lowercase (Lucide writes `arrow-down-0-1`, iconNames `arrow-down-01`). */
let tags: Map<string, string[]> | null = null;
let loading: Promise<void> | null = null;

const key = (name: string) => name.replace(/[-_\s]/g, "").toLowerCase();

/** The keywords of an icon; null while they are not loaded. */
export const iconKeywords = (name: string): string[] | null => (tags ? (tags.get(key(name)) ?? []) : null);

/** Use these keywords, by Lucide icon name (tests; null: none). */
export function setIconTags(t: Record<string, string[]> | null) {
  tags = t ? new Map(Object.entries(t).map(([n, k]) => [key(n), k])) : null;
}

const waiting: (() => void)[] = [];

/** Fetch the keywords once; `then` runs when they arrive (not if they are there already). */
export function loadIconTags(then?: () => void) {
  if (tags || typeof fetch !== "function" || typeof location === "undefined") return;
  if (then) waiting.push(then);
  if (loading) return;
  loading = fetch("icon-tags.json")
    .then((r) => (r.ok ? (r.json() as Promise<Record<string, string[]>>) : null))
    .then((t) => {
      if (t) setIconTags(t);
      for (const f of waiting.splice(0)) f();
    })
    .catch(() => {});
}
