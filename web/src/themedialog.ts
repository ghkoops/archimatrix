/**
 * The theme configurator: build an own theme (`theme name: parent { … }`) with a live preview.
 * Generates a palette from one colour or from a pasted colour scale, edits the whole-diagram keys
 * and every palette colour, and writes the result into the source as one undoable edit.
 */
import { THEMES, THEME_KEYS, PALETTE_ROLES, render, themePreset, type Theme } from "../../src/index.js";
import { parse } from "../../src/syntax/parser.js";
import type { ThemeDecl } from "../../src/syntax/ast.js";
import { applyEdits, type Edit } from "./edit.js";
import {
  COLOR_KEYS,
  HARMONIES,
  ROLES,
  draftFrom,
  isDarkColor,
  nameProblem,
  paletteFromColor,
  paletteFromScale,
  parseColorList,
  parseHex,
  themeEdits,
  themeSource,
  type Harmony,
  type ThemeDraft,
} from "./themegen.js";

export interface ThemeDialogHost {
  doc(): string;
  apply(edits: Edit[]): boolean;
  toast(message: string, kind?: "ok" | "error"): void;
}

const SAMPLE = `diagram fmc-block "Preview"
layout {
  user  .  api     .  orders
  ext   .  worker  .  cache
}
agent   user   "User" human .primary
agent   api    "API" .secondary
storage orders "Orders" .tertiary
agent   ext    "External" .muted
agent   worker "Worker" .accent
storage cache  "Cache" variant .transient
user   -o- api    "HTTP" .primary
api    ->  orders .success
api    -o- worker .info
worker ->  cache  .warning
ext    -o- worker .error
`;

const FONTS: [string, string][] = [
  ["Helvetica, Arial, sans-serif", "Helvetica"],
  ["Inter, Segoe UI, Helvetica, Arial, sans-serif", "Inter"],
  ["Georgia, Times New Roman, serif", "Georgia (serif)"],
  ["ui-monospace, JetBrains Mono, Menlo, Consolas, monospace", "Monospace"],
  ["Virgil, Kalam, Patrick Hand, Noteworthy, Segoe Print, Bradley Hand, Ink Free, Comic Sans MS, cursive", "Handwriting"],
];

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** A value for `<input type="color">`: #rrggbb, black for anything else. */
const pickable = (c: string | undefined) => {
  const rgb = c ? parseHex(c) : null;
  return rgb ? "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join("") : "#000000";
};

/** The parent theme's value of a configurator key (shown as placeholder). */
function parentValue(t: Theme | null, key: string): string {
  if (!t) return "";
  const s = t.styles.agent;
  switch (key) {
    case "background":
      return t.background;
    case "fill":
      return s.fill;
    case "stroke":
      return s.stroke;
    case "color":
      return s.color;
    case "subnet-fill":
      return t.subnetFill;
    case "font-family":
      return s.fontFamily;
    case "roughness":
      return String(t.roughness ?? 0);
    default:
      return "1";
  }
}

let dialog: HTMLDialogElement | null = null;

export function openThemeConfigurator(host: ThemeDialogHost) {
  const builtIn = THEMES.map((t) => t.name);
  const source = host.doc();
  const decl = parse(source).ast?.body.find((s): s is ThemeDecl => s.kind === "theme") ?? null;
  const draft: ThemeDraft = draftFrom(source, decl);
  let parent = themePreset(draft.parent);
  let view: "diagram" | "sample" = "diagram";
  const gen = { seed: pickable(draft.palette.primary ?? parent?.palette?.primary), harmony: "shades" as Harmony, keepStatus: true, scale: "" };

  dialog?.remove();
  dialog = document.createElement("dialog");
  dialog.id = "theme-dialog";
  dialog.setAttribute("aria-labelledby", "tc-title");
  dialog.innerHTML = `
    <div class="tc">
      <header class="tc-head">
        <h2 id="tc-title">Theme configurator</h2>
        <span class="tc-sub">Your own theme for this diagram: start from a built-in one, generate colours, fine-tune</span>
        <button type="button" class="tc-x" data-act="close" aria-label="Close" title="Close (Esc)"><svg class="icon"><use href="#i-close" /></svg></button>
      </header>
      <div class="tc-body">
        <div class="tc-controls"></div>
        <div class="tc-side">
          <div class="tc-view" role="radiogroup" aria-label="Preview">
            <button type="button" role="radio" data-view="diagram">Your diagram</button>
            <button type="button" role="radio" data-view="sample">Sample</button>
            <span class="tc-note"></span>
          </div>
          <div class="tc-canvas"></div>
          <div class="tc-strip" aria-label="Palette"></div>
          <div class="tc-code-head"><span>Source</span><button type="button" class="btn" data-act="copy"><svg class="icon"><use href="#i-copy" /></svg>Copy</button></div>
          <pre class="tc-code"></pre>
        </div>
      </div>
      <footer class="tc-foot">
        <span class="tc-problem" role="alert"></span>
        <button type="button" class="btn" data-act="close">Cancel</button>
        <button type="button" class="btn primary" data-act="apply">${decl?.parent ? "Update theme" : "Add to diagram"}</button>
      </footer>
    </div>`;
  document.body.append(dialog);
  const d = dialog;
  const $ = <T extends Element>(sel: string) => d.querySelector<T>(sel)!;
  const controls = $<HTMLElement>(".tc-controls");

  // ---------------------------------------------------------------- controls

  const colorRow = (key: string, label: string, value: string, placeholder: string, data: string) => `
    <div class="tc-row${value ? " set" : ""}" ${data}>
      <span class="tc-label" title="${esc(label)}">${esc(key)}</span>
      <label class="tc-swatch" style="--swatch:${esc(value || placeholder)}"><input type="color" value="${pickable(value || placeholder)}" aria-label="${esc(key)} colour" /></label>
      <input class="tc-input mono" type="text" spellcheck="false" autocomplete="off" value="${esc(value)}" placeholder="${esc(placeholder)}" aria-label="${esc(key)}" />
      <button type="button" class="tc-clear" ${value ? "" : "disabled"} aria-label="Reset ${esc(key)}" title="Back to ${esc(draft.parent)}'s value"><svg class="icon"><use href="#i-close" /></svg></button>
    </div>`;

  function renderControls() {
    const scroll = controls.scrollTop;
    const pal = parent?.palette ?? {};
    controls.innerHTML = `
      <section>
        <div class="tc-grid2">
          <label>Name<input class="tc-input mono" data-field="name" value="${esc(draft.name)}" spellcheck="false" autocomplete="off" /></label>
          <label>Based on<select class="tc-input" data-field="parent">${builtIn.map((n) => `<option${n === draft.parent ? " selected" : ""}>${n}</option>`).join("")}</select></label>
        </div>
      </section>
      <details class="tc-sec" open>
        <summary>Generate colours</summary>
        <p class="tc-hint">Fills every palette role (primary, secondary, …, error, muted). Own names and transient stay.</p>
        <div class="tc-gen">
          <label class="tc-swatch big" style="--swatch:${gen.seed}"><input type="color" data-gen="seed" value="${gen.seed}" aria-label="Base colour" /></label>
          <input class="tc-input mono" data-gen="seed-text" value="${gen.seed}" spellcheck="false" aria-label="Base colour" />
          <select class="tc-input" data-gen="harmony" aria-label="Harmony">${Object.entries(HARMONIES)
            .map(([k, v]) => `<option value="${k}"${k === gen.harmony ? " selected" : ""}>${esc(v)}</option>`)
            .join("")}</select>
        </div>
        <label class="tc-check"><input type="checkbox" data-gen="status"${gen.keepStatus ? " checked" : ""} /> Status colours in their own hues (green, amber, red)</label>
        <button type="button" class="btn primary" data-act="generate">Generate from the colour</button>
        <label class="tc-paste">Or paste a colour scale (any text with hex colours, e.g. CSS variables)
          <textarea class="tc-input mono" data-gen="scale" rows="3" spellcheck="false" placeholder="#eff4f6 #cddee3 #8db3bf #538493 #2e4952 #0f171a">${esc(gen.scale)}</textarea>
        </label>
        <button type="button" class="btn" data-act="scale">Use the scale</button>
      </details>
      <details class="tc-sec" open>
        <summary>Canvas, lines and text</summary>
        ${COLOR_KEYS.map((k) => colorRow(k, THEME_KEYS[k]!, draft.keys[k] ?? "", parentValue(parent, k), `data-key="${k}"`)).join("")}
        <div class="tc-row${draft.keys["font-family"] ? " set" : ""}" data-key="font-family">
          <span class="tc-label">font-family</span>
          <input class="tc-input wide" type="text" list="tc-fonts" spellcheck="false" value="${esc(draft.keys["font-family"] ?? "")}" placeholder="${esc(parentValue(parent, "font-family"))}" aria-label="font-family" />
          <button type="button" class="tc-clear" ${draft.keys["font-family"] ? "" : "disabled"} aria-label="Reset font-family"><svg class="icon"><use href="#i-close" /></svg></button>
        </div>
        <datalist id="tc-fonts">${FONTS.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join("")}</datalist>
        ${(["font-scale", "line-scale"] as const)
          .map(
            (k) => `<div class="tc-row${draft.keys[k] ? " set" : ""}" data-key="${k}">
          <span class="tc-label" title="${esc(THEME_KEYS[k]!)}">${k}</span>
          <input class="tc-input wide" type="number" min="0.5" max="3" step="0.05" value="${esc(draft.keys[k] ?? "")}" placeholder="1" aria-label="${k}" />
          <button type="button" class="tc-clear" ${draft.keys[k] ? "" : "disabled"} aria-label="Reset ${k}"><svg class="icon"><use href="#i-close" /></svg></button>
        </div>`,
          )
          .join("")}
        <div class="tc-row${draft.keys.roughness ? " set" : ""}" data-key="roughness">
          <span class="tc-label" title="${esc(THEME_KEYS.roughness!)}">roughness</span>
          <input class="tc-range" type="range" min="0" max="3" step="0.25" value="${esc(draft.keys.roughness ?? parentValue(parent, "roughness"))}" aria-label="roughness: 0 exact lines, 3 hasty hand" />
          <output class="mono">${esc(draft.keys.roughness ?? parentValue(parent, "roughness"))}</output>
          <button type="button" class="tc-clear" ${draft.keys.roughness ? "" : "disabled"} aria-label="Reset roughness"><svg class="icon"><use href="#i-close" /></svg></button>
        </div>
      </details>
      <details class="tc-sec" open>
        <summary>Palette</summary>
        <p class="tc-hint">Each role: its colour (outlines, lines, icons) and its soft tint (fills). An empty tint is mixed from the colour and the background.</p>
        ${[...ROLES, ...Object.keys(draft.palette).filter((k) => !k.endsWith("-soft") && !ROLES.includes(k))]
          .map(
            (r) => `<div class="tc-pal">
          <span class="tc-pal-name" title="${esc(PALETTE_ROLES[r] ?? "own colour")}">${esc(r)}</span>
          ${colorRow(r, PALETTE_ROLES[r] ?? "own colour", draft.palette[r] ?? "", pal[r] ?? "", `data-pal="${esc(r)}"`)}
          ${colorRow(`${r}-soft`, "tint for fills", draft.palette[`${r}-soft`] ?? "", pal[`${r}-soft`] ?? "auto", `data-pal="${esc(r)}-soft"`)}
        </div>`,
          )
          .join("")}
      </details>`;
    controls.scrollTop = scroll;
  }

  /** Set (or with "" remove) a key or palette entry from a row's text field. */
  function setRow(row: HTMLElement, value: string) {
    const v = value.trim();
    const key = row.dataset.key;
    const pal = row.dataset.pal;
    if (key) {
      if (v) draft.keys[key] = v;
      else delete draft.keys[key];
    } else if (pal) {
      if (v) draft.palette[pal] = v;
      else delete draft.palette[pal];
    }
    row.classList.toggle("set", !!v);
    const clear = row.querySelector<HTMLButtonElement>(".tc-clear");
    if (clear) clear.disabled = !v;
    const sw = row.querySelector<HTMLElement>(".tc-swatch");
    const text = row.querySelector<HTMLInputElement>(".tc-input");
    if (sw) {
      const shown = v || text?.placeholder || "";
      sw.style.setProperty("--swatch", shown);
      if (parseHex(shown)) sw.querySelector("input")!.value = pickable(shown);
    }
    update();
  }

  controls.addEventListener("input", (e) => {
    const t = e.target as HTMLInputElement;
    const row = t.closest<HTMLElement>(".tc-row");
    if (t.dataset.field === "name") {
      draft.name = t.value.trim();
      return update();
    }
    if (t.dataset.gen) {
      if (t.dataset.gen === "seed" || t.dataset.gen === "seed-text") {
        if (!parseHex(t.value)) return;
        gen.seed = pickable(t.value);
        const other = controls.querySelector<HTMLInputElement>(`[data-gen="${t.dataset.gen === "seed" ? "seed-text" : "seed"}"]`)!;
        other.value = gen.seed;
        controls.querySelector<HTMLElement>(".tc-swatch.big")!.style.setProperty("--swatch", gen.seed);
      } else if (t.dataset.gen === "scale") gen.scale = t.value;
      else if (t.dataset.gen === "status") gen.keepStatus = t.checked;
      return;
    }
    if (!row) return;
    if (t.type === "color") {
      row.querySelector<HTMLInputElement>(".tc-input")!.value = t.value;
      return setRow(row, t.value);
    }
    if (t.type === "range") row.querySelector("output")!.textContent = t.value;
    setRow(row, t.value);
  });

  controls.addEventListener("change", (e) => {
    const t = e.target as HTMLSelectElement;
    if (t.dataset.field === "parent") {
      draft.parent = t.value;
      parent = themePreset(draft.parent);
      renderControls();
      update();
    } else if (t.dataset.gen === "harmony") gen.harmony = t.value as Harmony;
    else if (t.dataset.gen === "status") gen.keepStatus = (t as unknown as HTMLInputElement).checked;
  });

  /** Replace the roles (and their tints) with generated ones; own names and transient stay. */
  function usePalette(p: Record<string, string>) {
    for (const r of ROLES) {
      if (r === "transient") continue;
      delete draft.palette[r];
      delete draft.palette[`${r}-soft`];
    }
    Object.assign(draft.palette, p);
    renderControls();
    update();
  }

  const dark = () => isDarkColor(parseHex(draft.keys.background ?? "") ? draft.keys.background! : (parent?.background ?? "#ffffff"));

  d.addEventListener("click", (e) => {
    const b = (e.target as Element).closest<HTMLElement>("[data-act], [data-view], .tc-clear");
    if (!b) return;
    if (b.classList.contains("tc-clear")) {
      const row = b.closest<HTMLElement>(".tc-row")!;
      const text = row.querySelector<HTMLInputElement>(".tc-input, .tc-range")!;
      if (text.type === "range") {
        text.value = parentValue(parent, "roughness");
        row.querySelector("output")!.textContent = text.value;
      } else text.value = "";
      return setRow(row, "");
    }
    if (b.dataset.view) {
      view = b.dataset.view as typeof view;
      return update();
    }
    switch (b.dataset.act) {
      case "close":
        return d.close();
      case "generate":
        return usePalette(paletteFromColor(gen.seed, gen.harmony, dark(), gen.keepStatus));
      case "scale": {
        const colors = parseColorList(gen.scale);
        if (colors.length < 3) return host.toast("Paste at least 3 hex colours (#rrggbb)", "error");
        usePalette(paletteFromScale(colors, dark(), gen.keepStatus));
        return host.toast(`Palette from ${colors.length} colours`);
      }
      case "copy":
        void navigator.clipboard?.writeText(themeSource(draft)).then(() => host.toast("Theme source copied"));
        return;
      case "apply": {
        const problem = nameProblem(draft.name, builtIn);
        if (problem) return update();
        // The source may have changed while the dialog was open: edit its current theme.
        const now = host.doc();
        const current = parse(now).ast?.body.find((s): s is ThemeDecl => s.kind === "theme") ?? null;
        if (host.apply(themeEdits(now, current, draft))) host.toast(`Theme ${draft.name} (based on ${draft.parent}) is in the source`);
        return d.close();
      }
    }
  });

  // ---------------------------------------------------------------- preview

  let timer = 0;
  function update() {
    clearTimeout(timer);
    timer = window.setTimeout(paint, 60);
  }

  function paint() {
    const problem = nameProblem(draft.name, builtIn);
    $<HTMLElement>(".tc-problem").textContent = problem ? `Name: ${problem}` : "";
    $<HTMLButtonElement>('[data-act="apply"]').disabled = !!problem;
    $<HTMLElement>(".tc-code").textContent = themeSource(draft);
    // Render with a valid name, so a name being typed doesn't blank the preview.
    const shown = problem ? { ...draft, name: "preview_theme" } : draft;
    const withTheme = (text: string) => {
      const dcl = parse(text).ast?.body.find((s): s is ThemeDecl => s.kind === "theme") ?? null;
      return render(applyEdits(text, themeEdits(text, dcl, shown)));
    };
    let r = view === "diagram" ? withTheme(host.doc()) : null;
    const fallback = view === "diagram" && !r?.svg;
    if (!r?.svg) r = withTheme(SAMPLE);
    $<HTMLElement>(".tc-note").textContent = fallback ? "The diagram has errors: showing the sample" : "";
    for (const b of d.querySelectorAll<HTMLElement>("[data-view]")) b.setAttribute("aria-checked", String(b.dataset.view === view));
    const canvas = $<HTMLElement>(".tc-canvas");
    canvas.innerHTML = r.svg ?? "";
    canvas.style.background = r.theme?.background ?? "";
    const pal = r.theme?.palette ?? {};
    const strip = $<HTMLElement>(".tc-strip");
    strip.style.background = r.theme?.background ?? "";
    strip.innerHTML = Object.keys(pal)
      .filter((k) => !k.endsWith("-soft"))
      .map((k) => `<span class="tc-chip" title="${esc(`${k}: ${pal[k]} · ${k}-soft: ${pal[`${k}-soft`] ?? ""}`)}" style="background:${esc(pal[`${k}-soft`] ?? pal[k]!)};border-color:${esc(pal[k]!)};color:${esc(r!.theme?.styles.agent.color ?? "#000")}"><i style="background:${esc(pal[k]!)}"></i>${esc(k)}</span>`)
      .join("");
  }

  renderControls();
  d.showModal();
  paint();
  d.addEventListener("close", () => {
    clearTimeout(timer);
    d.remove();
    if (dialog === d) dialog = null;
  });
}
