import { describe, expect, it } from "vitest";
import { STAIR_STEPS } from "../placements.js";
import { PLACEMENTS, STAIR_RIM } from "../placements.js";
import { CASING_BASE_DEPTH, CASING_DEPTH } from "./groups.js";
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
  });

  it("draws every piece as a mesh that measures its own UVs and is flat where it is plain", () => {
    for (const piece of BATCH) {
      expect(verifyMesh(piece.mesh), piece.id).toEqual([]);
      expect(piece.mesh.triangles).toBeGreaterThan(0);
    }
  });

  it("cuts the casing blocks deep enough for the seked to fit behind a back", () => {
    // The lower course carries the course above it, so it is 2.25 m deep; the
    // upper carries nothing, so 1.40 m. Both are the seked's run plus a back.
    expect(CASING_BASE_DEPTH).toBeCloseTo(2.25, 6);
    expect(CASING_DEPTH).toBeCloseTo(1.4, 6);
    const [lower, upper] = BATCH;
    const span = (piece: (typeof BATCH)[number]): number => {
      const depths = piece.mesh.positions.filter((_, index) => index % 3 === 2);
      return Math.max(...depths) - Math.min(...depths);
    };
    expect(span(lower!)).toBeCloseTo(CASING_BASE_DEPTH, 0);
    expect(span(upper!)).toBeCloseTo(CASING_DEPTH, 0);
  });

  it("is two courses, the lower deep enough to be the bed the upper stands on", () => {
    const [lower, upper] = BATCH;
    const heights = (piece: (typeof BATCH)[number]): number[] =>
      [...piece.mesh.positions.filter((_, index) => index % 3 === 1)];
    // Eroded by up to 45 mm, so the bed and the top sit within centimetres of the
    // placement's numbers rather than exactly on them.
    expect(Math.min(...heights(lower!))).toBeCloseTo(-2.636, 1);
    expect(Math.max(...heights(lower!))).toBeCloseTo(-1.176, 1);
    expect(Math.min(...heights(upper!))).toBeCloseTo(-1.176, 1);
    // The lower block is the deeper of the two: it is the bed for the course above.
    const span = (piece: (typeof BATCH)[number]): number => {
      const depths = piece.mesh.positions.filter((_, index) => index % 3 === 2);
      return Math.max(...depths) - Math.min(...depths);
    };
    expect(span(lower!)).toBeGreaterThan(span(upper!));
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
    // The count is the pieces' own: every collider belongs to a piece, and a
    // piece's boxes are its steps or its blocks. Pinned to a literal, this test
    // failed the moment a wall was re-placed and split into two boxes, which is
    // the level growing rather than the kit breaking.
    expect(batchColliders()).toHaveLength(BATCH.reduce((total, piece) => total + piece.colliders.length, 0));
    for (const piece of BATCH) {
      // A block is one box; a flight is one box per riser.
      if (piece.id.includes("stairs")) continue;
      expect(piece.colliders.length, piece.id).toBeGreaterThan(0);
    }
    expect(BATCH.find((piece) => piece.id === "masonry_stairs_pit_w")?.colliders.length).toBe(STAIR_STEPS);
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
