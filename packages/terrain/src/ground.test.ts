import { describe, expect, it } from "vitest";
import { createGround, sampleFootprint, type CutSurface } from "./ground.js";
import type { Cut } from "./relief.js";

const bounds = { x: 800, z: 120 };
const pit: Cut = { x0: -10, x1: 10, z0: -6, z1: 6 };
const floor: CutSurface = {
  covers: (x, z) => x > pit.x0 && x < pit.x1 && z > pit.z0 && z < pit.z1,
  height: () => -2.8,
};
const ground = createGround({ bounds, cuts: [pit], surfaces: [floor] });

describe("ground sample", () => {
  it("says which surface it found, so a cut cannot be read as ground", () => {
    const inside = ground(0, 0);
    const outside = ground(200, 40);
    expect(inside.kind).toBe("cut");
    expect(outside.kind).toBe("plateau");
  });

  it("carries the cut's floor height, not a placeholder zero", () => {
    const sample = ground(0, 0);
    expect(sample.kind).toBe("cut");
    expect(sample.height).toBeCloseTo(-2.8, 6);
  });

  it("distinguishes a cut from ground that genuinely sits at zero", () => {
    // The plateau edge fades to exactly zero; that is ground, not a cut.
    const atEdge = ground(-400, 0);
    expect(atEdge.kind).toBe("plateau");
    expect(Math.abs(atEdge.height ?? Number.NaN)).toBe(0);
    // Same height, different answer: this is the whole point of the tag.
    const inCut = createGround({ bounds, cuts: [pit] })(0, 0);
    expect(inCut.kind).toBe("cut-no-floor");
    expect(inCut.height).toBeNull();
    expect(inCut.kind).not.toBe(atEdge.kind);
  });

  it("reports a cut with no floor as having no height at all", () => {
    // Not "cut at zero": a caller that reads a height without matching on the
    // kind has to fail to compile rather than stand a player on nothing.
    const bare = createGround({ bounds, cuts: [pit] })(0, 0);
    expect(bare.kind).toBe("cut-no-floor");
    expect(bare.height).toBeNull();
  });

  it("says so in a footprint that touches a cut with no floor", () => {
    const sampled = sampleFootprint(createGround({ bounds, cuts: [pit] }), -2, -2, 2, 2, 4);
    expect(sampled.hasMissingFloor).toBe(true);
  });

  it("returns the plateau relief outside every cut", () => {
    const sample = ground(60, 20);
    expect(sample.kind).toBe("plateau");
    expect(Math.abs(sample.height ?? Number.NaN)).toBeLessThan(0.5);
  });

  it("gives the same height as the relief sampler it wraps", () => {
    const reliefOnly = createGround({ bounds });
    const withCuts = createGround({ bounds, cuts: [pit], surfaces: [floor] });
    for (const [x, z] of [[200, 40], [-300, -50], [30, 10]] as const) {
      const relief = reliefOnly(x, z).height;
      const withCut = withCuts(x, z).height;
      expect(relief).not.toBeNull();
      expect(withCut).not.toBeNull();
      expect(withCut as number).toBeCloseTo(relief as number, 9);
    }
  });
});

describe("footprint across a cut edge", () => {
  // The masonry case: a trench whose cut starts at z = 6.80, and a 0.9 m wall
  // that was authored at z 6.35..7.25, so half of it hung over the cut.
  const trench: Cut = { x0: -8, x1: 3, z0: 6.8, z1: 10.2 };
  const trenchFloor: CutSurface = {
    covers: (x, z) => x > trench.x0 && x < trench.x1 && z > trench.z0 && z < trench.z1,
    height: () => -2.4,
  };
  const ground = createGround({ bounds, cuts: [trench], surfaces: [trenchFloor] });

  it("reports a footprint that crosses the edge as straddling", () => {
    const sample = sampleFootprint(ground, -2, 6.35, -1.1, 7.25);
    expect(sample.straddles).toBe(true);
    expect(sample.allCut).toBe(false);
    expect(sample.allPlateau).toBe(false);
  });

  it("reports the overhanging piece as held by the floor it overhangs", () => {
    const sample = sampleFootprint(ground, -2, 6.35, -1.1, 7.25);
    expect(sample.lowest).toBeCloseTo(-2.4, 6);
    expect(sample.highest).toBeGreaterThan(-0.6);
  });

  it("reports a footprint fully inside the cut as all cut", () => {
    const moved = sampleFootprint(ground, -2, 6.9, -1.1, 7.8);
    expect(moved.allCut).toBe(true);
    expect(moved.straddles).toBe(false);
    expect(moved.highest).toBeCloseTo(-2.4, 6);
  });

  it("reports a footprint clear of the cut as all plateau", () => {
    const clear = sampleFootprint(ground, -2, 2, -1.1, 3);
    expect(clear.allPlateau).toBe(true);
    expect(clear.straddles).toBe(false);
  });
});
