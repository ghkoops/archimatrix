import { describe, expect, it } from "vitest";
import { outputSize, renderSvg } from "../src/index.js";
import { renderPng } from "../src/png.js";

const src = `diagram fmc-block\nlayout {\n  a b\n}\nagent a\nstorage b\na -> b\n`;

describe("output size and PNG", () => {
  it("computes the output size, keeping the aspect ratio", () => {
    expect(outputSize(400, 200)).toEqual({ width: 400, height: 200 });
    expect(outputSize(400, 200, { scale: 2 })).toEqual({ width: 800, height: 400 });
    expect(outputSize(400, 200, { width: 1000 })).toEqual({ width: 1000, height: 500 });
    expect(outputSize(400, 200, { height: 100 })).toEqual({ width: 200, height: 100 });
    // Both: fit inside.
    expect(outputSize(400, 200, { width: 300, height: 300 })).toEqual({ width: 300, height: 150 });
  });

  it("sizes the SVG without changing the drawing", () => {
    const natural = renderSvg(src);
    const big = renderSvg(src, { scale: 2 });
    const viewBox = (svg: string) => /viewBox="([^"]+)"/.exec(svg)![1];
    expect(viewBox(big)).toBe(viewBox(natural));
    const w = (svg: string) => Number(/ width="([\d.]+)"/.exec(svg)![1]);
    expect(w(big)).toBe(w(natural) * 2);
  });

  it("renders PNG bytes at the requested size", () => {
    const png = renderPng(src, { width: 640 });
    expect(png.subarray(1, 4).toString()).toBe("PNG");
    // IHDR: width and height as big-endian 32-bit integers at bytes 16 and 20.
    expect(png.readUInt32BE(16)).toBe(640);
  });
});
