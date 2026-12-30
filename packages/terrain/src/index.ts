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
  PLATEAU_BENCHES,
  RELIEF_SPAN,
  RELIEF_WARP,
  type Bounds,
  type Cut,
  type ReliefNotch,
  type ReliefWorld,
} from "./relief.js";
export { benchHeight, benchRisers, createBenches, type BenchRun } from "./benches.js";
export { pitFloorHeight } from "./floor.js";
export {
  buildClipmap,
  buildClipmapLevel,
  clipmapStats,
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
