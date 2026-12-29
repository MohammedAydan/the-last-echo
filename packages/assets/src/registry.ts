/**
 * Registry lookup. Pure over the parsed manifest: no file system, no network.
 * The caller decides where the JSON came from; this module decides what it means.
 */
import type { AssetId, AssetRegistry, AssetRegistryEntry, LodLevel } from "@echo/shared-contracts";

export interface RegistryHit {
  readonly entry: AssetRegistryEntry;
}

export type RegistryLookup =
  | { readonly ok: true; readonly entry: AssetRegistryEntry }
  | { readonly ok: false; readonly error: { readonly code: RegistryErrorCode; readonly message: string } };

export type RegistryErrorCode = "unknown-asset" | "not-ready" | "no-lod";

export const createRegistry = (data: AssetRegistry): AssetRegistry => data;

export const findEntry = (registry: AssetRegistry, assetId: string): AssetRegistryEntry | undefined =>
  registry.assets.find((entry) => entry.assetId === assetId);

/**
 * Resolve an id the way a loader would: it must exist, and a caller that needs
 * to ship it may ask for "ready" only. A pending asset that resolves is how a
 * half-imported model reaches a build.
 */
export const resolveAsset = (
  registry: AssetRegistry,
  assetId: string,
  options: { readonly requireReady?: boolean } = {},
): RegistryLookup => {
  const entry = findEntry(registry, assetId);
  if (entry === undefined) {
    return { ok: false, error: { code: "unknown-asset", message: `${assetId}: no registry entry` } };
  }
  if (options.requireReady === true && entry.status !== "ready") {
    return { ok: false, error: { code: "not-ready", message: `${assetId}: status is "${entry.status}", not "ready"` } };
  }
  return { ok: true, entry };
};

/** Every id a level may reference: ready entries only, in manifest order. */
export const readyAssetIds = (registry: AssetRegistry): readonly AssetId[] =>
  registry.assets.filter((entry) => entry.status === "ready").map((entry) => entry.assetId);

/** Tiers the entry ships, lightest last, so a caller can walk them in order. */
export const lodTiers = (entry: AssetRegistryEntry): readonly LodLevel[] =>
  [...(entry.lods ?? [])].sort((a, b) => a.level - b.level);
