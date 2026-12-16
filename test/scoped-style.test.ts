import { describe, expect, it } from "vitest";
import { buildModel, format, layoutModel, parse, render } from "../src/index.js";

const src = `diagram fmc-petri "S"
layout {
  a  p
  b  sub
  c  .
}
style transition { fill: #eeeeee }
lane user "User" {
  style transition { min-width: b; min-height: b }
  transition a "A"
  transition b "Change a Game Server"
  transition c "C" { min-width: default; fill: default }
}
lane be "Backend" {
  place p
  [sub "Sub" { [t "T"] }]
}
`;

describe("scoped styles and default", () => {
  const { model } = buildModel(parse(src).ast!);
  const l = layoutModel(model);

  it("a style inside a block applies only inside it", () => {
    expect(l.boxes.get("a")!.w).toBeCloseTo(l.boxes.get("b")!.w);
    expect(l.boxes.get("a")!.h).toBeCloseTo(l.boxes.get("b")!.h);
    expect(l.boxes.get("t")!.w).toBeLessThan(l.boxes.get("b")!.w);
  });

  it("<key>: default drops the earlier values of that key", () => {
    expect(l.boxes.get("c")!.w).toBeLessThan(l.boxes.get("b")!.w);
    expect(l.boxes.get("c")!.h).toBeCloseTo(l.boxes.get("b")!.h);
    expect(l.styles.get("c")!.fill).toBe("#ffffff");
    expect(l.styles.get("t")!.fill).toBe("#eeeeee");
  });

  it("inner scope wins over global; no diagnostics; formatter keeps it", () => {
    const r = render(src.replace('style transition { min-width: b; min-height: b }', 'style transition { min-width: b; min-height: b; fill: #ff0000 }'));
    expect(r.diagnostics).toEqual([]);
    expect(r.svg).toMatch(/data-id="a" class="am-transition"><rect[^>]*fill="#ff0000"/);
    expect(r.svg).toMatch(/data-id="t" class="am-transition"><rect[^>]*fill="#eeeeee"/);
    expect(format(src).text).toBe(src);
  });
});
