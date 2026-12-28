/**
 * The LOD switch is screen-space and has hysteresis and a dwell, so the parts
 * worth testing are the boundaries: an object that sits exactly at a threshold
 * must not flap, and a mesh with no L2 must fall back to its L1 rather than to
 * full detail.
 */
import { describe, expect, it } from "vitest";
import { LOD_THRESHOLDS, pickTier, projectedDiameter } from "../../packages/game-runtime/src/visuals/lod.js";

describe("the LOD tier switch", () => {
  it("keeps full detail until the object is smaller than the band", () => {
    expect(pickTier(LOD_THRESHOLDS.l0ToL1 + 1, 0)).toBe(0);
    expect(pickTier(LOD_THRESHOLDS.l0ToL1, 0)).toBe(0);
    expect(pickTier(LOD_THRESHOLDS.l0ToL1 * 0.87, 0)).toBe(1);
  });

  it("does not switch back up inside the hysteresis band", () => {
    const justInside = LOD_THRESHOLDS.l0ToL1 * 0.95;
    expect(pickTier(justInside, 1)).toBe(1);
    expect(pickTier(LOD_THRESHOLDS.l0ToL1 + 1, 1)).toBe(0);
  });

  it("walks down one tier at a time and back up the same way", () => {
    expect(pickTier(80, 0)).toBe(1);
    expect(pickTier(70, 1)).toBe(2);
    expect(pickTier(20, 2)).toBe(3);
    expect(pickTier(120, 3)).toBe(2);
    expect(pickTier(260, 2)).toBe(1);
  });

  it("projects a sphere to pixels from the camera's own numbers", () => {
    // A 1 m diameter object at 10 m, 720 px tall, 68 degrees: about 53 px,
    // which is 0.1 x (720 / (2 tan 34 degrees)).
    const pixels = projectedDiameter(0.5, 10, 720, 68);
    expect(pixels).toBeCloseTo(53.4, 1);
    // Doubling the distance halves the size.
    expect(projectedDiameter(0.5, 20, 720, 68)).toBeCloseTo(pixels / 2, 4);
  });
});
