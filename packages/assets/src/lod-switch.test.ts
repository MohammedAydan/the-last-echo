import { describe, expect, it } from "vitest";
import { carrySwitchDistances, chooseLodTier, lodLadder } from "./lod.js";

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

  it("stays on the base mesh when no measurement is supplied", () => {
    // Absent is not zero and it is not a band: a tier with no measured distance
    // does not switch, so an unmeasured asset draws its base mesh at every
    // distance rather than quietly dropping to its lightest tier.
    expect(chooseLodTier(tiers, 40, {}).level).toBe(0);
    expect(chooseLodTier(tiers, 400, {}).level).toBe(0);
  });
});

describe("measurements across a rebuild", () => {
  const previous = [
    { level: 1, switchDistanceM: 3.2 },
    { level: 2, switchDistanceM: 5.1 },
  ];

  it("carries a distance for a tier whose mesh came back unchanged", () => {
    expect(carrySwitchDistances(previous, [])).toEqual(previous);
  });

  it("drops the distance for the tier that changed, and only that one", () => {
    // A distance measured from geometry that no longer exists is worse than no
    // distance: it re-bands the asset while looking like a measurement.
    expect(carrySwitchDistances(previous, [2])).toEqual([{ level: 1, switchDistanceM: 3.2 }]);
  });

  it("carries nothing for a tier that never had a measurement", () => {
    expect(carrySwitchDistances([{ level: 1 }, { level: 2, switchDistanceM: 5.1 }], [])).toEqual([
      { level: 2, switchDistanceM: 5.1 },
    ]);
  });
});

describe("the ladder the scene hands the switch", () => {
  it("keeps the tiers in level order with their measured distances", () => {
    // The registry lists tiers in whatever order the pipeline wrote them; the
    // switch counts thresholds, so the order is the contract.
    const ladder = lodLadder([
      { level: 2, triangles: 80, switchDistanceM: 5.1 },
      { level: 1, triangles: 250, switchDistanceM: 3.2 },
    ]);
    expect(ladder.tiers.map((tier) => tier.level)).toEqual([1, 2]);
    expect(ladder.switchDistancesM).toEqual([3.2, 5.1]);
  });

  it("takes one unmeasured tier back to even bands rather than shifting the rest", () => {
    // A missing distance is not a zero: passing [3.2] against two tiers would
    // make chooseLodTier read it as "L2 from 3.2 m" and switch the asset two
    // tiers early.
    const ladder = lodLadder([
      { level: 1, triangles: 250, switchDistanceM: 3.2 },
      { level: 2, triangles: 80 },
    ]);
    expect(ladder.switchDistancesM).toBeUndefined();
    // Even bands, not a half-measured ladder: at 4 m the asset is still L0,
    // where a complete sandbag ladder would already have handed it L1.
    expect(chooseLodTier(ladder.tiers, 4, ladder.switchDistancesM === undefined ? {} : { switchDistancesM: ladder.switchDistancesM }).level).toBe(0);
    expect(chooseLodTier(ladder.tiers, 4, { switchDistancesM: [3.2, 5.1] }).level).toBe(1);
  });

  it("reports no distances for an asset with no tiers", () => {
    expect(lodLadder([]).switchDistancesM).toBeUndefined();
  });
});
