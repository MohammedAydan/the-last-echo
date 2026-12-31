import { describe, expect, it } from "vitest";
import {
  rayHitsPyramid,
  shadowLevelFor,
  shadowTermAt,
  type PyramidPlacement,
} from "../../packages/game-runtime/src/visuals/pyramid-shadow.js";
import type { PyramidSpec } from "../../packages/game-runtime/src/visuals/skyline.js";

/** Khafre, as the level places it: the tallest thing in the skyline. */
const KHAFRE: PyramidSpec = { id: "khafre", bearing: 306, distance: 804, base: 215.25, height: 136.4, peak: 0.049 };

/** The same direction `site.ts` builds, so the test does not import the engine. */
const sunDirection = (azimuthDeg: number, elevationDeg: number): [number, number, number] => {
  const azimuth = (azimuthDeg * Math.PI) / 180;
  const elevation = (elevationDeg * Math.PI) / 180;
  return [
    Math.sin(azimuth) * Math.cos(elevation),
    Math.sin(elevation),
    Math.cos(azimuth) * Math.cos(elevation),
  ];
};

const placed = (spec: PyramidSpec, x: number, y: number, z: number): PyramidPlacement[] => [{ spec, x, y, z }];

/** The march the analytic test replaced, kept as the reference it is checked against. */
const insidePyramid = (dx: number, dy: number, dz: number, spec: PyramidSpec): boolean => {
  if (dy < 0 || dy > spec.height) return false;
  const half = (spec.base / 2) * (1 - (1 - spec.peak) * (dy / spec.height));
  return Math.abs(dx) <= half && Math.abs(dz) <= half;
};

const marched = (
  x: number,
  y: number,
  z: number,
  placements: readonly PyramidPlacement[],
  sun: readonly [number, number, number],
  step = 0.05,
): number => {
  const [sx, sy, sz] = sun;
  for (const { spec, x: px, y: py, z: pz } of placements) {
    const limit = spec.height / sy + spec.base;
    for (let t = step; t <= limit; t += step) {
      if (insidePyramid(x - px + sx * t, y - py + sy * t, z - pz + sz * t, spec)) return 0;
    }
  }
  return 1;
};

describe("the pyramids' baked shadow", () => {
  it("shadows the footprint and nothing else under a sun straight overhead", () => {
    const placements = placed(KHAFRE, 0, 0, 0);
    const sun = sunDirection(0, 90);
    expect(shadowTermAt(0, 0, 0, placements, sun)).toBe(0);
    expect(shadowTermAt(0, 0, 400, placements, sun)).toBe(1);
  });

  it("throws the shadow the measured sun length, not a guess", () => {
    // 19.16 degrees is the disc in qwantani_late_afternoon_puresky, sampled the way
    // `sampleSun` samples it. height / tan(elevation) is 392.6 m for Khafre.
    const sun = sunDirection(0, 19.16);
    const placements = placed(KHAFRE, 0, 0, 0);
    const length = KHAFRE.height / Math.tan((19.16 * Math.PI) / 180);
    expect(length).toBeCloseTo(392.6, 0);
    // The sun sits at +z, so the shadow falls toward -z. Just inside the tip is
    // shadowed, well past it is lit.
    expect(shadowTermAt(0, 0, -length + 10, placements, sun)).toBe(0);
    expect(shadowTermAt(0, 0, -length - 40, placements, sun)).toBe(1);
    // And the shadow is the width of the base, not of the sun.
    expect(shadowTermAt(120, 0, -100, placements, sun)).toBe(1);
    expect(shadowTermAt(100, 0, -100, placements, sun)).toBe(0);
  });

  it("agrees with a 5 cm march over the whole reach", () => {
    const sun = sunDirection(14, 19.16);
    const placements = placed(KHAFRE, 0, 0, 0);
    let checked = 0;
    let shadowed = 0;
    for (let x = -260; x <= 260; x += 40) {
      for (let z = -460; z <= 260; z += 40) {
        const analytic = shadowTermAt(x, 0, z, placements, sun);
        expect(analytic, `(${x}, ${z})`).toBe(marched(x, 0, z, placements, sun));
        checked += 1;
        if (analytic === 0) shadowed += 1;
      }
    }
    // The comparison is only worth something if both sides found a shadow.
    expect(checked).toBeGreaterThan(200);
    expect(shadowed).toBeGreaterThan(20);
  });

  it("prices the shadow from the sun and the ambient, not from a constant", () => {
    // The bake is worth it on the sky the level now names, and was not on the old one.
    expect(shadowLevelFor(19.16, 3.0, 0.18)).toBeCloseTo(0.155, 3);
    expect(shadowLevelFor(1.93, 3.0, 0.18)).toBeCloseTo(0.64, 2);
    // A higher ambient means a lighter shadow, monotonically.
    expect(shadowLevelFor(19.16, 3.0, 0.36)).toBeGreaterThan(shadowLevelFor(19.16, 3.0, 0.18));
  });

  it("does not shadow anything for a sun on or below the horizon", () => {
    const placements = placed(KHAFRE, 0, 0, 0);
    expect(rayHitsPyramid(0, 0, -400, KHAFRE, 0, 0, 1)).toBe(false);
    expect(shadowTermAt(0, 0, -400, placements, [0, 0, 1])).toBe(1);
  });
});
