import { describe, expect, it } from "vitest";
import { groundMacroPixel } from "../../packages/game-runtime/src/visuals/materials.js";

describe("ground macro tint", () => {
  it("is deterministic: the same uv gives the same colour", () => {
    const a = groundMacroPixel(0.31, 0.77);
    const b = groundMacroPixel(0.31, 0.77);
    expect(a).toEqual(b);
  });

  it("stays a tint rather than a colour, and still varies", () => {
    let min = Infinity;
    let max = -Infinity;
    for (let y = 0; y < 64; y += 1) {
      for (let x = 0; x < 64; x += 1) {
        const [r, g, b] = groundMacroPixel(x / 64, y / 64);
        for (const value of [r, g, b]) {
          min = Math.min(min, value);
          max = Math.max(max, value);
        }
      }
    }
    // A signed offset around 128, never near either end of the range.
    expect(min).toBeGreaterThan(255 * 0.15);
    expect(max).toBeLessThan(255 * 0.85);
    // And it has to vary, or it is not doing anything: 0.36 of a stop is the
    // least that reads as a patch of ground rather than as one colour.
    expect(max - min).toBeGreaterThan(255 * 0.12);
  });

  it("runs warm where the ground is bare and pale where it is swept", () => {
    let warmest: readonly [number, number, number] = [0, 0, 0];
    let coolest: readonly [number, number, number] = [0, 0, 0];
    let warmScore = -Infinity;
    let coolScore = Infinity;
    for (let y = 0; y < 48; y += 1) {
      for (let x = 0; x < 48; x += 1) {
        const pixel = groundMacroPixel(x / 48, y / 48);
        const score = pixel[0] - pixel[2];
        if (score > warmScore) {
          warmScore = score;
          warmest = pixel;
        }
        if (score < coolScore) {
          coolScore = score;
          coolest = pixel;
        }
      }
    }
    expect(warmest[0]).toBeGreaterThan(warmest[2]);
    expect(Math.abs(coolest[0] - coolest[2])).toBeLessThanOrEqual(warmest[0] - warmest[2]);
  });
});
