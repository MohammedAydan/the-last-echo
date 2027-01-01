/**
 * @echo/terrain — heightfield sampling and periodic noise.
 *
 * Landed in TypeScript first, with the existing noise moved unchanged, so the
 * port to `crates/terrain` can be checked against a suite that already passes.
 * See docs/ARCHITECTURE.md section 2 on landing order.
 */
export { fbm, mod } from "./noise.js";
export {
  createRelief,
  PIT_STAIR_NOTCH,
  RELIEF_SPAN,
  RELIEF_WARP,
  type Bounds,
  type Cut,
  type ReliefNotch,
  type ReliefWorld,
} from "./relief.js";
export { createEdgeRidge, EDGE_CREST_INSIDE_METRES, EDGE_INNER_METRES, EDGE_OUTER_METRES, EDGE_RISER, EDGE_TREAD, type EdgeRidgeOptions } from "./ridge.js";
export { pitFloorHeight } from "./floor.js";
export { createHeightCache, HEIGHT_QUANTUM, type HeightCache } from "./heights.js";
export {
  buildClipmap,
  buildClipmapLevel,
  clipmapStats,
  groundUvWarp,
  GROUND_UV_WARP_METRES,
  GROUND_UV_WARP_AMPLITUDE,
  placeLevels,
  levelLayout,
  DEFAULT_CLIPMAP,
  type ClipmapConfig,
  type ClipmapOptions,
  type ClipmapStats,
  type LevelGeometry,
  type LevelPlacement,
  type RecentreResult,
  type Rect,
} from "./clipmap.js";
export { createRipples, DEFAULT_RIPPLES, type RippleOptions } from "./ripples.js";
export { createGround, sampleFootprint, type CutSurface, type FootprintSample, type GroundSample, type GroundWorld } from "./ground.js";
