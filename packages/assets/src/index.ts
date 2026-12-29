/**
 * @echo/assets - asset ids, registry lookup, licence records, LOD choice and
 * manifest diffing.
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
export { auditLicences, parseCsv, parseLicenceRows, type LicenceAuditReport, type LicenceRow } from "./licences.js";
export {
  LOD_FLOOR_TRIANGLES,
  LOD_MAX_RATIO_OF_PREVIOUS,
  lodBudgets,
  pickLod,
  type LodBudget,
  type LodEntry,
} from "./lod.js";
export { diffRegistries, formatDiff, type EntryChange, type FieldChange, type RegistryDiff } from "./manifest-diff.js";
