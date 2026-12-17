import { describe, expect, it } from "vitest";
import { render } from "../src/index.js";

/** Points of each edge's path, by edge index. */
function paths(svg: string): Map<number, { x: number; y: number }[]> {
  const out = new Map<number, { x: number; y: number }[]>();
  for (const m of svg.matchAll(/<g data-edge="(\d+)"[^>]*>.*?<path[^>]* d="([^"]+)"/g)) {
    // M/L points and the end points of rounded corners (Q cx cy x y).
    const pts = [...m[2]!.matchAll(/(?:[ML] ?|Q ?-?[\d.]+ -?[\d.]+ )(-?[\d.]+) (-?[\d.]+)/g)].map((p) => ({ x: Number(p[1]), y: Number(p[2]) }));
    out.set(Number(m[1]), pts);
  }
  return out;
}
/** y of the horizontal segments of a path. */
const horizontals = (pts: { x: number; y: number }[]) => pts.slice(1).flatMap((q, i) => (Math.abs(q.y - pts[i]!.y) < 0.5 && Math.abs(q.x - pts[i]!.x) > 0.5 ? [q.y] : []));
const verticals = (pts: { x: number; y: number }[]) => pts.slice(1).flatMap((q, i) => (Math.abs(q.x - pts[i]!.x) < 0.5 && Math.abs(q.y - pts[i]!.y) > 0.5 ? [q.x] : []));

const FAN = (rule: string, extra = "") => `diagram fmc-petri "F"
layout {
  ready  .   .   .
  t1     .   .   .
  .      t2  .   .
  .      .   t3  .
  .      .   .   t4
}
place ready marked
transition t1 "T1"
transition t2 "T2"
transition t3 "T3"
transition t4 "T4"
ready.bottom -> t1.top
ready.bottom -> t2.top .fan${extra}
ready.bottom -> t3.top .fan
ready.bottom -> t4.top .fan
style .fan { ${rule} }
`;

describe("route-y / route-x", () => {
  it("follows a named edge's bend, not the stub out of its port", () => {
    const { svg, diagnostics } = render(`diagram fmc-petri "B"
layout {
  .  .  a  .  b
  .  .  .  .  .
  c  .  .  .  d
}
transition a "A"
place b
transition c "C"
place d
a.bottom -> b.left #bend
c.bottom -> d.left { route-x: bend }
`);
    expect(diagnostics).toEqual([]);
    const p = paths(svg!);
    // The longest vertical part of each path: the bend (the stub below the port is short).
    const bend = (pts: { x: number; y: number }[]) => {
      const v = pts.slice(1).flatMap((q, i) => (Math.abs(q.x - pts[i]!.x) < 0.5 ? [{ x: q.x, len: Math.abs(q.y - pts[i]!.y) }] : []));
      return v.sort((m, n) => n.len - m.len)[0]!.x;
    };
    const stub = p.get(0)![0]!.x;
    expect(bend(p.get(0)!)).not.toBeCloseTo(stub, 0);
    expect(bend(p.get(1)!)).toBeCloseTo(bend(p.get(0)!), 0);
  });

  it("runs the horizontal parts in the gap between two nodes, on one shared line", () => {
    const { svg, diagnostics } = render(FAN("route-y: t1 t2"));
    expect(diagnostics).toEqual([]);
    const p = paths(svg!);
    const box = (id: string) => {
      const m = new RegExp(`<g data-id="${id}"[^>]*><rect x="([\\d.]+)" y="([\\d.]+)" width="([\\d.]+)" height="([\\d.]+)"`).exec(svg!)!;
      return { y: Number(m[2]), h: Number(m[4]) };
    };
    const gap = (box("t1").y + box("t1").h + box("t2").y) / 2;
    for (const i of [1, 2, 3]) expect(horizontals(p.get(i)!)).toContain(gap);
    // A fan: the three paths start the same way.
    expect(p.get(2)!.slice(0, 3)).toEqual(p.get(1)!.slice(0, 3));
  });

  it("takes a node's side, and another edge's line", () => {
    const side = render(FAN("route-y: ready middle"));
    expect(side.diagnostics).toEqual([]);
    const ready = /<g data-id="ready"[^>]*><circle cx="[\d.]+" cy="([\d.]+)"/.exec(side.svg!)!;
    for (const i of [1, 2, 3]) expect(horizontals(paths(side.svg!).get(i)!)).toContain(Number(ready[1]));
    const follow = render(FAN("route-y: lead", " #lead { route-y: t1 t2 }").replace("ready.bottom -> t2.top .fan #lead", "ready.bottom -> t2.top #lead"));
    expect(follow.diagnostics).toEqual([]);
    const p = paths(follow.svg!);
    const lead = horizontals(p.get(1)!)[0]!;
    for (const i of [2, 3]) expect(horizontals(p.get(i)!)).toContain(lead);
  });

  it("follows a straight edge from the shared end: the fan branches off right away", () => {
    // A tall transition beside t1 makes its row (and so the lead) long.
    const src = FAN("route-y: lead")
      .replace("ready.bottom -> t1.top", "ready.bottom -> t1.top #lead")
      .replace("  t1     .   .   .", "  t1     .   .   big")
      .replace('transition t1 "T1"', 'transition t1 "T1"\ntransition big "1\\n2\\n3\\n4\\n5\\n6\\n7\\n8\\n9\\n10"');
    const { svg, diagnostics } = render(src);
    expect(diagnostics).toEqual([]);
    const p = paths(svg!);
    const lead = p.get(0)!;
    expect(horizontals(lead)).toEqual([]);
    // One shared line in the first gap below `ready` (where the lead starts), not halfway down.
    const y = horizontals(p.get(1)!)[0]!;
    expect(y).toBeGreaterThan(lead[0]!.y);
    expect(y).toBeLessThan((lead[0]!.y + lead[lead.length - 1]!.y) / 2);
    for (const i of [2, 3]) expect(horizontals(p.get(i)!)).toContain(y);
    expect(p.get(1)![0]!.x).toBe(lead[0]!.x);
  });

  it("route-x picks the vertical part", () => {
    const src = `diagram fmc-petri "X"
layout {
  a  .  .
  .  .  t
  .  m  .
}
place a
transition t "T"
place m
a.right -> t.left { route-x: m center }
`;
    const { svg, diagnostics } = render(src);
    expect(diagnostics).toEqual([]);
    const m = /<g data-id="m"[^>]*><circle cx="([\d.]+)"/.exec(svg!)!;
    expect(verticals(paths(svg!).get(0)!)).toContain(Number(m[1]));
  });

  it("reports bad references", () => {
    const msgs = (rule: string) => render(FAN(rule)).diagnostics.map((d) => d.message);
    expect(msgs("route-y: nope")[0]).toMatch(/Unknown id "nope" in route-y/);
    expect(msgs("route-y: t1 left")[0]).toMatch(/"left" in route-y is neither a node nor one of top, bottom, middle \("left" is a side for route-x\)/);
    expect(msgs("route-y: t1 t1")[0]).toMatch(/two different nodes/);
    const cyc = render(`diagram fmc-petri "C"\nplace p\ntransition t1\ntransition t2\np -> t1 #a { route-y: b }\np -> t2 #b { route-y: a }\n`);
    expect(cyc.diagnostics.map((d) => d.message).some((m) => /Circular route-y/.test(m))).toBe(true);
    const onNode = render(`diagram fmc-petri "N"\nplace p { route-y: p }\n`);
    expect(onNode.diagnostics.map((d) => d.message)).toContain(`"route-y" only applies to edges`);
  });
});
