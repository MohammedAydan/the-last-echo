/**
 * The block, in two modes: a box, and a box whose outer face is battered.
 *
 * The batter is the only thing that makes a piece casing rather than ashlar, so
 * it is one parameter on one face rather than a second generator. Seked 5.5 is
 * the slope the casing courses were laid at: 5.5 palms of run per 7 palms of
 * rise, which is 51 degrees 50 minutes from the horizontal.
 *
 * LOD0 is twelve triangles. Wear, the 4 mm joint and the 2 mm nosing are normal
 * map and texture work, not geometry: at 1.17 mm per pixel the finest detail the
 * stone can show is already finer than a 2 mm lip.
 */
import type { FaceName, FaceTag } from "../channels.js";
import { MeshBuilder, type FaceSpec, type MeshData, type UvBreak, NO_BREAK, type Vec3 } from "./mesh.js";

/** Palms of run per palm of rise on the casing's outer face. */
export const SEKED = 5.5;

/** Horizontal run per metre of rise, from the seked. */
export const BATTER_RUN = SEKED / 7;

/** The same slope as an angle from the horizontal, for the record and for a test. */
export const BATTER_DEGREES = (Math.atan(1 / BATTER_RUN) * 180) / Math.PI;

/**
 * How far a block's outer face may lean back before its top is too thin to cut.
 *
 * This is a real limit, not a taste: the seked's 51.84 degrees takes 1.147 m off
 * the depth over a 1.46 m course, and the block is only 0.93 m deep, so a
 * first-course casing block cannot be battered to the pyramid's face and still
 * have a back. The slope is capped at the depth it can afford, and the caller is
 * told which of the two numbers it got, because a wall at 65 degrees is a
 * revetment and should not be described as a pyramid face.
 */
export const batterFor = (
  height: number,
  depth: number,
  minimumTopDepth = 0.25,
): { run: number; capped: boolean; degrees: number } => {
  const wanted = height * BATTER_RUN;
  const allowed = Math.max(0, depth - minimumTopDepth);
  const run = Math.min(wanted, allowed);
  return { run, capped: run < wanted - 1e-9, degrees: (Math.atan(height / run) * 180) / Math.PI };
};

export interface BlockParams {
  /** Along x, before the piece is placed. */
  readonly length: number;
  /** Along y, from the base. */
  readonly height: number;
  /** Along z, front to back. */
  readonly depth: number;
  /** Run of the outer (+z) face over the block's full height; 0 is a box. */
  readonly batter?: number;
}

/** The six faces of an axis-aligned box, counter-clockwise seen from outside. */
export const boxFaces = (min: Vec3, max: Vec3, tag: FaceTag = "plain"): FaceSpec[] => {
  const [x0, y0, z0] = min;
  const [x1, y1, z1] = max;
  const face = (name: FaceName, corners: readonly [Vec3, Vec3, Vec3, Vec3]): FaceSpec => ({ name, corners, tag });
  return [
    face("front", [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]),
    face("back", [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]]),
    face("left", [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]]),
    face("right", [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]]),
    face("top", [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]]),
    face("bottom", [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]]),
  ];
};

/**
 * The faces of a block whose +z face leans back over its height.
 *
 * The ends become trapezoids and the front becomes a plane at 51 degrees. No
 * face is subdivided: the batter is a shape, not a curvature, so the silhouette
 * carries it and the twelve triangles stay twelve.
 */
export const blockFaces = (params: BlockParams): FaceSpec[] => {
  const { length, height, depth } = params;
  const batter = params.batter ?? 0;
  const halfLength = length / 2;
  const halfDepth = depth / 2;
  const frontBottom = halfDepth;
  const frontTop = halfDepth - batter;
  const face = (name: FaceName, corners: readonly [Vec3, Vec3, Vec3, Vec3]): FaceSpec => ({
    name,
    corners,
    tag: "plain",
  });
  return [
    face("front", [
      [-halfLength, 0, frontBottom],
      [halfLength, 0, frontBottom],
      [halfLength, height, frontTop],
      [-halfLength, height, frontTop],
    ]),
    face("back", [
      [halfLength, 0, -halfDepth],
      [-halfLength, 0, -halfDepth],
      [-halfLength, height, -halfDepth],
      [halfLength, height, -halfDepth],
    ]),
    face("left", [
      [-halfLength, 0, -halfDepth],
      [-halfLength, 0, frontBottom],
      [-halfLength, height, frontTop],
      [-halfLength, height, -halfDepth],
    ]),
    face("right", [
      [halfLength, 0, frontBottom],
      [halfLength, 0, -halfDepth],
      [halfLength, height, -halfDepth],
      [halfLength, height, frontTop],
    ]),
    face("top", [
      [-halfLength, height, frontTop],
      [halfLength, height, frontTop],
      [halfLength, height, -halfDepth],
      [-halfLength, height, -halfDepth],
    ]),
    face("bottom", [
      [-halfLength, 0, -halfDepth],
      [halfLength, 0, -halfDepth],
      [halfLength, 0, frontBottom],
      [-halfLength, 0, frontBottom],
    ]),
  ];
};

export interface BlockSurface {
  readonly texture: string;
  readonly uvTileM: number;
  readonly amplitudeM: number;
  /** Linear tint, baked into vertex colour because a merged mesh has no uniforms. */
  readonly tint: readonly [number, number, number];
  readonly uvBreak?: UvBreak;
}

/** One block, as a mesh with its base at y 0 and its centre on the origin. */
export const blockMesh = (params: BlockParams, surface: BlockSurface): MeshData => {
  const builder = new MeshBuilder(surface.uvTileM, surface.amplitudeM, [surface.texture]);
  const material = builder.material(surface.texture);
  for (const face of blockFaces(params)) {
    builder.addFace(face, material, surface.tint, surface.uvBreak ?? NO_BREAK);
  }
  return builder.build();
};
