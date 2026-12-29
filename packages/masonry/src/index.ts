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
