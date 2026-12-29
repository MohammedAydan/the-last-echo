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
});
