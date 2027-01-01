import { describe, expect, it } from "vitest";
import { createRipples, DEFAULT_RIPPLES } from "./ripples.js";

const flat = (): number => 0;
const ripples = createRipples(flat, { ...DEFAULT_RIPPLES, radius: 60 });

/** The direction the train runs across: its crests are perpendicular to it. */
const TRAIN = [0.86, 0.51] as const;

describe("wind ripples", () => {
  it("runs its train crest to crest at the configured wavelength", () => {
    // Along the train's own axis the field is periodic, and the warp moves the
    // crests without moving their average spacing. Autocorrelation finds it.
    const step = 0.01;
    const samples: number[] = [];
    for (let t = 0; t < 40; t += step) samples.push(ripples(TRAIN[0] * t, TRAIN[1] * t));
    const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
    const centred = samples.map((v) => v - mean);
    let best = -Infinity;
    let bestLag = 0;
    for (let lag = Math.round(4 / step); lag < Math.round(8 / step); lag += 1) {
      let sum = 0;
      for (let i = 0; i + lag < centred.length; i += 1) sum += centred[i]! * centred[i + lag]!;
      const value = sum / (centred.length - lag);
      if (value > best) {
        best = value;
        bestLag = lag;
      }
    }
    expect(bestLag * step).toBeGreaterThan(5.4);
    expect(bestLag * step).toBeLessThan(6.4);
  });

  it("stays inside its own amplitude", () => {
    for (let x = -20; x <= 20; x += 0.05) {
      for (let z = -20; z <= 20; z += 0.5) {
        expect(Math.abs(ripples(x, z))).toBeLessThanOrEqual(DEFAULT_RIPPLES.amplitude + 1e-9);
      }
    }
  });

  it("does not repeat inside fifty metres", () => {
    // One train is periodic on its own, so the repeat is broken by the crest
    // warp and the patch mask rather than by a second wavelength: the field must
    // not come back on itself at any lag under fifty metres.
    const step = 0.02;
    const samples: number[] = [];
    for (let i = 0; i < 4000; i += 1) samples.push(ripples(i * step, 0));
    const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
    const variance = samples.reduce((a, b) => a + (b - mean) ** 2, 0) / samples.length;
    let worst = 0;
    for (let lag = 25; lag < 2500; lag += 1) {
      let cov = 0;
      for (let i = 0; i + lag < samples.length; i += 1) cov += ((samples[i] as number) - mean) * ((samples[i + lag] as number) - mean);
      const correlation = cov / ((samples.length - lag) * variance);
      worst = Math.max(worst, correlation);
    }
    console.log(`worst lag correlation under 50 m: ${worst.toFixed(3)}`);
    expect(worst).toBeLessThan(0.92);
  });

  it("keeps the sand inside the slope a wind ripple actually has", () => {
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
    console.log(`worst slope: ${((worst * 180) / Math.PI).toFixed(2)} degrees`);
    expect((worst * 180) / Math.PI).toBeLessThan(10.5);
  });

  it("wanders: the crest line is not a straight line", () => {
    // A single train without the warp is parallel lines for as far as the eye
    // follows, which is a ploughed field. The check is the crest's own position:
    // walk one period along the train's axis at several offsets across it, and
    // the crest has to land somewhere else each time.
    const amp = DEFAULT_RIPPLES.amplitude;
    const positions: number[] = [];
    for (const offset of [0, 2.0, 4.0, 6.0, 8.0]) {
      const at = (u: number): number => ripples(TRAIN[0] * u - TRAIN[1] * offset, TRAIN[1] * u + TRAIN[0] * offset);
      let best = -Infinity;
      let bestT = 0;
      for (let t = 0; t < 5.9; t += 0.01) {
        // Only a stretch the patch mask has left rippled counts as a crest.
        const value = at(t);
        if (value > best) {
          best = value;
          bestT = t;
        }
      }
      if (best > 0.6 * amp) positions.push(bestT);
    }
    const spread = Math.max(...positions) - Math.min(...positions);
    console.log(`crest position across 8 m: ${positions.map((p) => p.toFixed(2)).join(", ")} (spread ${spread.toFixed(2)} m)`);
    expect(positions.length).toBeGreaterThanOrEqual(3);
    expect(spread).toBeGreaterThan(0.5);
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
    const bound = DEFAULT_RIPPLES.amplitude;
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
    console.log(`worst cell step: ${(worst * 100).toFixed(2)} cm`);
    expect(worst).toBeLessThan(0.05);
  });
});
