import { describe, expect, it } from "vitest";
import { createRipples, DEFAULT_RIPPLES } from "./ripples.js";

const flat = (): number => 0;
const ripples = createRipples(flat, { ...DEFAULT_RIPPLES, radius: 60 });

/** The direction the main train runs across: its crests are perpendicular to it. */
const TRAIN = [0.86, 0.51] as const;

describe("wind ripples", () => {
  it("runs its main train crest to crest at the configured wavelength", () => {
    // Along the train's own axis the main train is exactly periodic; the crossing
    // train rides on top of it, so a zero-crossing count measures the sum of the
    // two and not either one. Autocorrelation finds the period that repeats.
    const step = 0.005;
    const samples: number[] = [];
    for (let t = 0; t < 12; t += step) samples.push(ripples(TRAIN[0] * t, TRAIN[1] * t));
    const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
    const centred = samples.map((v) => v - mean);
    let best = 0;
    let bestLag = 0;
    for (let lag = Math.round(0.3 / step); lag < Math.round(1.2 / step); lag += 1) {
      let sum = 0;
      for (let i = 0; i + lag < centred.length; i += 1) sum += centred[i]! * centred[i + lag]!;
      const value = sum / (centred.length - lag);
      if (value > best) {
        best = value;
        bestLag = lag;
      }
    }
    expect(bestLag * step).toBeGreaterThan(0.6);
    expect(bestLag * step).toBeLessThan(0.9);
  });

  it("stays inside the sum of its two amplitudes", () => {
    const bound = DEFAULT_RIPPLES.amplitude + DEFAULT_RIPPLES.crossAmplitude;
    for (let x = -20; x <= 20; x += 0.05) {
      for (let z = -20; z <= 20; z += 0.5) {
        expect(Math.abs(ripples(x, z))).toBeLessThanOrEqual(bound + 1e-9);
      }
    }
  });

  it("keeps the sand inside the slope a wind ripple actually has", () => {
    // 13.6 degrees was the old field's steepest, which self-shadowed into brown
    // under a 22 degree sun. Sand is 5 to 10. This holds the steep end.
    const step = 0.05;
    let worst = 0;
    for (let i = 0; i < 160; i += 1) {
      for (let j = 0; j < 160; j += 1) {
        const x = i * step;
        const z = j * step;
        const gx = (ripples(x + step, z) - ripples(x - step, z)) / (2 * step);
        const gz = (ripples(x, z + step) - ripples(x, z - step)) / (2 * step);
        worst = Math.max(worst, Math.atan(Math.hypot(gx, gz)));
      }
    }
    expect((worst * 180) / Math.PI).toBeLessThan(10.5);
  });

  it("is not one wave: the surface's own slope points in every direction", () => {
    // A single sine train has a gradient along one axis only, so its crests run
    // straight forever - which is what the frame showed. Two crossing trains put
    // the gradient all round the compass, and that is what breaks the lines.
    const step = 0.05;
    const bins = new Array<number>(12).fill(0);
    for (let i = 0; i < 120; i += 1) {
      for (let j = 0; j < 120; j += 1) {
        const x = i * step;
        const z = j * step;
        const gx = (ripples(x + step, z) - ripples(x - step, z)) / (2 * step);
        const gz = (ripples(x, z + step) - ripples(x, z - step)) / (2 * step);
        if (Math.hypot(gx, gz) < 0.02) continue;
        const angle = ((Math.atan2(gz, gx) + Math.PI) / (2 * Math.PI)) * 12;
        bins[Math.min(11, Math.floor(angle))]! += 1;
      }
    }
    expect(bins.filter((count) => count > 20).length).toBeGreaterThanOrEqual(10);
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
    const bound = DEFAULT_RIPPLES.amplitude + DEFAULT_RIPPLES.crossAmplitude;
    for (let x = -4; x <= 4; x += 0.1) {
      const value = withRipples(x, 1);
      expect(value).toBeGreaterThan(2 - bound - 1e-9);
      expect(value).toBeLessThan(2 + bound + 1e-9);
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
