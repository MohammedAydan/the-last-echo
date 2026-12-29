import { describe, expect, it } from "vitest";
import { createRipples, DEFAULT_RIPPLES } from "./ripples.js";

const flat = (): number => 0;
const ripples = createRipples(flat, { ...DEFAULT_RIPPLES, radius: 60 });

describe("wind ripples", () => {
  it("runs crest to crest at the configured wavelength", () => {
    const samples: number[] = [];
    for (let x = -6; x <= 6; x += 0.02) samples.push(ripples(x, 3));
    const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
    let crossings = 0;
    for (let i = 1; i < samples.length; i += 1) {
      if ((samples[i - 1]! - mean) * (samples[i]! - mean) < 0) crossings += 1;
    }
    // 12 m of samples, two crossings per crest.
    const wavelength = (12 / crossings) * 2;
    expect(wavelength).toBeGreaterThan(0.5);
    expect(wavelength).toBeLessThan(0.85);
  });

  it("stays inside its amplitude", () => {
    for (let x = -20; x <= 20; x += 0.05) {
      expect(Math.abs(ripples(x, 2))).toBeLessThanOrEqual(DEFAULT_RIPPLES.amplitude + 1e-9);
    }
  });

  it("leaves the ground untouched beyond its radius", () => {
    const base = (x: number, z: number): number => 1.5 + x * 0.001 + z * 0.002;
    const withRipples = createRipples(base, { ...DEFAULT_RIPPLES, radius: 10 });
    for (const [x, z] of [[11, 0], [40, 30], [-25, 5]] as const) {
      expect(withRipples(x, z)).toBe(base(x, z));
    }
  });

  it("adds to the base rather than replacing it", () => {
    const base = (): number => 2;
    const withRipples = createRipples(base, DEFAULT_RIPPLES);
    for (let x = -4; x <= 4; x += 0.1) {
      const value = withRipples(x, 1);
      expect(value).toBeGreaterThan(2 - DEFAULT_RIPPLES.amplitude - 1e-9);
      expect(value).toBeLessThan(2 + DEFAULT_RIPPLES.amplitude + 1e-9);
    }
  });

  it("has no step in it at the clipmap's base cell", () => {
    let worst = 0;
    for (let x = -30; x < 30; x += 0.15) {
      worst = Math.max(worst, Math.abs(ripples(x + 0.15, 0) - ripples(x, 0)));
    }
    expect(worst).toBeLessThan(0.05);
  });
});
