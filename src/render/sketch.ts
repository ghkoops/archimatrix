/**
 * Hand-drawn look (the theme's `roughness`): redraws the outline of every shape in a finished SVG
 * as wobbly pen strokes, in the manner of rough.js. A straight side becomes a slightly bowed
 * curve whose ends miss the corners a little, drawn twice; curves and circles get a slow wobble
 * and circles don't quite close. Fills stay solid and exact, and text is left alone.
 *
 * Deterministic: the randomness is seeded from each element's own markup, so the same diagram
 * always looks the same, and moving one node doesn't redraw the others.
 */

type P = { x: number; y: number };
type Stroke = { kind: "line"; a: P; b: P } | { kind: "curve"; pts: P[]; closed: boolean };

const SHAPE = /<(rect|line|path|circle|ellipse|polygon|polyline)\b([^>]*?)\/>/g;
const GEOMETRY = new Set(["x", "y", "width", "height", "rx", "ry", "x1", "y1", "x2", "y2", "cx", "cy", "r", "d", "points"]);
const STROKE_ONLY = new Set(["stroke", "stroke-width", "stroke-dasharray", "stroke-linecap", "stroke-linejoin", "stroke-opacity"]);

/**
 * Redraw the outlines in `markup` (the drawing inside the root <svg>) by hand; `roughness` 0
 * changes nothing, 1 is a steady hand, 3 a hasty one.
 */
export function sketchSvg(markup: string, roughness: number): string {
  if (!(roughness > 0)) return markup;
  // Nested <svg> (icons) are drawn in their own units: left as they are.
  return markup
    .split(/(<svg\b[\s\S]*?<\/svg>)/g)
    .map((part, i) => (i % 2 === 1 ? part : part.replace(SHAPE, (el, tag: string, body: string) => sketchElement(el, tag, body, roughness))))
    .join("");
}

function sketchElement(el: string, tag: string, body: string, roughness: number): string {
  const a = parseAttrs(body);
  const stroke = a.get("stroke");
  if (!stroke || stroke === "none" || stroke === "transparent" || a.get("width") === "100%") return el;
  const strokes = shapeStrokes(tag, a);
  if (!strokes || !strokes.length) return el;

  const rand = random(hash(el));
  const size = extent(strokes);
  // Small shapes (arrowheads, little circles) shake less.
  const r = roughness * Math.min(1, Math.max(0.25, size / 40));
  const dashed = a.has("stroke-dasharray");
  const passes = dashed ? 1 : 2;
  let d = "";
  for (let pass = 0; pass < passes; pass++) {
    for (const s of strokes) d += s.kind === "line" ? roughLine(s.a, s.b, r, rand, pass) : roughCurve(s.pts, s.closed, r, rand);
  }

  const rest = [...a].filter(([k]) => !GEOMETRY.has(k));
  const fill = a.get("fill") ?? (tag === "line" || tag === "polyline" ? "none" : "#000000");
  let out = "";
  if (fill !== "none" && a.get("fill-opacity") !== "0") {
    // The fill, exact, without its outline.
    out += `<${tag}${[...a].filter(([k]) => !STROKE_ONLY.has(k)).map(attr).join("")} stroke="none"/>`;
  }
  const keep = rest
    .filter(([k]) => k !== "fill" && k !== "fill-rule" && k !== "fill-opacity" && k !== "stroke-linecap" && k !== "stroke-linejoin")
    // Two passes of a thinner pen read like one hand-drawn line of the original width.
    .map(([k, v]): [string, string] => (k === "stroke-width" && passes === 2 ? [k, f(Number(v) * 0.8)] : [k, v]));
  if (passes === 2 && !a.has("stroke-width")) keep.push(["stroke-width", "0.8"]);
  out += `<path d="${d.trim()}"${keep.map(attr).join("")} fill="none" stroke-linecap="round" stroke-linejoin="round"/>`;
  return out;
}

// ------------------------------------------------------------------ geometry

function shapeStrokes(tag: string, a: Map<string, string>): Stroke[] | null {
  const n = (k: string, d = 0) => {
    const v = Number.parseFloat(a.get(k) ?? "");
    return Number.isFinite(v) ? v : d;
  };
  switch (tag) {
    case "line":
      return [{ kind: "line", a: { x: n("x1"), y: n("y1") }, b: { x: n("x2"), y: n("y2") } }];
    case "rect": {
      const x = n("x");
      const y = n("y");
      const w = n("width");
      const h = n("height");
      if (w <= 0 || h <= 0) return null;
      const rx = Math.min(n("rx", n("ry")), w / 2, h / 2);
      if (rx <= 0.5) return polygon([{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }], true);
      const arc = (cx: number, cy: number, from: number): Stroke => ({ kind: "curve", pts: sampleArc(cx, cy, rx, rx, from, from + Math.PI / 2, 6), closed: false });
      return [
        { kind: "line", a: { x: x + rx, y }, b: { x: x + w - rx, y } },
        arc(x + w - rx, y + rx, -Math.PI / 2),
        { kind: "line", a: { x: x + w, y: y + rx }, b: { x: x + w, y: y + h - rx } },
        arc(x + w - rx, y + h - rx, 0),
        { kind: "line", a: { x: x + w - rx, y: y + h }, b: { x: x + rx, y: y + h } },
        arc(x + rx, y + h - rx, Math.PI / 2),
        { kind: "line", a: { x, y: y + h - rx }, b: { x, y: y + rx } },
        arc(x + rx, y + rx, Math.PI),
      ];
    }
    case "circle":
    case "ellipse": {
      const rx = tag === "circle" ? n("r") : n("rx");
      const ry = tag === "circle" ? n("r") : n("ry");
      if (rx <= 0 || ry <= 0) return null;
      return [{ kind: "curve", pts: sampleArc(n("cx"), n("cy"), rx, ry, 0, 2 * Math.PI, Math.max(16, Math.round((rx + ry) / 3))), closed: true }];
    }
    case "polygon":
    case "polyline": {
      const nums = (a.get("points") ?? "").trim().split(/[\s,]+/).map(Number);
      const pts: P[] = [];
      for (let i = 0; i + 1 < nums.length; i += 2) pts.push({ x: nums[i]!, y: nums[i + 1]! });
      return pts.length > 1 ? polygon(pts, tag === "polygon") : null;
    }
    case "path":
      return pathStrokes(a.get("d") ?? "");
  }
  return null;
}

function polygon(pts: P[], closed: boolean): Stroke[] {
  const out: Stroke[] = [];
  for (let i = 0; i + 1 < pts.length; i++) out.push({ kind: "line", a: pts[i]!, b: pts[i + 1]! });
  if (closed) out.push({ kind: "line", a: pts[pts.length - 1]!, b: pts[0]! });
  return out;
}

function sampleArc(cx: number, cy: number, rx: number, ry: number, from: number, to: number, steps: number): P[] {
  const pts: P[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = from + ((to - from) * i) / steps;
    pts.push({ x: cx + rx * Math.cos(t), y: cy + ry * Math.sin(t) });
  }
  return pts;
}

/** Path data as strokes: straight commands become lines, curves and arcs sampled point lists. */
function pathStrokes(d: string): Stroke[] {
  const tokens = d.match(/[A-Za-z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g) ?? [];
  const out: Stroke[] = [];
  let i = 0;
  let cmd = "";
  let cur: P = { x: 0, y: 0 };
  let start: P = { x: 0, y: 0 };
  const num = () => Number(tokens[i++]);
  const isNum = () => i < tokens.length && !/^[A-Za-z]$/.test(tokens[i]!);
  const line = (b: P) => {
    if (Math.hypot(b.x - cur.x, b.y - cur.y) > 0.01) out.push({ kind: "line", a: cur, b });
    cur = b;
  };
  const curve = (pts: P[]) => {
    out.push({ kind: "curve", pts: [cur, ...pts], closed: false });
    cur = pts[pts.length - 1]!;
  };
  while (i < tokens.length) {
    if (!isNum()) cmd = tokens[i++]!;
    const rel = cmd === cmd.toLowerCase();
    const ox = rel ? cur.x : 0;
    const oy = rel ? cur.y : 0;
    switch (cmd.toUpperCase()) {
      case "M":
        cur = start = { x: ox + num(), y: oy + num() };
        cmd = rel ? "l" : "L"; // more pairs after M are lines
        break;
      case "L":
        line({ x: ox + num(), y: oy + num() });
        break;
      case "H":
        line({ x: ox + num(), y: cur.y });
        break;
      case "V":
        line({ x: cur.x, y: oy + num() });
        break;
      case "Q": {
        const c = { x: ox + num(), y: oy + num() };
        const e = { x: ox + num(), y: oy + num() };
        const p0 = cur;
        curve(Array.from({ length: 6 }, (_, k) => bezier2(p0, c, e, (k + 1) / 6)));
        break;
      }
      case "C": {
        const c1 = { x: ox + num(), y: oy + num() };
        const c2 = { x: ox + num(), y: oy + num() };
        const e = { x: ox + num(), y: oy + num() };
        const p0 = cur;
        curve(Array.from({ length: 10 }, (_, k) => bezier3(p0, c1, c2, e, (k + 1) / 10)));
        break;
      }
      case "A": {
        const rx = num();
        const ry = num();
        const rot = num();
        const large = num();
        const sweep = num();
        const e = { x: ox + num(), y: oy + num() };
        curve(arcPoints(cur, e, rx, ry, rot, large, sweep));
        break;
      }
      case "Z":
        line(start);
        break;
      default:
        return out; // unknown command: stop rather than guess
    }
  }
  return out;
}

const bezier2 = (a: P, c: P, b: P, t: number): P => ({
  x: (1 - t) ** 2 * a.x + 2 * (1 - t) * t * c.x + t * t * b.x,
  y: (1 - t) ** 2 * a.y + 2 * (1 - t) * t * c.y + t * t * b.y,
});
const bezier3 = (a: P, c1: P, c2: P, b: P, t: number): P => ({
  x: (1 - t) ** 3 * a.x + 3 * (1 - t) ** 2 * t * c1.x + 3 * (1 - t) * t * t * c2.x + t ** 3 * b.x,
  y: (1 - t) ** 3 * a.y + 3 * (1 - t) ** 2 * t * c1.y + 3 * (1 - t) * t * t * c2.y + t ** 3 * b.y,
});

/** Points along an SVG arc (endpoint form → centre form, SVG spec F.6.5). */
function arcPoints(p0: P, p1: P, rx: number, ry: number, rotDeg: number, large: number, sweep: number): P[] {
  rx = Math.abs(rx);
  ry = Math.abs(ry);
  if (!rx || !ry) return [p1];
  const phi = (rotDeg * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const dx = (p0.x - p1.x) / 2;
  const dy = (p0.y - p1.y) / 2;
  const x1 = cos * dx + sin * dy;
  const y1 = -sin * dx + cos * dy;
  const l = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
  if (l > 1) {
    rx *= Math.sqrt(l);
    ry *= Math.sqrt(l);
  }
  const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
  const den = rx * rx * y1 * y1 + ry * ry * x1 * x1;
  const k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, num / den));
  const cx1 = (k * rx * y1) / ry;
  const cy1 = (-k * ry * x1) / rx;
  const cx = cos * cx1 - sin * cy1 + (p0.x + p1.x) / 2;
  const cy = sin * cx1 + cos * cy1 + (p0.y + p1.y) / 2;
  const ang = (ux: number, uy: number, vx: number, vy: number) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const t1 = ang(1, 0, (x1 - cx1) / rx, (y1 - cy1) / ry);
  let dt = ang((x1 - cx1) / rx, (y1 - cy1) / ry, (-x1 - cx1) / rx, (-y1 - cy1) / ry);
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  if (sweep && dt < 0) dt += 2 * Math.PI;
  const steps = Math.max(4, Math.ceil(Math.abs(dt) / (Math.PI / 12)));
  const pts: P[] = [];
  for (let s = 1; s <= steps; s++) {
    const t = t1 + (dt * s) / steps;
    const ex = rx * Math.cos(t);
    const ey = ry * Math.sin(t);
    pts.push({ x: cos * ex - sin * ey + cx, y: sin * ex + cos * ey + cy });
  }
  pts[pts.length - 1] = p1;
  return pts;
}

function extent(strokes: Stroke[]): number {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of strokes) {
    for (const p of s.kind === "line" ? [s.a, s.b] : s.pts) {
      x0 = Math.min(x0, p.x);
      y0 = Math.min(y0, p.y);
      x1 = Math.max(x1, p.x);
      y1 = Math.max(y1, p.y);
    }
  }
  return Math.max(x1 - x0, y1 - y0);
}

// ------------------------------------------------------------------ pen strokes

const f = (v: number) => String(Math.round(v * 100) / 100);
const pt = (p: P) => `${f(p.x)} ${f(p.y)}`;

/**
 * One straight pen stroke from a to b: a cubic curve with its ends shifted a little and a slight
 * bow in the middle. The second pass shakes less, so the two lines stay close.
 */
function roughLine(a: P, b: P, r: number, rand: () => number, pass: number): string {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len < 0.5) return "";
  const k = pass === 0 ? 1 : 0.9;
  const off = Math.min(2 * r, len / 8) * k;
  const j = (s = off) => (rand() * 2 - 1) * s;
  const ux = (b.x - a.x) / len;
  const uy = (b.y - a.y) / len;
  // Bow: up to ~2% of the length, at most a few pixels.
  const bow = (rand() * 2 - 1) * Math.min(len * 0.02 * r, 4 * r) * k;
  const nx = -uy * bow;
  const ny = ux * bow;
  // Ends: a little past or short of the corner along the line, a little off it across.
  const over = Math.min(2.2 * r, len / 10);
  const s = { x: a.x - ux * rand() * over * k + j(off * 0.7), y: a.y - uy * rand() * over * k + j(off * 0.7) };
  const e = { x: b.x + ux * rand() * over * k + j(off * 0.7), y: b.y + uy * rand() * over * k + j(off * 0.7) };
  const t1 = 0.25 + rand() * 0.15;
  const t2 = 0.6 + rand() * 0.15;
  const c1 = { x: a.x + (b.x - a.x) * t1 + nx + j(), y: a.y + (b.y - a.y) * t1 + ny + j() };
  const c2 = { x: a.x + (b.x - a.x) * t2 + nx + j(), y: a.y + (b.y - a.y) * t2 + ny + j() };
  return ` M${pt(s)} C${pt(c1)} ${pt(c2)} ${pt(e)}`;
}

/**
 * A curved pen stroke through `pts`: each point pushed sideways by a slow wobble, drawn as a smooth
 * curve. Closed curves (circles) start at a random point and run on a little past it.
 */
function roughCurve(pts: P[], closed: boolean, r: number, rand: () => number): string {
  if (pts.length < 2) return "";
  let list = pts;
  if (closed) {
    const ring = pts.slice(0, -1);
    const s = Math.floor(rand() * ring.length);
    const extra = 1 + Math.floor(rand() * Math.max(1, ring.length / 8));
    list = Array.from({ length: ring.length + extra + 1 }, (_, i) => ring[(s + i) % ring.length]!);
  }
  const phase = rand() * Math.PI * 2;
  const phase2 = rand() * Math.PI * 2;
  const amp = 1.5 * r;
  const n = list.length;
  const out: P[] = list.map((p, i) => {
    const prev = list[Math.max(0, i - 1)]!;
    const next = list[Math.min(n - 1, i + 1)]!;
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const l = Math.hypot(dx, dy) || 1;
    const t = i / (n - 1);
    // Open curves keep their ends in place (they meet lines or other curves).
    const fade = closed ? 1 : Math.sin(Math.PI * t);
    const w = amp * fade * (0.6 * Math.sin(phase + t * Math.PI * 2) + 0.4 * Math.sin(phase2 + t * Math.PI * 5));
    return { x: p.x + (-dy / l) * w, y: p.y + (dx / l) * w };
  });
  // Catmull-Rom through the points, as cubic Béziers.
  let d = ` M${pt(out[0]!)}`;
  for (let i = 0; i + 1 < n; i++) {
    const p0 = out[Math.max(0, i - 1)]!;
    const p1 = out[i]!;
    const p2 = out[i + 1]!;
    const p3 = out[Math.min(n - 1, i + 2)]!;
    const c1 = { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 };
    const c2 = { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 };
    d += ` C${pt(c1)} ${pt(c2)} ${pt(p2)}`;
  }
  return d;
}

// ------------------------------------------------------------------ helpers

function parseAttrs(body: string): Map<string, string> {
  const m = new Map<string, string>();
  for (const a of body.matchAll(/([\w:-]+)="([^"]*)"/g)) m.set(a[1]!, a[2]!);
  return m;
}

const attr = ([k, v]: [string, string]) => ` ${k}="${v}"`;

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** mulberry32: a small seeded random generator. */
function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
