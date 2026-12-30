/**
 * The near/far switch, as arithmetic rather than taste.
 *
 * The law is `distance = 667 x deviation / budget`, from the projection scale at
 * 1600x900 and 68 degrees, and these tests pin the two things that are easy to
 * get wrong: the distance it produces, and the asymmetry that stops a row
 * flickering at the boundary.
 */
import { describe, expect, it } from "vitest";
import { HYSTERESIS, MAX_ERROR_PIXELS, PIXELS_PER_METRE, switchDistance, useFarVariant } from "./row-lod.js";

describe("the far-variant switch distance", () => {
  it("is the study's law: 667 x deviation for a one-pixel budget", () => {
    expect(PIXELS_PER_METRE).toBe(667);
    expect(MAX_ERROR_PIXELS).toBe(1);
    expect(switchDistance(0.001)).toBeCloseTo(0.667, 3);
    expect(switchDistance(0.01)).toBeCloseTo(6.67, 2);
    expect(switchDistance(0.02)).toBeCloseTo(13.34, 2);
  });

  it("is zero for a variant that is the same shape, because there is nothing to hide", () => {
    // A merged mesh of the same triangles deviates by nothing: swapping it in is
    // a batching change, not a visible one, and no distance makes it visible.
    expect(switchDistance(0)).toBe(0);
    expect(useFarVariant(0, switchDistance(0), false)).toBe(true);
  });

  it("never asks for a negative or a NaN distance", () => {
    expect(switchDistance(-1)).toBe(0);
    expect(switchDistance(Number.NaN)).toBe(0);
  });
});

describe("the hysteresis", () => {
  const out = 13.34;

  it("switches out at the distance and only comes back at 85% of it", () => {
    expect(useFarVariant(out - 0.1, out, false)).toBe(false);
    expect(useFarVariant(out + 0.1, out, false)).toBe(true);
    // Just inside the out distance, still far: this is the band where a single
    // threshold would flicker.
    expect(useFarVariant(out - 0.1, out, true)).toBe(true);
    expect(useFarVariant(out * HYSTERESIS - 0.1, out, true)).toBe(false);
  });

  it("holds the near variant all the way in once it has come back", () => {
    let far = false;
    for (const distance of [20, 14, 12, 11.4, 11.3, 11.2, 5]) {
      far = useFarVariant(distance, out, far);
    }
    expect(far).toBe(false);
  });

  it("holds the far variant all the way out once it has switched", () => {
    let far = false;
    for (const distance of [14, 15, 30, 60, 120]) {
      far = useFarVariant(distance, out, far);
    }
    expect(far).toBe(true);
  });
});
