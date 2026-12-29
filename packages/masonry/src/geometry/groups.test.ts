import { describe, expect, it } from "vitest";
import { PLACEMENTS, STAIR_RIM } from "../placements.js";
import { CASING_DEPTH } from "./groups.js";
import { verifyMesh } from "./mesh.js";
import { BATCH, batchColliders, batchDrawCalls, stairPiece } from "./groups.js";

describe("the batch", () => {
  it("is the six pieces of this PR, in six merge groups", () => {
    expect(BATCH.map((piece) => piece.id)).toEqual([
      "masonry_casing_lower",
      "masonry_casing_upper",
      "masonry_ashlar_a",
      "masonry_ashlar_b",
      "masonry_ashlar_c",
      "masonry_stairs_pit_w",
    ]);
    expect(batchDrawCalls()).toBe(6);
  });

  it("draws the casing as the hero block, not as boxes", () => {
    // Five blocks at twelve triangles is sixty, and a wall of sixty triangles
    // reads as one box. This is the assertion that stops the wiring being
    // removed by a later tidy-up.
    const casing = BATCH[0]!;
    expect(casing.id).toBe("masonry_casing_lower");
    expect(casing.mesh.triangles).toBeGreaterThan(1000);
    expect(casing.mesh.triangles % 5).toBe(0);
  });

  it("draws every piece as a mesh that measures its own UVs and is flat where it is plain", () => {
    for (const piece of BATCH) {
      expect(verifyMesh(piece.mesh), piece.id).toEqual([]);
      expect(piece.mesh.triangles).toBeGreaterThan(0);
    }
  });

  it("cuts the casing block deep enough for the seked to fit behind a back", () => {
    // 1.147 m of run at a 1.46 m course, plus 0.25 m of back.
    expect(CASING_DEPTH).toBeCloseTo(1.4, 6);
    const lower = BATCH[0]!;
    const depths = lower.mesh.positions.filter((_, index) => index % 3 === 2);
    expect(Math.max(...depths) - Math.min(...depths)).toBeCloseTo(CASING_DEPTH, 6);
  });

  it("is one exposed course whose top is the shelf the next one was stripped from", () => {
    const casing = BATCH[0]!;
    const heights = casing.mesh.positions.filter((_, index) => index % 3 === 1);
    expect(Math.min(...heights)).toBeCloseTo(-2.619, 3);
    expect(Math.max(...heights)).toBeCloseTo(-1.159, 3);
    // The top is shorter than the bottom by the batter's run, so the exposed face
    // is continuous at 51.84 degrees and the shelf is where the next bed was.
    const depths = casing.mesh.positions.filter((_, index) => index % 3 === 2);
    // Eroded, so the span is the depth plus the displacement, not the depth exactly.
    expect(Math.max(...depths) - Math.min(...depths)).toBeCloseTo(CASING_DEPTH, 0);
  });

  it("lands the stair on the rim at its head and the pit floor at its foot", () => {
    const stair = stairPiece();
    const heights = [...stair.mesh.positions.filter((_, index) => index % 3 === 1)];
    expect(Math.max(...heights)).toBeCloseTo(STAIR_RIM, 2);
    const placement = PLACEMENTS.find((piece) => piece.id === "masonry_stairs_pit_w")!;
    expect(Math.min(...heights)).toBeCloseTo(placement.position[1], 3);
  });
});

describe("the colliders", () => {
  it("are one per step and one per block, and nothing else", () => {
    // 5 + 5 blocks of casing, 1 + 2 + 1 ashlar blocks, 12 steps.
    expect(batchColliders()).toHaveLength(26);
  });

  it("declare no floor and no cut wall: every one starts at its piece's base", () => {
    for (const piece of BATCH) {
      const base = PLACEMENTS.find((entry) => entry.id === piece.id)!.position[1];
      for (const collider of piece.colliders) {
        expect(collider.min[1], piece.id).toBeGreaterThanOrEqual(base - 1e-6);
        expect(collider.max[1]).toBeGreaterThan(collider.min[1]);
      }
    }
  });

  it("covers each piece's own footprint and no more", () => {
    for (const piece of BATCH) {
      const [x0, z0, x1, z1] = PLACEMENTS.find((entry) => entry.id === piece.id)!.footprint;
      for (const collider of piece.colliders) {
        expect(collider.min[0]).toBeGreaterThanOrEqual(x0 - 1e-6);
        expect(collider.max[0]).toBeLessThanOrEqual(x1 + 1e-6);
        expect(collider.min[2]).toBeGreaterThanOrEqual(z0 - 1e-6);
        expect(collider.max[2]).toBeLessThanOrEqual(z1 + 1e-6);
      }
    }
  });
});
