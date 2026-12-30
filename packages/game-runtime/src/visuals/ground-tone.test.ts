/**
 * The plateau's macro variation, measured.
 *
 * At 100 to 400 m the 1.2 m tile is below a pixel and the 3.24 m overlay is
 * gone, so this tone is the only thing keeping the ground from being one colour
 * for a two-minute walk. Whether it is two-sided, whether its hue moves, and
 * whether the camp reads as inhabited are questions with numeric answers.
 */
import { describe, expect, it } from "vitest";
import { groundMacroTone, MACRO_BASE } from "./ground-tone.js";

const CAMP: readonly [number, number] = [-2.5, 12];
const luminance = (tone: { r: number; g: number; b: number }): number => 0.2126 * tone.r + 0.7152 * tone.g + 0.0722 * tone.b;

/** Open plateau, well away from the camp, in a grid across the walkable level. */
const openGround = (): { r: number; g: number; b: number }[] => {
  const out: { r: number; g: number; b: number }[] = [];
  for (let x = -360; x <= 360; x += 12) {
    for (let z = -50; z <= 50; z += 12) {
      if (Math.hypot(x - CAMP[0], z - CAMP[1]) < 40) continue;
      out.push(groundMacroTone(x, z, CAMP));
    }
  }
  return out;
};

describe("the macro tone is two-sided", () => {
  const tones = openGround();

  it("brightens some ground and darkens other ground", () => {
    const values = tones.map(luminance);
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    expect(Math.max(...values)).toBeGreaterThan(mean + 0.01);
    expect(Math.min(...values)).toBeLessThan(mean - 0.01);
  });

  it("never asks for more than a vertex colour can carry", () => {
    for (const tone of tones) {
      expect(tone.r).toBeLessThanOrEqual(1);
      expect(tone.g).toBeLessThanOrEqual(1);
      expect(tone.b).toBeLessThanOrEqual(1);
    }
  });

  it("spends the hue channels instead of only the luminance", () => {
    const warmth = tones.map((tone) => tone.r - tone.b);
    const spread = Math.max(...warmth) - Math.min(...warmth);
    // The old tone spent all three channels on one number: a 1.2% shift. Anything
    // under a few percent is the same defect with more code.
    expect(spread).toBeGreaterThan(0.03);
  });

  it("keeps the mean where the old one-sided tone put it", () => {
    const mean = tones.map(luminance).reduce((a, b) => a + b, 0) / tones.length;
    // Old: 1.0 down to 0.82, mean about 0.91. Within two percent is the same
    // exposure, which is what lets this land without retuning the trim.
    expect(Math.abs(mean - 0.91)).toBeLessThan(0.02);
    expect(MACRO_BASE).toBeLessThan(1);
  });
});

describe("the camp reads as trodden ground", () => {
  it("is darker at the fire than the open desert around it", () => {
    const atCamp = luminance(groundMacroTone(CAMP[0] + 2, CAMP[1] + 1, CAMP));
    const open: number[] = [];
    for (let angle = 0; angle < Math.PI * 2; angle += 0.2) {
      open.push(luminance(groundMacroTone(CAMP[0] + Math.cos(angle) * 60, CAMP[1] + Math.sin(angle) * 60, CAMP)));
    }
    const openMean = open.reduce((a, b) => a + b, 0) / open.length;
    expect(atCamp).toBeLessThan(openMean * 0.95);
  });

  it("has no rim: the tone is continuous across the camp edge", () => {
    let previous = luminance(groundMacroTone(CAMP[0] + 4, CAMP[1], CAMP));
    for (let r = 4.5; r < 26; r += 0.5) {
      const value = luminance(groundMacroTone(CAMP[0] + r, CAMP[1], CAMP));
      // The camp term is eased with a smoothstep over six metres and the ash
      // detail is multiplied by that same ease, so the edge is a gradient. What
      // must not happen is a step the size the camp's own darkening would make if
      // it were switched on at a radius.
      expect(Math.abs(value - previous)).toBeLessThan(0.05);
      previous = value;
    }
  });
});
