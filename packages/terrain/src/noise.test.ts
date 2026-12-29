import { describe, expect, it } from "vitest";
import { fbm } from "./noise.js";

/**
 * The ground relief and every procedural texture are generated from this
 * function, so the tests here are about the three properties the callers depend
 * on: it is deterministic, it stays in range, and it tiles.
 */
describe("fbm", () => {
  it("is deterministic for the same inputs", () => {
    expect(fbm(0.25, 0.75, 16, 4, 71.3)).toBe(fbm(0.25, 0.75, 16, 4, 71.3));
  });

  it("stays within [0, 1] for the ranges the callers use", () => {
    for (let i = 0; i < 500; i += 1) {
      const u = i / 500;
      const v = ((i * 37) % 500) / 500;
      const value = fbm(u, v, 96, 4, 71.3);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
    }
  });

  it("wraps at the tile edge, so a field does not show a seam", () => {
    // The relief samples u,v outside [0,1), so the wrap has to hold at the edge
    // and one full tile away from it, not only at exactly 0 and 1.
    for (const v of [0, 0.25, 0.5, 0.75]) {
      expect(fbm(1, v, 8, 3, 12.9)).toBeCloseTo(fbm(0, v, 8, 3, 12.9), 12);
      expect(fbm(2, v, 8, 3, 12.9)).toBeCloseTo(fbm(0, v, 8, 3, 12.9), 12);
      expect(fbm(-1, v, 8, 3, 12.9)).toBeCloseTo(fbm(0, v, 8, 3, 12.9), 12);
    }
  });

  it("varies across the tile, so the ground is not a flat plane", () => {
    const values = new Set<number>();
    for (let i = 0; i < 20; i += 1) {
      values.add(fbm(i / 20, 0.5, 96, 4, 71.3));
    }
    expect(values.size).toBeGreaterThan(15);
  });

  it("gives a different field for a different seed", () => {
    expect(fbm(0.4, 0.6, 16, 4, 71.3)).not.toBe(fbm(0.4, 0.6, 16, 4, 71.4));
  });

  it("survives one octave, where the divide is by the full amplitude", () => {
    expect(Number.isFinite(fbm(0.1, 0.2, 4, 1, 1))).toBe(true);
  });
});
