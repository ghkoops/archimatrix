import { describe, expect, it } from "vitest";
import { dedent, render, version } from "../src/browser.js";

describe("browser bundle entry", () => {
  it("removes HTML indentation and blank edge lines", () => {
    expect(dedent("\n    diagram fmc-block\n      agent a\n\n    agent b\n  ")).toBe("diagram fmc-block\n  agent a\n\nagent b\n");
  });

  it("re-exports the renderer and has a version", () => {
    expect(render(dedent("\n  diagram fmc-block\n  agent a\n")).svg).toContain("<svg");
    expect(typeof version).toBe("string");
  });
});
