/**
 * The batch's pieces, placed where they were measured and grouped for merging.
 *
 * Every number here comes from `PLACEMENTS`, which came from sampling the ground
 * at each footprint. Nothing in this file decides where a piece stands; it turns
 * a placement and a course into a mesh and the boxes a collider needs.
 *
 * Colliders are generated from the piece's own parameters and sit on top of the
 * cut floors and walls that already exist: no kit collider is a floor and none
 * is a cut wall, and the lowest one is the base of the piece it belongs to.
 */
import { coursesFor, type Course } from "../course.js";
import { PLACEMENTS, STAIR_RISER, STAIR_STEPS, type MasonryPlacement } from "../placements.js";
import { surfaceFor, type PieceSurface } from "../channels.js";
import { batterFor, type BlockSurface } from "./block.js";
import { placeMesh, type MeshData, type Vec3 } from "./mesh.js";
import { runBlocks, runMesh, seedOf } from "./run.js";
import { heroBlockMesh } from "./hero.js";
import { mergeMeshes } from "./mesh.js";
import { stairBoxes, stairMesh } from "./step.js";

export interface Aabb {
  readonly min: Vec3;
  readonly max: Vec3;
}

export interface GroupPiece {
  /** The placement's id, so a draw call can be traced back to a measured piece. */
  readonly id: string;
  /** Which merged mesh this piece is drawn in. One group is one draw call. */
  readonly group: string;
  /** World space, ready to merge. */
  readonly mesh: MeshData;
  readonly colliders: readonly Aabb[];
}

/** The casing block's depth: 1.147 m of batter at a 1.46 m course, plus a 0.25 m back. */
export const CASING_DEPTH = 1.4;

/** The lower course's depth: the seked's 1.147 m of run plus the 1.10 m bed above it needs. */
export const CASING_BASE_DEPTH = 2.25;

const placementById = (id: string): MasonryPlacement => {
  const found = PLACEMENTS.find((piece) => piece.id === id);
  if (found === undefined) throw new Error(`groups: no placement named ${id}`);
  return found;
};

const blockSurface = (surface: PieceSurface, uvBreakOffset = 0): BlockSurface => ({
  texture: surface.texture,
  uvTileM: surface.uvTileM,
  amplitudeM: surface.amplitudeM ?? 0,
  tint: [0.78 + uvBreakOffset, 0.75, 0.67],
});

/** A run of one course filling a placement's footprint, and the boxes it collides with. */
const coursePiece = (
  id: string,
  courseIndex: number,
  group: string,
  batter = true,
  hero = false,
): GroupPiece => {
  const placement = placementById(id);
  const surface = surfaceFor(placement.asset);
  const course: Course = coursesFor(2.8)[courseIndex] as Course;
  const [x0, z0, x1, z1] = placement.footprint;
  const length = x1 - x0;
  // The footprint is the measured truth for how deep a piece is: the casing's
  // 1.40 m carries the seked's 1.147 m of run and a 0.25 m back behind it.
  const depth = z1 - z0;
  const slope = batter ? batterFor(course.height, depth) : { run: 0 };
  // The depth goes to the blocks as well as to the mesh: a hero block is built
  // from its own parameters, so a block that only knows the course's depth is
  // 0.93 m deep however deep the run was told to be.
  const blocks = runBlocks({ length, course, name: id, depth });
  const surfaceRow = blockSurface(surface);
  const mesh = hero
    ? mergeMeshes(
        blocks.map((block, index) =>
          placeMesh(
            heroBlockMesh(
              {
                length: block.length,
                height: block.height,
                depth: block.depth,
                batter: slope.run,
                seed: seedOf(`${id}:${index}`),
                groupPrefix: `${id}:${index}`,
              },
              surfaceRow,
            ),
            [block.centreX, 0, 0],
          ),
        ),
      )
    : runMesh({ length, course, name: id, batter: slope.run, depth }, surfaceRow);
  const base = placement.position[1];
  const centreZ = z1 - depth / 2;

  return {
    id,
    group,
    mesh: placeMesh(mesh, [x0, base, centreZ], placement.yaw),
    colliders: blocks.map((block) => {
      const from = x0 + (block.centreX - block.length / 2);
      return {
        min: [from, base, z1 - depth] as Vec3,
        max: [from + block.length, base + block.height, z1] as Vec3,
      };
    }),
  };
};

/** The stair: one mesh for the flight, one collider per step. */
export const stairPiece = (): GroupPiece => {
  const placement = placementById("masonry_stairs_pit_w");
  const surface = surfaceFor(placement.asset);
  const [x0, z0, x1, z1] = placement.footprint;
  const width = z1 - z0;
  const rise = STAIR_RISER;
  // Six risers over the notch's own run. The footprint is the flight plus the
  // tread that lands on the floor, so there is one more tread than there are
  // risers: seven treads for six risers is what a flight that ends on a floor
  // looks like. Derived from the footprint rather than from a constant, so the
  // mesh and the colliders follow the placement if the notch's run ever moves.
  const count = STAIR_STEPS;
  const tread = (x1 - x0) / (count + 1);
  const params = { width, rise, tread, count };
  const mesh = stairMesh(params, blockSurface(surface));
  const base = placement.position[1];
  const centreZ = (z0 + z1) / 2;

  return {
    id: placement.id,
    group: "steps",
    mesh: placeMesh(mesh, [x0, base, centreZ], placement.yaw),
    colliders: stairBoxes(params).map((box) => ({
      min: [x0 + box.min[0], base + box.min[1], centreZ + box.min[2]] as Vec3,
      max: [x0 + box.max[0], base + box.max[1], centreZ + box.max[2]] as Vec3,
    })),
  };
};

/**
 * The batch: the two casing courses, the three ashlar runs and the stair.
 *
 * The casing is two courses, as the cut exposes: 1.46 m and 1.40 m, 2.85 m of
 * face against a 2.8 m pit. What makes that possible is depth, not setback: the
 * lower block is cut 2.25 m deep, so its top is still 1.103 m deep after the
 * seked has taken its 1.147 m of run, and that is the bed the upper course
 * stands on. Both backs sit at or near the cut wall's face at z 2.64, and the
 * lower course's front reaches z 4.89 into a floor rectangle that runs to 11.36.
 */
export const BATCH: readonly GroupPiece[] = [
  coursePiece("masonry_casing_lower", 0, "casing-lower", true, true),
  coursePiece("masonry_casing_upper", 1, "casing-upper", true, true),
  coursePiece("masonry_ashlar_a", 0, "ashlar-a", false),
  coursePiece("masonry_ashlar_b", 0, "ashlar-b", false),
  coursePiece("masonry_ashlar_c", 0, "ashlar-c", false),
  stairPiece(),
];

/** How many draw calls the batch costs: one per merge group, before chert splits. */
export const batchDrawCalls = (): number => new Set(BATCH.map((piece) => piece.group)).size;

/** Every collider in the batch, flattened. */
export const batchColliders = (): readonly Aabb[] => BATCH.flatMap((piece) => piece.colliders);

/**
 * The piece a level entity asks for, or nothing.
 *
 * A generated piece has no file, so a level cannot point at one through the asset
 * registry. It points at it by name instead: an entity whose id is one of the
 * kit's placements gets the mesh and the colliders the kit measured, and every
 * other id is left alone for the loader to resolve as it always has. That keeps
 * the scene hook a lookup rather than a schema, and it means the answer to "is
 * this a kit piece" lives in one place.
 *
 * Returns `undefined` rather than throwing: a scene asks this for every entity it
 * meets, and a prop is not an error.
 */
export const entityPiece = (id: string): GroupPiece | undefined => BATCH.find((piece) => piece.id === id);

/** True when the kit owns this id. What a scene hook guards on before anything else. */
export const isKitPiece = (id: string): boolean => entityPiece(id) !== undefined;

/**
 * The asset ids the kit generates, for whoever builds the loader's resolver.
 *
 * A resolver that takes this set can skip file resolution for a piece that has no
 * file, without importing the kit and without a prefix rule: an id that is not in
 * the set is an unknown asset and fails loudly, which is what a typo should do.
 */
export const generatedAssetIds = (): readonly string[] => [...new Set(PLACEMENTS.map((piece) => piece.asset))].sort();
