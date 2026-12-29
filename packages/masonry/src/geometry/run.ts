/**
 * A run: one course of blocks laid end to end along x.
 *
 * Block lengths come from the course function, so a run of one course is a set
 * of megaliths 2.2 to 3.7 m long rather than a wall of equal bricks. The joint
 * is 4 mm, which is a gap the eye reads as a joint and a merge group does not
 * need geometry to show.
 *
 * The picks are seeded from the run's identity, so the same run lays the same
 * blocks every time it is generated, and two runs do not lay the same pattern.
 */
import { blockLength, type Course } from "../course.js";
import { MeshBuilder, type MeshData, type Vec3 } from "./mesh.js";
import { blockFaces, type BlockSurface } from "./block.js";

/** The joint between two blocks in a run, in metres. */
export const JOINT = 0.004;

/** mulberry32: small, seeded, and the same answer on every machine. */
const nextUnit = (state: { value: number }): number => {
  state.value = (state.value + 0x6d2b79f5) >>> 0;
  let t = state.value;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** A stable seed from a name, so a run's blocks do not depend on call order. */
export const seedOf = (name: string): number => {
  let hash = 0x811c9dc5;
  for (let index = 0; index < name.length; index += 1) {
    hash ^= name.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
};

export interface RunParams {
  /** How long the run is along x, in metres. */
  readonly length: number;
  /** The course this run is part of: its height and depth come from here. */
  readonly course: Course;
  /** Names the run for the seed; the same name lays the same blocks. */
  readonly name: string;
  /** Which way the run is laid; -1 starts at the far end. */
  readonly direction?: 1 | -1;
  /** Run of each block's outer face over its height; 0 is an ashlar run. */
  readonly batter?: number;
  /**
   * Front-to-back depth of each block, when the placement's footprint knows it
   * better than the course does: a casing block is cut 1.40 m deep so the seked
   * fits behind a 0.25 m back, where the course's own depth is 0.93 m.
   */
  readonly depth?: number;
}

export interface RunBlock {
  /** Centre of the block's footprint along the run. */
  readonly centreX: number;
  readonly length: number;
  readonly height: number;
  readonly depth: number;
  readonly index: number;
}

/**
 * The blocks a run is made of, laid from one end.
 *
 * The last block is trimmed to the run's length rather than overhanging it: a
 * block that runs past the end of its wall is the classic tell of a generator
 * that lays until it is done.
 */
export const runBlocks = (params: RunParams): readonly RunBlock[] => {
  const { length, course, name } = params;
  const direction = params.direction ?? 1;
  const state = { value: seedOf(name) };
  const blocks: RunBlock[] = [];
  let laid = 0;
  let index = 0;
  while (laid < length - JOINT) {
    const wanted = Math.min(blockLength(course.index, nextUnit(state)), length - laid);
    blocks.push({
      centreX: direction * (laid + wanted / 2),
      length: wanted,
      height: course.height,
      depth: params.depth ?? course.depth,
      index,
    });
    laid += wanted + JOINT;
    index += 1;
  }
  // A run that ends on a sliver reads as a mistake, because it is one: the last
  // block is a 0.59 m chip beside three 2.5 m megaliths. Where the remainder is
  // shorter than one course, it goes into the block before it rather than
  // standing on its own.
  const last = blocks[blocks.length - 1];
  if (blocks.length > 1 && last !== undefined && last.length < course.height) {
    const previous = blocks[blocks.length - 2] as RunBlock;
    blocks[blocks.length - 2] = {
      ...previous,
      length: previous.length + last.length + JOINT,
      centreX: previous.centreX + (direction * (last.length + JOINT)) / 2,
    };
    blocks.pop();
  }
  return blocks;
};

/** The run as one mesh, base at y 0, laid along x from the origin. */
export const runMesh = (params: RunParams, surface: BlockSurface): MeshData => {
  const builder = new MeshBuilder(surface.uvTileM, surface.amplitudeM, [surface.texture]);
  const material = builder.material(surface.texture);
  for (const block of runBlocks(params)) {
    const faces = blockFaces({
      length: block.length,
      height: block.height,
      depth: block.depth,
      batter: params.batter ?? 0,
    });
    for (const face of faces) {
      builder.addFace(
        {
          name: face.name,
          tag: face.tag,
          corners: face.corners.map((corner) => [
            corner[0] + block.centreX,
            corner[1],
            corner[2],
          ]) as unknown as readonly [Vec3, Vec3, Vec3, Vec3],
        },
        material,
        surface.tint,
      );
    }
  }
  return builder.build();
};
