/**
 * Keyboard shortcuts of the editor, changeable in the settings and kept in localStorage.
 * A shortcut is a physical key (KeyboardEvent.code) plus modifiers, so ⌘⇧7 is the same key
 * on every keyboard layout.
 */

export type Command = "toggleComment" | "fold" | "unfold" | "foldAll" | "unfoldAll" | "format" | "rename" | "notation" | "suggest";

export type Shortcut = { code: string; meta: boolean; ctrl: boolean; alt: boolean; shift: boolean };

export const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent);

export const COMMANDS: { id: Command; label: string }[] = [
  { id: "toggleComment", label: "Comment out / in the selected lines" },
  { id: "fold", label: "Fold the block at the cursor" },
  { id: "unfold", label: "Unfold the block at the cursor" },
  { id: "foldAll", label: "Fold all blocks" },
  { id: "unfoldAll", label: "Unfold all blocks" },
  { id: "format", label: "Format the source" },
  { id: "rename", label: "Rename the id at the cursor everywhere" },
  { id: "suggest", label: "Show suggestions at the cursor" },
  { id: "notation", label: "Short ⇄ full notation: expand the chain at the cursor, or collapse the selected arcs" },
];

/** ⌘ on macOS, Ctrl elsewhere. */
const mod = (code: string, extra: Partial<Shortcut> = {}): Shortcut => ({ code, meta: isMac, ctrl: !isMac, alt: false, shift: false, ...extra });

export const DEFAULTS: Record<Command, Shortcut | null> = {
  toggleComment: mod("Digit7", { shift: true }),
  fold: mod("BracketLeft", { alt: true }),
  unfold: mod("BracketRight", { alt: true }),
  foldAll: mod("BracketLeft", { alt: true, shift: true }),
  unfoldAll: mod("BracketRight", { alt: true, shift: true }),
  format: mod("KeyF", { shift: true }),
  rename: { code: "F2", meta: false, ctrl: false, alt: false, shift: false },
  notation: mod("KeyE", { shift: true }),
  // ⌃Space switches the input source on macOS (the browser never sees it): ⌥Space there.
  suggest: { code: "Space", meta: false, ctrl: !isMac, alt: isMac, shift: false },
};

const STORAGE_KEY = "archimatrix.shortcuts";

/** The shortcuts in use: the stored ones over the defaults (null: none). */
export function loadShortcuts(): Record<Command, Shortcut | null> {
  const out = { ...DEFAULTS };
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as Partial<Record<Command, Shortcut | null>>;
    for (const { id } of COMMANDS) if (id in stored) out[id] = stored[id] ?? null;
  } catch {
    // Unreadable settings: the defaults.
  }
  return out;
}

/** Keep only what differs from the defaults, so changed defaults reach everyone else. */
export function saveShortcuts(shortcuts: Record<Command, Shortcut | null>) {
  const changed: Partial<Record<Command, Shortcut | null>> = {};
  for (const { id } of COMMANDS) if (!same(shortcuts[id], DEFAULTS[id])) changed[id] = shortcuts[id];
  if (Object.keys(changed).length) localStorage.setItem(STORAGE_KEY, JSON.stringify(changed));
  else localStorage.removeItem(STORAGE_KEY);
}

export function same(a: Shortcut | null, b: Shortcut | null): boolean {
  if (!a || !b) return a === b;
  return a.code === b.code && a.meta === b.meta && a.ctrl === b.ctrl && a.alt === b.alt && a.shift === b.shift;
}

/** The shortcut a key press makes, or null for a modifier on its own. */
export function fromEvent(e: KeyboardEvent): Shortcut | null {
  if (/^(Meta|Control|Alt|Shift|OS)(Left|Right)?$/.test(e.code) || !e.code) return null;
  return { code: e.code, meta: e.metaKey, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey };
}

/** The command bound to a key press, if any. */
export function commandFor(e: KeyboardEvent, shortcuts: Record<Command, Shortcut | null>): Command | null {
  const pressed = fromEvent(e);
  if (!pressed) return null;
  return COMMANDS.find(({ id }) => same(shortcuts[id], pressed))?.id ?? null;
}

/** What the keyboard layout puts on a key (Chrome and Edge tell; elsewhere the US layout). */
let layout: Map<string, string> | null = null;
type KeyboardApi = { getLayoutMap(): Promise<Map<string, string>> };
export async function loadKeyboardLayout(): Promise<void> {
  const kb = (navigator as Navigator & { keyboard?: KeyboardApi }).keyboard;
  try {
    if (kb) layout = await kb.getLayoutMap();
  } catch {
    // Not allowed (e.g. in a frame): the US names.
  }
}

const NAMES: Record<string, string> = {
  BracketLeft: "[",
  BracketRight: "]",
  Slash: "/",
  Backslash: "\\",
  Backquote: "`",
  Minus: "-",
  Equal: "=",
  Comma: ",",
  Period: ".",
  Semicolon: ";",
  Quote: "'",
  IntlBackslash: "<",
  Space: "Space",
  Enter: "Enter",
  Escape: "Esc",
  Backspace: "⌫",
  Tab: "Tab",
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
};

function keyName(code: string): string {
  const fromLayout = layout?.get(code);
  if (fromLayout && fromLayout.trim()) return fromLayout.toUpperCase();
  const m = /^(?:Key|Digit|Numpad)(.+)$/.exec(code);
  return m ? m[1]! : (NAMES[code] ?? code);
}

/** ⌘⇧7 on macOS, Ctrl+Shift+7 elsewhere. */
export function shortcutLabel(s: Shortcut | null): string {
  if (!s) return "";
  if (isMac) return `${s.ctrl ? "⌃" : ""}${s.alt ? "⌥" : ""}${s.shift ? "⇧" : ""}${s.meta ? "⌘" : ""}${keyName(s.code)}`;
  return [s.ctrl && "Ctrl", s.alt && "Alt", s.shift && "Shift", s.meta && "Win", keyName(s.code)].filter(Boolean).join("+");
}

// ------------------------------------------------------------------ box selection (mouse)

/** Modifier keys held while clicking or dragging for a box (column) selection. */
export type BoxSelect = "shift-alt" | "alt" | "mod-alt" | "mod-shift";

export const BOX_SELECT: { id: BoxSelect; label: string }[] = [
  { id: "shift-alt", label: isMac ? "⇧⌥ Shift+Option" : "Shift+Alt" },
  { id: "alt", label: isMac ? "⌥ Option" : "Alt" },
  { id: "mod-alt", label: isMac ? "⌘⌥ Cmd+Option" : "Ctrl+Alt" },
  { id: "mod-shift", label: isMac ? "⌘⇧ Cmd+Shift" : "Ctrl+Shift" },
];

const BOX_KEY = "archimatrix.boxSelect";

export function loadBoxSelect(): BoxSelect {
  const v = localStorage.getItem(BOX_KEY);
  return BOX_SELECT.some((o) => o.id === v) ? (v as BoxSelect) : "shift-alt";
}

export function saveBoxSelect(v: BoxSelect) {
  if (v === "shift-alt") localStorage.removeItem(BOX_KEY);
  else localStorage.setItem(BOX_KEY, v);
}

/** Whether a mouse press holds exactly the box selection's modifiers. */
export function isBoxSelect(e: MouseEvent, v: BoxSelect): boolean {
  const mod = isMac ? e.metaKey : e.ctrlKey;
  const other = isMac ? e.ctrlKey : e.metaKey;
  const want = { "shift-alt": [false, true, true], alt: [false, true, false], "mod-alt": [true, true, false], "mod-shift": [true, false, true] }[v];
  return !other && mod === want[0] && e.altKey === want[1] && e.shiftKey === want[2];
}
