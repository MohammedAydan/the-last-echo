import { describe, expect, it } from "vitest";
import { chooseLodTier, DEFAULT_LOD_HYSTERESIS_METRES } from "./lod.js";

const tiers = [
  { level: 1, triangles: 1200 },
  { level: 2, triangles: 480 },
];

/** Two tiers, and the distances someone measured the pop at. */
const MEASURED = [12, 30];

describe("chooseLodTier", () => {
  it("draws the full mesh up close and the lightest tier far away", () => {
    expect(chooseLodTier(tiers, 1, { cullDistance: 40, switchDistancesM: MEASURED }).level).toBe(0);
    expect(chooseLodTier(tiers, 39, { cullDistance: 40, switchDistancesM: MEASURED }).level).toBe(2);
  });

  it("does not switch at all until a distance has been measured", () => {
    // This used to assert fixed bands - L0 under 12 m, L1 under 30 m, the
    // lightest beyond - whenever the asset declared no cull distance. That made
    // an unmeasured tier look measured: every asset in the level switched on a
    // number nobody had looked at. Absent distances mean the base mesh draws,
    // at every distance, until someone measures where the pop stops showing.
    for (const distance of [0, 5, 20, 200]) {
      expect(chooseLodTier(tiers, distance).level).toBe(0);
    }
    // Inside the cull distance it is still the base mesh; past it the asset is
    // culled, which is a different answer from "switched to its lightest tier".
    for (const distance of [0, 5, 20, 39]) {
      expect(chooseLodTier(tiers, distance, { cullDistance: 40 }).level).toBe(0);
    }
    expect(chooseLodTier(tiers, 45, { cullDistance: 40 }).culled).toBe(true);
  });

  it("switches only at the measured distances", () => {
    expect(chooseLodTier(tiers, 11.9, { switchDistancesM: MEASURED }).level).toBe(0);
    expect(chooseLodTier(tiers, 12.1, { switchDistancesM: MEASURED }).level).toBe(1);
    expect(chooseLodTier(tiers, 30.1, { switchDistancesM: MEASURED }).level).toBe(2);
  });

  it("treats a partial measurement as no measurement", () => {
    // One distance for two tiers is a measurement of a ladder that is not this
    // one; switching on it would use a number that describes a different tier.
    expect(chooseLodTier(tiers, 30, { switchDistancesM: [12] }).level).toBe(0);
  });

  it("never decreases the level as the distance grows", () => {
    let previous = 0;
    for (let distance = 0; distance <= 40; distance += 0.25) {
      const level = chooseLodTier(tiers, distance, { cullDistance: 40, switchDistancesM: MEASURED }).level;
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
    const boundary = MEASURED[0] ?? 12; // L0 -> L1
    let level = 0;
    // Walk back and forth across the boundary inside the hysteresis band.
    for (const distance of [boundary - 1, boundary + 1, boundary - 1, boundary + 1, boundary + 2]) {
      level = chooseLodTier(tiers, distance, { cullDistance, currentLevel: level, switchDistancesM: MEASURED }).level;
      expect(level).toBe(0);
    }
  });

  it("does switch once the camera is clear of the hysteresis band", () => {
    const cullDistance = 40;
    const boundary = MEASURED[0] ?? 12;
    const beyond = boundary + DEFAULT_LOD_HYSTERESIS_METRES + 0.5;
    expect(chooseLodTier(tiers, beyond, { cullDistance, currentLevel: 0, switchDistancesM: MEASURED }).level).toBe(1);
  });

  it("switches on measured distances whether or not the asset declares a cull distance", () => {
    expect(chooseLodTier(tiers, 5, { switchDistancesM: MEASURED }).level).toBe(0);
    expect(chooseLodTier(tiers, 20, { switchDistancesM: MEASURED }).level).toBe(1);
    expect(chooseLodTier(tiers, 45, { switchDistancesM: MEASURED }).level).toBe(2);
  });
});
