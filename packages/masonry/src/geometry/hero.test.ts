import { describe, expect, it } from "vitest";
import { blockMesh } from "./block.js";
import { heroBlockMesh, HERO_EDGE } from "./hero.js";
import { verifyMesh } from "./mesh.js";

const SURFACE = {
  texture: "stone.limestone.ashlar",
  uvTileM: 1.2,
  amplitudeM: 0.06,
  tint: [0.78, 0.75, 0.67] as const,
};

const CASING = { length: 2.43, height: 1.46, depth: 1.4, batter: 1.46 * (5.5 / 7), seed: 42 };

describe("the hero block", () => {
  it("is the same solid as the plain block, subdivided", () => {
    const plain = blockMesh(CASING, SURFACE);
    const hero = heroBlockMesh(CASING, SURFACE);
    expect(plain.triangles).toBe(12);
    expect(hero.triangles).toBeGreaterThan(plain.triangles * 10);
    expect(hero.faceNames).toEqual(plain.faceNames);
    expect(hero.uvTileM).toBe(plain.uvTileM);
  });

  it("erodes inside its amplitude, which is the number the planarity check uses", () => {
    const hero = heroBlockMesh(CASING, SURFACE);
    expect(verifyMesh(hero)).toEqual([]);
    const heights = [...hero.positions.filter((_, index) => index % 3 === 1)];
    // The bed stays on the bed and the top stays at the top: erosion moves the
    // surface by centimetres, it does not resize the block.
    expect(Math.min(...heights)).toBeGreaterThan(-SURFACE.amplitudeM);
    expect(Math.max(...heights)).toBeLessThan(CASING.height + SURFACE.amplitudeM);
  });

  it("subdivides at the spec's edge length", () => {
    expect(Math.round(CASING.length / HERO_EDGE)).toBe(8);
    expect(heroBlockMesh({ ...CASING, edge: HERO_EDGE }, SURFACE).triangles).toBeGreaterThan(0);
  });

  it("is the same block every run, and a different block for a different seed", () => {
    const first = [...heroBlockMesh(CASING, SURFACE).positions];
    const again = [...heroBlockMesh(CASING, SURFACE).positions];
    const other = [...heroBlockMesh({ ...CASING, seed: 43 }, SURFACE).positions];
    expect(again).toEqual(first);
    expect(other).not.toEqual(first);
  });

  it("keeps its UVs on one projection over the whole face", () => {
    // A per-quad projection restarts the UVs every 0.30 m cell, which would put a
    // 0.30 m tile on the face whatever the texture's own size is.
    const hero = heroBlockMesh(CASING, SURFACE);
    const front = [...hero.uvs.slice(0, 8)];
    const span = Math.max(...front.filter((_, index) => index % 2 === 0)) - Math.min(...front.filter((_, index) => index % 2 === 0));
    expect(span * hero.uvTileM).toBeGreaterThan(HERO_EDGE * 2);
  });

  it("rules its chamfer strips at the bevel width, and holds it along the face", () => {
    const bevel = 0.008;
    const hero = heroBlockMesh({ ...CASING, bevel }, SURFACE);
    const cross = bevel / Math.SQRT2;
    const point = (index: number): number[] => [
      hero.positions[index * 3] as number,
      hero.positions[index * 3 + 1] as number,
      hero.positions[index * 3 + 2] as number,
    ];

    const widths: number[] = [];
    for (let triangle = 0; triangle < hero.triangles; triangle += 1) {
      if (hero.faceTag[triangle] !== 2) continue;
      const corners = [0, 1, 2].map((corner) => hero.indices[triangle * 3 + corner] as number);
      const edges = [0, 1, 2].map((edge) => {
        const a = point(corners[edge] as number);
        const b = point(corners[(edge + 1) % 3] as number);
        return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      });
      widths.push(Math.min(...edges));
    }

    // Four sides, eight segments each, two triangles per quad.
    expect(widths).toHaveLength(4 * 8 * 2);
    // The median is the bevel over root two, which is what a 45 degree chamfer
    // measures across. The ends are wider because the battered block's ends are
    // trapezoids, so the ring is offset along a slanted edge and not a level one.
    const sorted = [...widths].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)] as number;
    expect(median).toBeCloseTo(cross, 3);
    expect(Math.max(...widths)).toBeLessThan(cross * 3);
  });

  it("draws a chamfer only when it is asked for", () => {
    const plain = heroBlockMesh(CASING, SURFACE);
    const bevelled = heroBlockMesh({ ...CASING, bevel: 0.008 }, SURFACE);
    expect([...plain.faceTag].every((tag) => tag !== 2)).toBe(true);
    expect(bevelled.triangles).toBeGreaterThan(plain.triangles);
  });
});
