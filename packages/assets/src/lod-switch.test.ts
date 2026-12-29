import { describe, expect, it } from "vitest";
import { chooseLodTier } from "./lod.js";

const tiers = [{ level: 1, triangles: 250 }, { level: 2, triangles: 80 }];

describe("chooseLodTier with measured thresholds", () => {
  // The sandbag's measured numbers: L1 at 3.2 m, L2 at 5.1 m.
  const sandbag = [3.2, 5.1];

  it("draws L0 inside the first measured threshold", () => {
    expect(chooseLodTier(tiers, 2.0, { switchDistancesM: sandbag }).level).toBe(0);
  });

  it("draws the tier the distance has passed", () => {
    expect(chooseLodTier(tiers, 4.0, { switchDistancesM: sandbag }).level).toBe(1);
    expect(chooseLodTier(tiers, 6.0, { switchDistancesM: sandbag }).level).toBe(2);
  });

  it("holds the current tier inside the hysteresis band", () => {
    // 5.3 m is past the 5.1 m boundary by less than the 4 m hysteresis, so a
    // camera drifting across it does not swap meshes every frame.
    expect(chooseLodTier(tiers, 5.3, { switchDistancesM: sandbag, currentLevel: 1 }).level).toBe(1);
    expect(chooseLodTier(tiers, 5.3, { switchDistancesM: sandbag, currentLevel: 2 }).level).toBe(2);
  });

  it("does not use one asset's thresholds for another", () => {
    // The basket's measured L2 threshold is 62.9 m. At 20 m it is still L0,
    // where the sandbag would have been on its lightest tier since 5.1 m.
    const basket = [62.4, 62.9];
    expect(chooseLodTier(tiers, 20, { switchDistancesM: basket }).level).toBe(0);
    expect(chooseLodTier(tiers, 20, { switchDistancesM: sandbag }).level).toBe(2);
  });

  it("falls back to even bands when no measurement is supplied", () => {
    expect(chooseLodTier(tiers, 40, {}).level).toBe(2);
  });
});
