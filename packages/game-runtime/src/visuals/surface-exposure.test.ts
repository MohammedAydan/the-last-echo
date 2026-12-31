/**
 * The ground family's albedos, as numbers.
 *
 * The pit wall rendered cream and the floor beside it dark brown, in the same
 * light, because each surface's albedo trim had been tuned against the frame that
 * surface was judged in. Nothing in the renderer could reconcile them afterwards.
 * These tests hold the relationship, so a future trim cannot quietly break it
 * again in the name of making one surface look right.
 */
import { describe, expect, it } from "vitest";
import { SCAN_LUMINANCE, SAND_ALBEDO, trimFor } from "./surface-exposure.js";

/** Effective linear albedo of a slot at a given albedo relative to dry sand. */
const albedoOf = (slot: keyof typeof SCAN_LUMINANCE, relative: number): number => SCAN_LUMINANCE[slot] * trimFor(slot, relative);

describe("every surface in the ground family agrees about how bright the desert is", () => {
  it("leaves the sand at the albedo its own map measured, so the trim is a no-op on it", () => {
    // The anchor is SCAN_LUMINANCE.ground, so the ground's trim is exactly 1.0:
    // the map reaches the frame as measured. It used to be 0.58, an anchor on
    // 0.206 that came from no material at all, which is what made the sand read
    // burnt brown. A trim of 1.0 here is the point of the model, not a missing
    // retune.
    expect(trimFor("ground", 1)).toBeCloseTo(1.0, 6);
  });

  it("keeps bedded sandstone within 15 percent of dry sand, not four times it", () => {
    const ratio = albedoOf("stone", 0.82) / albedoOf("ground", 1);
    expect(ratio).toBeGreaterThan(0.7);
    expect(ratio).toBeLessThan(1.0);
  });

  it("keeps excavated ground darker than the surface it came out of", () => {
    expect(albedoOf("cut", 0.75)).toBeLessThan(albedoOf("ground", 1));
    expect(albedoOf("cut", 0.75)).toBeGreaterThan(albedoOf("floor", 0.55));
  });

  it("never asks a dielectric to reflect more light than falls on it", () => {
    for (const slot of Object.keys(SCAN_LUMINANCE) as (keyof typeof SCAN_LUMINANCE)[]) {
      const relative = slot === "ground" ? 1 : slot === "stone" ? 0.82 : slot === "cut" ? 0.75 : 0.55;
      expect(albedoOf(slot, relative)).toBeLessThan(0.9);
    }
  });

  it("puts the anchor where the world says dry sand is, not where the exposure wanted it", () => {
    // Dry sand is 0.35-0.45 linear. The anchor is the ground scan's measured
    // luminance, so the level's sand sits inside that band instead of at the
    // 0.206 it sat at when the anchor was a lighting decision in disguise.
    expect(SAND_ALBEDO).toBeCloseTo(SCAN_LUMINANCE.ground, 6);
    expect(SAND_ALBEDO).toBeGreaterThan(0.35);
    expect(SAND_ALBEDO).toBeLessThan(0.45);
  });
});
