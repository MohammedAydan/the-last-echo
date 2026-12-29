import { describe, expect, it } from "vitest";
import { chooseLodTier, DEFAULT_LOD_HYSTERESIS_METRES } from "./lod.js";

const tiers = [
  { level: 1, triangles: 1200 },
  { level: 2, triangles: 480 },
];

describe("chooseLodTier", () => {
  it("draws the full mesh up close and the lightest tier far away", () => {
    expect(chooseLodTier(tiers, 1, { cullDistance: 40 }).level).toBe(0);
    expect(chooseLodTier(tiers, 39, { cullDistance: 40 }).level).toBe(2);
  });

  it("never decreases the level as the distance grows", () => {
    let previous = 0;
    for (let distance = 0; distance <= 40; distance += 0.25) {
      const level = chooseLodTier(tiers, distance, { cullDistance: 40 }).level;
      expect(level).toBeGreaterThanOrEqual(previous);
      previous = level;
    }
  });

  it("never selects a tier the asset does not ship", () => {
    const onlyOne = [{ level: 1, triangles: 900 }];
    for (let distance = 0; distance <= 60; distance += 0.5) {
      const { level } = chooseLodTier(onlyOne, distance, { cullDistance: 50 });
      expect([0, 1]).toContain(level);
    }
    expect(chooseLodTier([], 10, { cullDistance: 40 }).level).toBe(0);
  });

  it("culls past the cull distance and nowhere before it", () => {
    expect(chooseLodTier(tiers, 41, { cullDistance: 40 }).culled).toBe(true);
    expect(chooseLodTier(tiers, 20, { cullDistance: 40 }).culled).toBe(false);
  });

  it("does not flap when the camera sits on a boundary", () => {
    const cullDistance = 40;
    const boundary = cullDistance / 3; // L0 -> L1
    let level = 0;
    // Walk back and forth across the boundary inside the hysteresis band.
    for (const distance of [boundary - 1, boundary + 1, boundary - 1, boundary + 1, boundary + 2]) {
      level = chooseLodTier(tiers, distance, { cullDistance, currentLevel: level }).level;
      expect(level).toBe(0);
    }
  });

  it("does switch once the camera is clear of the hysteresis band", () => {
    const cullDistance = 40;
    const boundary = cullDistance / 3;
    const beyond = boundary + DEFAULT_LOD_HYSTERESIS_METRES + 0.5;
    expect(chooseLodTier(tiers, beyond, { cullDistance, currentLevel: 0 }).level).toBe(1);
  });

  it("uses fixed bands when the asset declares no cull distance", () => {
    expect(chooseLodTier(tiers, 5).level).toBe(0);
    expect(chooseLodTier(tiers, 20).level).toBe(1);
    expect(chooseLodTier(tiers, 45).level).toBe(2);
  });
});
