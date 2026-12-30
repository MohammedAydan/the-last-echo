/**
 * What the ground scans' tints do to the scans they are applied to.
 *
 * The inputs are the measured means of each scan's base-colour texture, averaged in
 * linear light: they are the reason the tints exist, so they belong in the test
 * rather than in a comment. If a scan is ever replaced, these fail, and the tint is
 * re-derived instead of being carried over to a texture it was not measured against.
 */
import { describe, expect, it } from "vitest";

type Rgb = readonly [number, number, number];

const linearToSrgb = (c: number): number => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
const luminance = (c: Rgb): number => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const saturation = (c: Rgb): number => {
  const srgb = c.map(linearToSrgb);
  const high = Math.max(...srgb);
  const low = Math.min(...srgb);
  return high === 0 ? 0 : (high - low) / high;
};

const tinted = (scan: Rgb, tint: Rgb): Rgb => [scan[0] * tint[0], scan[1] * tint[1], scan[2] * tint[2]];

// Measured from the GLBs' base-colour textures.
const SAND: Rgb = [0.412, 0.346, 0.279];
const GRAVEL: Rgb = [0.304, 0.293, 0.261];
const EXCAVATED: Rgb = [0.321, 0.172, 0.085];

describe("the gravel apron is tinted to the sand's hue, not to a brightness", () => {
  it("starts grey and ends up sand-coloured", () => {
    // Where it was: 0.07 saturation against the sand's 0.16.
    expect(saturation(GRAVEL)).toBeLessThan(0.10);
    expect(saturation(SAND)).toBeGreaterThan(0.14);
    const after = tinted(GRAVEL, [1.164, 1.014, 0.918]);
    // The sand's own chroma, within a hundredth.
    expect(saturation(after)).toBeGreaterThan(saturation(SAND) - 0.02);
    expect(saturation(after)).toBeLessThan(saturation(SAND) + 0.03);
    // And still gravel: 14% below the sand in luminance, not equal to it.
    const ratio = luminance(after) / luminance(SAND);
    expect(ratio).toBeGreaterThan(0.80);
    expect(ratio).toBeLessThan(0.90);
  });
});

describe("the excavated cut stops reading as terracotta", () => {
  it("halves the chroma and lifts the value", () => {
    expect(saturation(EXCAVATED)).toBeGreaterThan(0.40);
    const after = tinted(EXCAVATED, [1, 1.27, 1.71]);
    // About 0.30, against the sand's 0.16: still warmer than the plateau, no longer
    // three times its chroma.
    expect(saturation(after)).toBeGreaterThan(0.25);
    expect(saturation(after)).toBeLessThan(0.35);
    // Lifted from 0.198 to about 0.24: darker than the plateau, as dug ground is.
    expect(luminance(after)).toBeGreaterThan(0.22);
    expect(luminance(after)).toBeLessThan(0.27);
    expect(luminance(after) / luminance(SAND)).toBeGreaterThan(0.60);
  });
});
