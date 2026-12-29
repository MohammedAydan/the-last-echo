import { describe, expect, it } from "vitest";
import { fbm } from "@echo/terrain";
import { toneTileValue } from "./tone-tile.js";

/** The field the plateau carries, at the period the far ground tiles it at. */
const METRES = 320;
const field = (x: number, z: number): number => 1 - 0.3 * fbm(x / METRES, z / METRES, 4, 3, 91.7);
const tile = toneTileValue(field, METRES);

describe("the far ground's tone tile", () => {
  it("wraps exactly, so the tile cannot crease once per period", () => {
    // Not "close enough": the weights are constructed so the value at the far
    // edge is the same arithmetic as the value at the near edge. A tolerance
    // here would hide exactly the seam the construction exists to prevent.
    for (const v of [0, 0.13, 0.5, 0.77, 1]) {
      expect(tile(0, v)).toBe(tile(1, v));
    }
    for (const u of [0, 0.13, 0.5, 0.77, 1]) {
      expect(tile(u, 0)).toBe(tile(u, 1));
    }
  });

  it("wraps in both axes at once, at the corner", () => {
    expect(tile(0, 0)).toBe(tile(1, 1));
  });

  it("stays inside the range the plateau multiplies by", () => {
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i <= 32; i += 1) {
      for (let j = 0; j <= 32; j += 1) {
        const value = tile(i / 32, j / 32);
        min = Math.min(min, value);
        max = Math.max(max, value);
      }
    }
    expect(min).toBeGreaterThanOrEqual(0.69);
    expect(max).toBeLessThanOrEqual(1.0);
    // A tile that came out nearly flat would wrap perfectly and do nothing.
    expect(max - min).toBeGreaterThan(0.05);
  });
});
