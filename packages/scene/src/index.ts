/**
 * @echo/scene — the scene format: the storage-to-runtime transform and the seam
 * the game loads through.
 *
 * Not to be confused with the engine's idea of a scene. Nothing here knows what a
 * mesh, a light or a material is; this package decides what a level *is*.
 */
export { bakeLevel, serializeBakedLevel } from "./bake.js";
export { loadBakedLevel, type LoadBakedResult } from "./load.js";
export { summarizeUnpacked, type UnpackedSummary } from "./unpacked.js";
export {
  BAKED_FORMAT_VERSION,
  type BakedAudioEmitter,
  type BakedAudioZone,
  type BakedAudioZoneShape,
  type BakedCollider,
  type BakedEnvironment,
  type BakedEntity,
  type BakedLevel,
  type BakedSpawn,
  type BakedStructure,
  type BakedWorldBounds,
} from "./types.js";
