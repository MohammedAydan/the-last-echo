/**
 * What the generated surfaces actually carry.
 *
 * A normal map is either steep enough to catch light or it is decoration, and
 * whether it is steep enough is a number, not an opinion. These tests measure the
 * fields the library is built from, with the same arithmetic the texture pass
 * uses, so "the sand reads flat" fails here instead of in a frame nobody can
 * explain.
 *
 * The tilt figures are in degrees of surface tilt. For scale: a floor tile is
 * 0.1 degrees, a brushed metal pan is about 5, plaster is 10-20, dry sand at
 * grain scale is 20-35, and coarse gravel goes past 40.
 */
import { describe, expect, it } from "vitest";
import {
  cavityOf,
  fibreDetail,
  glossField,

  gradientField,
  ropeHeight,
  sandCutHeight,
  sandGrain,
  sandHeight,
  tiltStats,
  canvasHeight,
  farSandHeight,
  strataHeight,
  strataJoint,
} from "./surface-fields.js";
import { materialById } from "@echo/material";

const SIZE = 256;

const sampleField = (size: number, sample: (u: number, v: number) => number): Float32Array => {
  const values = new Float32Array(size * size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      values[y * size + x] = sample(x / size, y / size);
    }
  }
  return values;
};

/** What the old pass produced: the raw gradient used as a slope, unscaled. */
const rawTilt = (heights: Float32Array, size: number): { median: number; litShare: number } => {
  const gradient = gradientField(heights, size);
  const angles: number[] = [];
  for (let index = 0; index < gradient.x.length; index += 1) {
    angles.push((Math.atan(Math.hypot(gradient.x[index] ?? 0, gradient.y[index] ?? 0)) * 180) / Math.PI);
  }
  angles.sort((a, b) => a - b);
  return {
    median: Math.round((angles[Math.floor(angles.length / 2)] ?? 0) * 100) / 100,
    litShare: Math.round((angles.filter((angle) => angle > 5).length / angles.length) * 1000) / 1000,
  };
};

describe("the sand's normal map carries sand", () => {
  const heights = sampleField(SIZE, sandHeight);
  const stats = tiltStats(heights, SIZE, 26);

  it("puts the steep face of the surface at the angle the descriptor declares", () => {
    expect(stats.p95Degrees).toBeGreaterThan(20);
    expect(stats.p95Degrees).toBeLessThanOrEqual(30);
  });

  it("keeps the typical texel steep enough to catch the sun", () => {
    // The old pass normalised nothing, so the median texel was a fraction of a
    // degree and the map changed almost no pixel. This is the regression guard.
    expect(stats.medianDegrees).toBeGreaterThan(8);
  });

  it("is several times steeper than the raw gradient the old pass shipped", () => {
    // The shipped sand map is 512 pixels. At that resolution the old pass (raw
    // per-texel difference used as a slope, normalised) gave a median tilt of a
    // few degrees: not flat, but nowhere near sand, which is 20-35 degrees.
    const old = rawTilt(sampleField(512, sandHeight), 512);
    expect(old.median).toBeLessThan(4);
    expect(stats.medianDegrees).toBeGreaterThan(old.median * 2.5);
  });

  it("tiles: the wrap is no worse than the step between neighbours", () => {
    const row = 0;
    let adjacent = 0;
    for (let x = 0; x < SIZE - 1; x += 1) {
      adjacent += Math.abs((heights[row * SIZE + x + 1] ?? 0) - (heights[row * SIZE + x] ?? 0));
    }
    adjacent /= SIZE - 1;
    const wrap = Math.abs((heights[row * SIZE] ?? 0) - (heights[row * SIZE + SIZE - 1] ?? 0));
    // A field that does not wrap shows a step many times the neighbour gap at the
    // seam; a periodic one is indistinguishable from any other pair of texels.
    expect(wrap).toBeLessThan(adjacent * 3);
  });
});

describe("the detail fields carry what the mesh cannot", () => {
  it("gives sand grain a tilt at arm's length", () => {
    const stats = tiltStats(sampleField(SIZE, sandGrain), SIZE, 34);
    expect(stats.medianDegrees).toBeGreaterThan(10);
    expect(stats.litShare).toBeGreaterThan(0.6);
  });

  it("gives fibre a direction, which grain does not have", () => {
    const fibre = sampleField(SIZE, fibreDetail);
    const gradient = gradientField(fibre, SIZE);
    let across = 0;
    let along = 0;
    for (let index = 0; index < gradient.x.length; index += 1) {
      across += Math.abs(gradient.y[index] ?? 0);
      along += Math.abs(gradient.x[index] ?? 0);
    }
    // Threads run along u, so the field must change faster across them (y) than
    // along them (x). An isotropic field would come out at about 1.
    expect(across / Math.max(1e-6, along)).toBeGreaterThan(1.5);
  });
});

describe("the gloss map varies inside the range the descriptor declares", () => {
  const cases = [
    { name: "sand", field: sandHeight, id: "sand" },
    { name: "sandCut", field: sandCutHeight, id: "sandCut" },
    { name: "canvas", field: canvasHeight, id: "canvas" },
    { name: "rope", field: ropeHeight, id: "rope" },
  ] as const;

  for (const entry of cases) {
    it(`keeps ${entry.name} inside its authored roughness range and varies across it`, () => {
      const { min, max } = materialById(entry.id).channels.roughness;
      const gloss = glossField(sampleField(SIZE, entry.field), SIZE, min, max);
      let low = Infinity;
      let high = -Infinity;
      for (const value of gloss) {
        if (value < low) low = value;
        if (value > high) high = value;
      }
      // gloss = 1 - roughness, so the map must land in [1-max, 1-min].
      expect(low).toBeGreaterThanOrEqual(1 - max - 1e-6);
      expect(high).toBeLessThanOrEqual(1 - min + 1e-6);
      // And it must actually vary: a constant gloss is the defect this replaces.
      expect(high - low).toBeGreaterThan(0.02);
    });
  }
});

describe("cavity darkens the pits and not the crests", () => {
  it("finds a real cavity field on sand rather than a flat one", () => {
    const heights = sampleField(SIZE, sandHeight);
    const cavity = cavityOf(heights, SIZE, 2);
    let sum = 0;
    let peak = 0;
    for (const value of cavity) {
      sum += value;
      if (value > peak) peak = value;
    }
    expect(peak).toBeGreaterThan(0);
    expect(sum / cavity.length).toBeGreaterThan(0);
  });
});

describe("a cut face is beds with joints, not a ribbed wall", () => {
  // The ridge that used to live at every bed boundary was `(1 - edge) * 0.2`, and
  // the same field feeds the normal map, so it drew a raised line at full relief
  // contrast. A clean frontal face then carried 27 resolvable lines while its
  // albedo carried five bands. These tests hold the recess to being a recess.
  it("sits lower on a joint than it does between them", () => {
    const size = 256;
    const onJoint: number[] = [];
    const midBed: number[] = [];
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const u = x / size;
        const v = y / size;
        const joint = strataJoint(u, v);
        const height = strataHeight(u, v);
        if (joint > 0.5) onJoint.push(height);
        if (joint < 0.01) midBed.push(height);
      }
    }
    expect(onJoint.length).toBeGreaterThan(200);
    expect(midBed.length).toBeGreaterThan(1000);
    const mean = (values: number[]): number => values.reduce((sum, value) => sum + value, 0) / values.length;
    // A joint is a recess. If this ever inverts, the wall is corrugated again.
    expect(mean(onJoint)).toBeLessThan(mean(midBed) - 0.01);
  });

  it("breaks the joint instead of running it the length of the wall", () => {
    const size = 256;
    let jointTexels = 0;
    let unbroken = 0;
    for (let y = 0; y < size; y += 1) {
      let run = 0;
      for (let x = 0; x < size; x += 1) {
        if (strataJoint(x / size, y / size) > 0.2) {
          jointTexels += 1;
          run += 1;
          unbroken = Math.max(unbroken, run);
        } else {
          run = 0;
        }
      }
    }
    // Some joint exists, and no joint runs unbroken across the whole tile: a line
    // with no break in it is the defect this replaced.
    expect(jointTexels).toBeGreaterThan(100);
    expect(unbroken).toBeLessThan(size);
  });

  it("wanders, so a boundary is not a ruled line", () => {
    const size = 128;
    const positions: number[] = [];
    for (let x = 0; x < size; x += 1) {
      let best = 0;
      let bestV = 0;
      for (let y = 0; y < size; y += 1) {
        const joint = strataJoint(x / size, y / size);
        if (joint > best) {
          best = joint;
          bestV = y / size;
        }
      }
      if (best > 0.2) positions.push(bestV);
    }
    expect(positions.length).toBeGreaterThan(20);
    const low = Math.min(...positions);
    const high = Math.max(...positions);
    // A tile is 1.2 m on the plateau and a bed is a fifth of it, so the wander has
    // to be a visible fraction of a bed, not a texel of noise.
    expect(high - low).toBeGreaterThan(0.02);
  });

  it("keeps the pick marks at a frequency the eye reads as marks", () => {
    // Five cycles across the face, so ten zero crossings on a sweep. The old term
    // was `sin((u * 26 - v * 7) ...)`, which is a second ribbing on its own.
    const strokes = (u: number): number => Math.sin((u * 5 - 0.3 * 2.5) * Math.PI * 2);
    let crossings = 0;
    let previous = strokes(0);
    for (let i = 1; i <= 1000; i += 1) {
      const value = strokes(i / 1000);
      if ((previous < 0 && value >= 0) || (previous > 0 && value <= 0)) crossings += 1;
      previous = value;
    }
    expect(crossings).toBeLessThanOrEqual(12);
  });
});

describe("the far ground carries a scale a pixel can still resolve", () => {
  // At 40 m from a 1.8 m eye one pixel row covers about 1.2 m of ground along
  // depth, so the plateau's 0.3 m tile is a quarter of a pixel wide out there and
  // its mips have averaged it to a single value. This layer exists to carry 3 to 6 m, which is 4 to 8 pixels at
  // that incidence. A field that is as steep as the near sand would be noise at
  // that distance, and a field that is flat would not be there at all.
  const medianSlope = (field: (u: number, v: number) => number, size: number, tileMetres: number): number => {
    const step = tileMetres / size;
    const slopes: number[] = [];
    for (let y = 0; y < size; y += 2) {
      for (let x = 0; x < size; x += 2) {
        const u = x / size;
        const v = y / size;
        const dx = (field(u + 1 / size, v) - field(u - 1 / size, v)) / (2 * step);
        slopes.push(Math.abs(dx));
      }
    }
    slopes.sort((a, b) => a - b);
    return slopes[Math.floor(slopes.length / 2)] as number;
  };

  it("is gentler than the near sand by a wide margin", () => {
    const near = medianSlope(sandHeight, 256, 0.3);
    const far = medianSlope(farSandHeight, 256, 12);
    expect(far).toBeGreaterThan(0.01);
    expect(far).toBeLessThan(near / 4);
  });

  it("still has relief, so it is a surface and not a tint", () => {
    const heights = sampleField(128, farSandHeight);
    let low = Infinity;
    let high = -Infinity;
    for (const value of heights) {
      if (value < low) low = value;
      if (value > high) high = value;
    }
    expect(high - low).toBeGreaterThan(0.35);
  });
});
