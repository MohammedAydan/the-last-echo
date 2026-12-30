import { describe, expect, it } from "vitest";
import { wrapDiscontinuity, wrapResize, type RgbaImage } from "../../tools/assets/src/tileable.js";

/** A periodic image: its wrap edge is as smooth as its interior, by construction. */
const periodic = (size: number): RgbaImage => {
  const pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const u = x / size;
      const v = y / size;
      const value = 128 + 60 * Math.sin(u * Math.PI * 2) * Math.cos(v * Math.PI * 2);
      const at = (y * size + x) * 4;
      pixels[at] = value;
      pixels[at + 1] = value;
      pixels[at + 2] = value;
      pixels[at + 3] = 255;
    }
  }
  return { width: size, height: size, pixels };
};

/** What a clamped resize does at the edge: it averages the border with itself. */
const clamped = (image: RgbaImage, size: number): RgbaImage => {
  const wrapped = wrapResize(image, size);
  const pixels = new Uint8Array(wrapped.pixels);
  const at = (x: number, y: number): number => wrapped.pixels[(y * size + x) * 4] ?? 0;
  for (let y = 0; y < size; y += 1) {
    pixels[(y * size) * 4] = at(1, y);
    pixels[(y * size + size - 1) * 4] = at(size - 2, y);
  }
  return { width: size, height: size, pixels };
};

describe("wrap-aware resize", () => {
  it("keeps a periodic image periodic", () => {
    const source = periodic(256);
    expect(wrapDiscontinuity(source)).toBeLessThan(1.05);
    const resized = wrapResize(source, 64);
    expect(wrapDiscontinuity(resized)).toBeLessThan(1.05);
  });

  it("shows the discontinuity a clamped edge leaves behind", () => {
    const source = periodic(256);
    const broken = clamped(wrapResize(source, 64), 64);
    expect(wrapDiscontinuity(broken)).toBeGreaterThan(1.5);
  });

  it("is exact at a power-of-two ratio", () => {
    const source = periodic(64);
    const resized = wrapResize(source, 32);
    // A 2x box average of a cosine is the same cosine, half a cycle per tile.
    const at = (x: number): number => resized.pixels[(0 * 32 + x) * 4] ?? 0;
    expect(Math.abs(at(0) - 128)).toBeLessThanOrEqual(6);
    expect(at(8)).toBeGreaterThan(170);
  });
});
