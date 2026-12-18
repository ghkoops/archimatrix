import { describe, expect, it } from "vitest";
import { EDITOR_URL, dedent, editorLink, render, version } from "../src/browser.js";

describe("browser bundle entry", () => {
  it("removes HTML indentation and blank edge lines", () => {
    expect(dedent("\n    diagram fmc-block\n      agent a\n\n    agent b\n  ")).toBe("diagram fmc-block\n  agent a\n\nagent b\n");
  });

  it("re-exports the renderer and has a version", () => {
    expect(render(dedent("\n  diagram fmc-block\n  agent a\n")).svg).toContain("<svg");
    expect(typeof version).toBe("string");
  });
});

describe("editor link", () => {
  const decode = async (url: string) => {
    const hash = new URLSearchParams(new URL(url).hash.slice(1));
    const bytes = (b64: string) => Uint8Array.from(atob(b64.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    const packed = hash.get("source");
    if (packed) return new Response(new Blob([bytes(packed)]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text();
    return new TextDecoder().decode(bytes(hash.get("text")!));
  };

  it("opens the hosted editor with the compressed source in the hash", async () => {
    const source = 'diagram fmc-block "Ünïcode → ok"\nagent a "A/B+C"\n';
    const url = await editorLink(source);
    expect(url.startsWith(`${EDITOR_URL}#source=`)).toBe(true);
    expect(url).not.toMatch(/#source=.*[+/=]/);
    expect(await decode(url)).toBe(source);
  });

  it("uses another editor URL, replacing its hash", async () => {
    const url = await editorLink("diagram fmc-block\n", "http://localhost:8181/#spec");
    expect(url.startsWith("http://localhost:8181/#source=")).toBe(true);
    expect(await decode(url)).toBe("diagram fmc-block\n");
  });
});

describe("background option", () => {
  const src = "diagram fmc-block\nagent a\n";
  it("leaves the canvas out for transparent, and sets another colour", () => {
    expect(render(src).svg).toMatch(/<rect width="100%" height="100%" fill="#ffffff"\/>/);
    expect(render(src, { background: "transparent" }).svg).not.toMatch(/height="100%"/);
    expect(render(src, { background: "none" }).svg).not.toMatch(/height="100%"/);
    expect(render(src, { themeName: "dark", background: "#123456" }).svg).toMatch(/height="100%" fill="#123456"/);
  });
});
