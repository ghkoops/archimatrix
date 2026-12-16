import { describe, expect, it } from "vitest";
import { compile, render } from "../src/index.js";
import { iconNames, lucideIcon } from "../src/icons.js";
import { complete, filter } from "../web/src/complete.js";

const block = (attrs: string, kind = "agent") => `diagram fmc-block\nlayout {\n  a\n}\n${kind} a "Web Server" { ${attrs} }\n`;
const messages = (src: string) => compile(src).diagnostics.map((d) => d.message);
/** The nested icon SVG's x, y, size. */
const iconAt = (svg: string) => {
  const m = /<svg x="([\d.]+)" y="([\d.]+)" width="([\d.]+)"[^>]*class="am-icon"/.exec(svg);
  return m ? { x: Number(m[1]), y: Number(m[2]), size: Number(m[3]) } : null;
};
const textY = (svg: string) => Number(/<g data-id="a"[\s\S]*?<tspan x="[\d.]+" y="([\d.]+)"/.exec(svg)![1]);

describe("icons and pictures in nodes", () => {
  it("looks up Lucide icons by kebab or Pascal name", () => {
    expect(lucideIcon("hard-drive")).not.toBeNull();
    expect(lucideIcon("HardDrive")).toBe(lucideIcon("hard-drive"));
    expect(lucideIcon("no-such-icon")).toBeNull();
    expect(iconNames()).toContain("database");
  });

  it("draws an icon above the label by default; the label moves down and the box grows", () => {
    const plain = compile(block("")).layout!.boxes.get("a")!;
    const { layout } = compile(block("icon: server"));
    const box = layout!.boxes.get("a")!;
    expect(box.h).toBeGreaterThanOrEqual(plain.h);
    const svg = render(block("icon: server")).svg!;
    const icon = iconAt(svg)!;
    expect(icon.size).toBe(24);
    expect(icon.x + icon.size / 2).toBeCloseTo(box.x + box.w / 2, 1);
    // The text sits below the icon.
    expect(textY(svg)).toBeGreaterThan(icon.y + icon.size);
    expect(textY(svg)).toBeGreaterThan(textY(render(block("")).svg!));
    expect(svg).toContain('stroke="#1f2328"'); // node stroke color by default
  });

  it("places it beside the label, or at a spot inside the node", () => {
    const left = render(block("icon: server; icon-position: left; icon-size: 20")).svg!;
    const box = compile(block("icon: server; icon-position: left")).layout!.boxes.get("a")!;
    const l = iconAt(left)!;
    expect(l.size).toBe(20);
    expect(l.x).toBeGreaterThan(box.x);
    expect(l.x + l.size).toBeLessThan(box.x + box.w / 2);
    const corner = render(block("icon: server; icon-position: bottom right; icon-color: #0969da")).svg!;
    const c = iconAt(corner)!;
    const b = compile(block("icon: server; icon-position: bottom right")).layout!.boxes.get("a")!;
    expect(c.x + c.size).toBeCloseTo(b.x + b.w - 8, 1);
    expect(c.y + c.size).toBeCloseTo(b.y + b.h - 8, 1);
    expect(corner).toContain('stroke="#0969da"');
    expect(messages(block("icon: server; icon-position: left top"))).toEqual([]);
    expect(messages(block("icon: server; icon-position: sideways"))).toEqual([expect.stringContaining('Invalid icon-position "sideways"')]);
  });

  it("warns about unknown icons, with suggestions", () => {
    expect(messages(block("icon: databse"))).toEqual([expect.stringMatching(/Unknown icon "databse".*did you mean database/)]);
    expect(render(block("icon: databse")).svg).not.toContain("am-icon");
  });

  it("draws pictures; resolveImage can rewrite or drop them", () => {
    const src = block('image: "https://example.com/logo.png"; icon-size: 40');
    expect(render(src).svg).toMatch(/<image href="https:\/\/example.com\/logo.png" x="[\d.]+" y="[\d.]+" width="40" height="40"/);
    expect(render(src, { resolveImage: () => "data:image/png;base64,AAAA" }).svg).toContain('href="data:image/png;base64,AAAA"');
    expect(render(src, { resolveImage: () => null }).svg).not.toContain("<image");
    expect(messages(block('icon: server; image: "x.png"'))).toEqual([expect.stringContaining("only the picture is drawn")]);
  });

  it("works in the other diagram types; not on small symbols or edges", () => {
    const state = `diagram fmc-state\nstate s "Idle" { start: true; shape: circle; icon: pause }\n`;
    expect(messages(state)).toEqual([]);
    expect(iconAt(render(state).svg!)).not.toBeNull();
    const er = `diagram fmc-er\nentity e "Customer" { icon: users }\n`;
    expect(iconAt(render(er).svg!)).not.toBeNull();
    const petri = `diagram fmc-petri\nlayout {\n  p t\n}\nplace p { icon: x }\ntransition t "go" { icon: play }\np -> t\n`;
    expect(messages(petri)).toEqual([expect.stringContaining("not drawn on places")]);
    const shape = `diagram fmc-block\nlayout {\n  s s\n  s .\n}\nstorage s { icon: database }\n`;
    expect(messages(shape)).toEqual([expect.stringContaining("non-rectangular")]);
    const edge = `diagram fmc-block\nagent a\nstorage s\na -> s { icon: x }\n`;
    expect(messages(edge)).toEqual([expect.stringContaining('"icon" has no effect on edges')]);
  });

  it("is proposed by the autocompletion, icon names searchable", () => {
    const text = 'diagram fmc-block\nagent a { icon: datab }\n';
    const pos = text.indexOf("datab") + 5;
    const r = complete(text, pos)!;
    expect(filter(r.items, r.query).map((i) => i.label)).toContain("database");
  });
});
