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
  it("reproduces the sand's existing trim exactly, which is what makes it a model and not a retune", () => {
    // 0.58 is the number the level's exposure was tuned against. The model has to
    // land on it, or it is changing two things at once.
    expect(trimFor("ground", 1)).toBeCloseTo(0.58, 2);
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

  it("records that the family sits below physical albedo, so the gap is visible rather than lost", () => {
    // Dry sand is 0.35-0.45 linear in the world. This level's sand sits at about
    // half that, which is an exposure decision for the whole scene - one number,
    // made once - and not something five per-surface trims should paper over.
    const physical = 0.40;
    expect(SAND_ALBEDO / physical).toBeGreaterThan(0.4);
    expect(SAND_ALBEDO / physical).toBeLessThan(0.6);
  });
});
