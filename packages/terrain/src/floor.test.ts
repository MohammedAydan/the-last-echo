import { describe, expect, it } from "vitest";
import { pitFloorHeight } from "./floor.js";

/**
 * The function decides the surface every prop inside the dig rests on, so the
 * tests here are about the three things a caller depends on: it is a floor at
 * the height it was given, it is uneven but not wildly so, and it does not drift.
 */
describe("pitFloorHeight", () => {
  const w = 18;
  const d = 12;
  const floorY = -2.5;

  it("is deterministic", () => {
    expect(pitFloorHeight(w, d, floorY, 1.25, 3.5)).toBe(pitFloorHeight(w, d, floorY, 1.25, 3.5));
  });

  it("sits on the floor height it was given, within a quarter metre", () => {
    for (let i = 0; i < 200; i += 1) {
      const x = -w / 2 + (i % 20) * (w / 20);
      const z = -d / 2 + Math.floor(i / 20) * (d / 20);
      const height = pitFloorHeight(w, d, floorY, x, z);
      expect(Math.abs(height - floorY)).toBeLessThan(0.25);
    }
  });

  it("follows the floor height rather than replacing it", () => {
    const base = pitFloorHeight(w, d, floorY, 2, 1);
    expect(pitFloorHeight(w, d, floorY + 1, 2, 1)).toBeCloseTo(base + 1, 12);
  });

  it("is uneven: a dug floor is not a slab", () => {
    let low = Number.POSITIVE_INFINITY;
    let high = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < 400; i += 1) {
      const x = -w / 2 + (i % 20) * (w / 20);
      const z = -d / 2 + Math.floor(i / 20) * (d / 40);
      const height = pitFloorHeight(w, d, floorY, x, z);
      low = Math.min(low, height);
      high = Math.max(high, height);
    }
    expect(high - low).toBeGreaterThan(0.05);
  });
});
