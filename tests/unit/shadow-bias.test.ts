import { describe, expect, it } from "vitest";
import { SHADOW_NORMAL_OFFSET_MAX, SHADOW_TEXEL_METRES, shadowNormalOffsetFor } from "../../packages/game-runtime/src/visuals/shadow-bias.js";

/**
 * How much of one texel's depth step a normal offset clears.
 *
 * A tilted surface loses `texel * tan(theta)` of depth across one texel, where
 * theta is the angle between the light and the surface normal; a normal offset of
 * `bias` moves the sample `bias * cos(theta)` deeper. Coverage is the ratio, and
 * below 1.0 the surface shadows itself.
 */
const coverage = (bias: number, elevationDeg: number): number => {
  const theta = ((90 - elevationDeg) * Math.PI) / 180;
  return (bias * Math.cos(theta)) / (SHADOW_TEXEL_METRES * Math.tan(theta));
};

describe("the shadow lookup's normal offset", () => {
  it("clears one texel at the sun the level names", () => {
    // 19.16 degrees is the disc in qwantani_late_afternoon_puresky.
    const bias = shadowNormalOffsetFor(19.16);
    expect(bias).toBeCloseTo(0.329, 3);
    expect(coverage(bias, 19.16)).toBeCloseTo(1, 6);
  });

  it("says the fixed 0.05 was acne, and by how much", () => {
    // This is the failure the derivation replaces: 0.05 clears a third of a
    // texel at a 19 degree sun, so the ground shadows itself everywhere.
    expect(coverage(0.05, 19.16)).toBeLessThan(0.5);
    expect(coverage(0.05, 19.16)).toBeCloseTo(0.15, 2);
  });

  it("gets smaller as the sun climbs, because less is needed", () => {
    const low = shadowNormalOffsetFor(12);
    const mid = shadowNormalOffsetFor(45);
    const high = shadowNormalOffsetFor(80);
    expect(low).toBeGreaterThan(mid);
    expect(mid).toBeGreaterThan(high);
    // At 45 degrees the texel's step and the offset are both the texel over cos.
    expect(mid).toBeCloseTo(SHADOW_TEXEL_METRES * Math.SQRT2, 6);
    expect(coverage(mid, 45)).toBeCloseTo(1, 6);
    expect(coverage(high, 80)).toBeCloseTo(1, 6);
  });

  it("stops at half a metre instead of following the sun to the horizon", () => {
    // At 1.93 degrees the requirement is 123 m; an offset that large detaches
    // every shadow from its caster, so the cap holds and the acne it leaves is
    // the shadow distance's problem.
    expect(shadowNormalOffsetFor(0)).toBe(SHADOW_NORMAL_OFFSET_MAX);
    expect(shadowNormalOffsetFor(1.93)).toBe(SHADOW_NORMAL_OFFSET_MAX);
    expect(shadowNormalOffsetFor(90)).toBeGreaterThan(0);
    // The cap still clears a texel down to about 16.5 degrees of elevation: at
    // the level's own 19.16 the requirement is 0.329 m, under the cap.
    expect(coverage(SHADOW_NORMAL_OFFSET_MAX, 17)).toBeGreaterThan(1);
    expect(coverage(SHADOW_NORMAL_OFFSET_MAX, 14)).toBeLessThan(1);
    expect(shadowNormalOffsetFor(19.16)).toBeLessThan(SHADOW_NORMAL_OFFSET_MAX);
  });
});
