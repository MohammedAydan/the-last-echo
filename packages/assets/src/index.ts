/**
 * @echo/assets - asset ids, registry lookup, licence records, LOD choice,
 * manifest diffing and the structural checks a GLB has to pass.
 *
 * The boundary: this package never fetches, decodes, uploads or does runtime
 * network IO, and it never imports the engine. Bytes come in, findings come out.
 */
export {
  createRegistry,
  findEntry,
  readyAssetIds,
  resolveAsset,
  lodTiers,
  type RegistryErrorCode,
  type RegistryLookup,
} from "./registry.js";
export { AUDIO_BYTE_CEILING, checkAudioRegistry, type AudioProblem } from "./audio.js";
export { auditLicences, parseCsv, parseLicenceRows, type LicenceAuditReport, type LicenceRow } from "./licences.js";
export {
  LOD_FLOOR_TRIANGLES,
  LOD_MAX_RATIO_OF_PREVIOUS,
  lodBudgets,
  pickLod,
  type LodBudget,
} from "./lod.js";
export { diffRegistries, formatDiff, type EntryChange, type FieldChange, type RegistryDiff } from "./manifest-diff.js";
export { parseGlb, imageBytes, type GlbContainer, type GltfJson } from "./gltf/container.js";
export { readImageSize, type ImageSize } from "./gltf/texture.js";
export {
  DEFAULT_MAX_TEXTURE_PIXELS,
  validateGlb,
  type IssueCode,
  type ValidateOptions,
  type ValidationIssue,
} from "./gltf/validate.js";
export {
  checkDimensions,
  dimensionTable,
  type DimensionProblem,
  type DimensionReport,
  type DimensionRow,
  type DimensionSource,
  type DimensionTable,
} from "./dimensions.js";
export {
  DEFAULT_LOD_HYSTERESIS_METRES,
  carrySwitchDistances,
  chooseLodTier,
  lodLadder,
  type LodSelection,
  type LodSelectionOptions,
  type LodTier,
} from "./lod.js";
