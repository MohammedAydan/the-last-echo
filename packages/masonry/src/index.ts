/**
 * @echo/masonry — the generated kit's numbers, separated from its geometry.
 *
 * Nothing here touches an engine or a mesh. The course function, the foundation
 * rules and the measured placements are what a test can hold; the geometry that
 * consumes them lands in the runtime, where it can be rendered and looked at.
 */
export {
  COURSE_TOP,
  COURSE_BASE,
  BLOCK_DEPTH,
  DEPTH_TAPER,
  courseHeight,
  courseDepth,
  blockLength,
  coursesFor,
  type Course,
} from "./course.js";
export {
  MIN_INSET,
  FLOOR_TOLERANCE,
  FALLBACK_SINK,
  onFloor,
  labelFor,
  MissingFloorError,
  missingFloorsIn,
  baseFor,
  keepsInset,
} from "./foundation.js";
export {
  PIT_FLOOR,
  TRENCH_FLOOR,
  STAIR_RIM,
  STAIR_DROP,
  STAIR_RISER,
  PLACEMENTS,
  CUT_PIECES,
  type MasonryPlacement,
} from "./placements.js";
export {
  FACE_TAGS,
  TRIANGLE_CHANNELS,
  MESH_CHANNELS,
  FACE_NAMES,
  SURFACES,
  surfaceFor,
  isCarved,
  type FaceTag,
  type TriangleChannel,
  type MeshChannel,
  type FaceName,
  type PieceSurface,
} from "./channels.js";

/**
 * The schema's own list, re-exported rather than repeated.
 *
 * A copy of these strings is how `stacked` came to be missing from a checker
 * that was supposed to catch exactly that. The value lives in
 * `@echo/shared-contracts` (`level-manifest.ts`); this is the same array, so a
 * sixth kind reaches every consumer the moment the schema gains it.
 */
export { FOUNDATION_KINDS, type FoundationKind } from "@echo/shared-contracts";

export {
  MeshBuilder,
  verifyMesh,
  planeOf,
  axesOf,
  NO_BREAK,
  type MeshData,
  type FaceSpec,
  type UvBreak,
  type MeshProblem,
  type Vec3,
} from "./geometry/mesh.js";
export {
  SEKED,
  BATTER_RUN,
  BATTER_DEGREES,
  batterFor,
  boxFaces,
  blockFaces,
  blockMesh,
  type BlockParams,
  type BlockSurface,
} from "./geometry/block.js";
export { stairBoxes, stairMesh, type StairParams } from "./geometry/step.js";
export { heroBlockMesh, HERO_EDGE, type HeroParams } from "./geometry/hero.js";
export { JOINT, seedOf, runBlocks, runMesh, type RunParams, type RunBlock } from "./geometry/run.js";
export { placeMesh, projectionOf, smoothNormals, type UvProjection } from "./geometry/mesh.js";
export {
  CASING_DEPTH,
  CASING_BASE_DEPTH,
  BATCH,
  batchDrawCalls,
  batchColliders,
  stairPiece,
  entityPiece,
  isKitPiece,
  generatedAssetIds,
  type Aabb,
  type GroupPiece,
} from "./geometry/groups.js";
