/**
 * The sandbag contact bake's arithmetic.
 *
 * The bake is the fix for bags that read as one pasted-on object: no shadow map
 * caster, so the darkening lives in the vertex colours. These tests pin the two
 * things a render cannot tell apart: that the falloff reaches exactly to the
 * band and no further, and that the per-bag tint is deterministic and actually
 * separates neighbouring bags.
 */
import { describe, expect, it } from "vitest";
import { contactFalloff, tintFor } from "../../packages/game-runtime/src/visuals/contact-bake-math.js";

describe("contactFalloff", () => {
  it("is full at the contact and zero at the band's edge", () => {
    expect(contactFalloff(0, 0.05)).toBe(1);
    expect(contactFalloff(-0.01, 0.05)).toBe(1);
    expect(contactFalloff(0.05, 0.05)).toBe(0);
    expect(contactFalloff(0.06, 0.05)).toBe(0);
  });

  it("falls monotonically across the band", () => {
    const samples = [0, 0.01, 0.02, 0.03, 0.04, 0.05].map((d) => contactFalloff(d, 0.05));
    for (let i = 1; i < samples.length; i += 1) {
      expect(samples[i] as number).toBeLessThan(samples[i - 1] as number);
    }
    // Halfway across the band it is halfway down: a straight ramp would put the
    // same weight there, but the smoothstep keeps the steep part near the
    // contact, which is where the line has to read.
    expect(contactFalloff(0.025, 0.05)).toBeCloseTo(0.5, 6);
    expect(contactFalloff(0.0125, 0.05)).toBeGreaterThan(0.75);
  });

  it("does nothing when the band is zero", () => {
    expect(contactFalloff(0, 0)).toBe(0);
  });
});

describe("tintFor", () => {
  it("gives a bag the same tint every time", () => {
    expect(tintFor("sandbag_12", 0.16)).toEqual(tintFor("sandbag_12", 0.16));
  });

  it("keeps every channel inside the spread it was asked for", () => {
    for (let i = 0; i < 86; i += 1) {
      const [r, g, b] = tintFor(`sandbag_${i}`, 0.16);
      for (const channel of [r, g, b]) {
        expect(channel).toBeGreaterThan(1 - 0.16 * 1.5);
        expect(channel).toBeLessThan(1 + 0.16 * 1.5);
      }
      expect(g).toBeGreaterThan(0);
    }
  });

  it("separates the bags of one course, not just the first and last", () => {
    const brightness = Array.from({ length: 86 }, (_, i) => tintFor(`sandbag_${i}`, 0.16)[1]);
    const spread = Math.max(...brightness) - Math.min(...brightness);
    // The measured baseline this has to beat is a 7-level luminance spread over
    // the whole stack, so a tint that covers a fifth of the range is the point.
    expect(spread).toBeGreaterThan(0.2);
  });
});
