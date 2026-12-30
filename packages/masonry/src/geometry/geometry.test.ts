import { describe, expect, it } from "vitest";
import { coursesFor } from "../course.js";
import { BATTER_DEGREES, BATTER_RUN, batterFor, blockMesh, boxFaces } from "./block.js";
import { verifyMesh, MeshBuilder } from "./mesh.js";
import { runBlocks, runMesh } from "./run.js";
import { stairBoxes, stairMesh } from "./step.js";

const SURFACE = {
  texture: "stone.limestone.ashlar",
  uvTileM: 1.2,
  amplitudeM: 0.06,
  tint: [0.78, 0.75, 0.67] as const,
};

describe("the block", () => {
  it("is twelve triangles and six faces, and measures its own UVs", () => {
    const mesh = blockMesh({ length: 2.2, height: 1.46, depth: 0.93 }, SURFACE);
    expect(mesh.triangles).toBe(12);
    expect(mesh.faceNames).toEqual(["front", "back", "left", "right", "top", "bottom"]);
    expect(mesh.faceGroup).toHaveLength(mesh.triangles);
    expect(mesh.faceTag).toHaveLength(mesh.triangles);
    expect(mesh.faceMaterial).toHaveLength(mesh.triangles);
    expect(verifyMesh(mesh)).toEqual([]);
  });

  it("stores UVs in tile units, so a face's UV extent times the tile is the face", () => {
    const mesh = blockMesh({ length: 2.4, height: 1.2, depth: 0.6 }, SURFACE);
    const front = mesh.uvs.slice(0, 8);
    // The u components of the first four vertices, read as numbers: the buffer is
    // typed as possibly-undefined at an index, and a test knows these exist.
    const us = [0, 2, 4, 6].map((index) => front[index] as number);
    const uSpan = Math.max(...us) - Math.min(...us);
    expect(uSpan * mesh.uvTileM).toBeCloseTo(2.4, 6);
  });

  it("is battered at the seked where the block can afford it", () => {
    // Lightbody's casing stone: 0.65 m high, 0.93 m deep.
    const batter = batterFor(0.65, 0.93);
    expect(batter.capped).toBe(false);
    expect(batter.degrees).toBeCloseTo(51.8428, 3);
    expect(batter.run).toBeCloseTo(0.65 * BATTER_RUN, 6);
    expect(BATTER_DEGREES).toBeCloseTo(51.8428, 3);
  });

  it("says so when the depth cannot carry the seked", () => {
    // A 1.46 m course needs 1.147 m of run from a 0.93 m block. It gets what is
    // left above a 0.25 m top, which is a revetment slope and not a pyramid face.
    const batter = batterFor(1.46, 0.93);
    expect(batter.capped).toBe(true);
    expect(batter.run).toBeCloseTo(0.68, 6);
    expect(batter.degrees).toBeCloseTo(65.026, 2);
    const mesh = blockMesh({ length: 2.2, height: 1.46, depth: 0.93, batter: batter.run }, SURFACE);
    expect(verifyMesh(mesh)).toEqual([]);
  });
});

describe("the stair", () => {
  const params = { width: 1.4, rise: 2.589 / 12, tread: 0.3, count: 12 };

  it("lands on the floor it has to reach", () => {
    const boxes = stairBoxes(params);
    expect(boxes).toHaveLength(12);
    expect(boxes[0]?.max[1]).toBeCloseTo(2.589, 6);
    expect(boxes[11]?.max[1]).toBeCloseTo(2.589 / 12, 6);
    expect(boxes[11]?.max[0]).toBeCloseTo(3.6, 6);
  });

  it("is twelve solid boxes in one mesh, so one draw call and twelve colliders", () => {
    const mesh = stairMesh(params, SURFACE);
    expect(mesh.triangles).toBe(144);
    expect(verifyMesh(mesh)).toEqual([]);
  });
});

describe("the run", () => {
  const course = coursesFor(2.8)[0]!;

  it("fills its length exactly, joints included", () => {
    for (const length of [3.6, 4, 6, 14]) {
      const blocks = runBlocks({ length, course, name: `run-${length}` });
      const laid = blocks.reduce((total, block) => total + block.length, 0) + 0.004 * (blocks.length - 1);
      expect(laid).toBeCloseTo(length, 6);
    }
  });

  it("does not end on a sliver", () => {
    const blocks = runBlocks({ length: 6, course, name: "ashlar-b" });
    for (const block of blocks) expect(block.length).toBeGreaterThanOrEqual(course.height);
  });

  it("lays the same blocks for the same name and different ones for another", () => {
    const first = runBlocks({ length: 14, course, name: "casing-lower" }).map((block) => block.length);
    const again = runBlocks({ length: 14, course, name: "casing-lower" }).map((block) => block.length);
    const other = runBlocks({ length: 14, course, name: "casing-upper" }).map((block) => block.length);
    expect(again).toEqual(first);
    expect(other).not.toEqual(first);
  });

  it("merges to one mesh whose UVs measure every block", () => {
    const mesh = runMesh({ length: 14, course, name: "casing-lower" }, SURFACE);
    expect(mesh.triangles).toBe(12 * runBlocks({ length: 14, course, name: "casing-lower" }).length);
    expect(verifyMesh(mesh)).toEqual([]);
  });
});

describe("the builder", () => {
  it("counts one material per texture and reuses it", () => {
    const builder = new MeshBuilder(1.2, 0.06, []);
    expect(builder.material("stone.limestone.ashlar")).toBe(0);
    expect(builder.material("stone.limestone.chert")).toBe(1);
    expect(builder.material("stone.limestone.ashlar")).toBe(0);
    for (const face of boxFaces([0, 0, 0], [1, 1, 1])) {
      builder.addFace(face, 0, [1, 1, 1]);
    }
    const mesh = builder.build();
    expect(mesh.materials).toEqual(["stone.limestone.ashlar", "stone.limestone.chert"]);
    expect(mesh.triangles).toBe(12);
    expect(verifyMesh(mesh)).toEqual([]);
  });
});
