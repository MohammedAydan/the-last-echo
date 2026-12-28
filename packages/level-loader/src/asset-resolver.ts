/**
 * Asset ID resolution: registry lookup, path safety, duplicate detection.
 *
 * AGENTS.md: "Do not accept arbitrary absolute paths from the frontend" and
 * "Every runtime asset must have a manifest entry". Both rules are enforced
 * here, on data, before anything reaches the renderer or the Rust host.
 */
import { err, issue, ok, type AssetId, type AssetRegistry, type AssetRegistryEntry, type ContractIssue, type Result } from "@echo/shared-contracts";

export interface ResolvedAsset {
  readonly assetId: AssetId;
  readonly kind: AssetRegistryEntry["kind"];
  readonly status: AssetRegistryEntry["status"];
  /** URL the runtime fetches, relative to the served asset root. */
  readonly url: string;
  /** Whether this asset casts a shadow, when the registry says so explicitly. */
  readonly shadowCaster?: boolean;
  /** Lighter copies of the same asset, resolved to fetchable URLs. */
  readonly lods?: readonly { readonly level: number; readonly url: string; readonly triangles?: number }[];
  readonly triangles?: number;
}

export interface ResolveOptions {
  /** Builds and release checks set this; dev tooling can resolve pending assets to report on them. */
  readonly requireReady?: boolean;
}

// .hdr is an equirectangular sky; the engine reads it as RGBE for image-based
// lighting. .exr is deliberately absent: PlayCanvas 2.25 has no EXR parser.
const RUNTIME_PATH = /^assets\/runtime\/[a-z0-9_]+(?:\/[a-z0-9_]+)*\.(?:glb|ktx2|hdr|ogg|wav|json)$/;

/**
 * Rejects traversal, absolute paths, backslashes and anything outside
 * assets/runtime/. Returns the URL to fetch.
 */
export const toRuntimeUrl = (path: string): Result<string, ContractIssue> => {
  if (path.includes("..")) {
    return err(issue("runtimePath", "path.traversal", `runtime path "${path}" must not contain ".."`));
  }
  if (path.includes("\\")) {
    return err(issue("runtimePath", "path.separator", `runtime path "${path}" must use forward slashes`));
  }
  if (path.startsWith("/")) {
    return err(issue("runtimePath", "path.absolute", `runtime path "${path}" must be relative to the repository root`));
  }
  if (!RUNTIME_PATH.test(path)) {
    return err(issue("runtimePath", "path.not_runtime", `runtime path "${path}" must live under assets/runtime/ with an allowed extension`));
  }
  // Relative, not root-absolute: the game is served from a subpath on Pages
  // (and from any static host that is not at the domain root), so a leading
  // slash sends every asset fetch to the domain root and 404s the whole level.
  return ok(`./${path}`);
};

export interface AssetIndex {
  readonly entries: ReadonlyMap<string, AssetRegistryEntry>;
  readonly duplicateIds: readonly string[];
}

export const buildAssetIndex = (registry: AssetRegistry): AssetIndex => {
  const entries = new Map<string, AssetRegistryEntry>();
  const duplicates: string[] = [];
  for (const entry of registry.assets) {
    if (entries.has(entry.assetId)) {
      duplicates.push(entry.assetId);
      continue;
    }
    entries.set(entry.assetId, entry);
  }
  return { entries, duplicateIds: duplicates };
};

export class AssetResolver {
  private readonly index: AssetIndex;

  constructor(registry: AssetRegistry) {
    this.index = buildAssetIndex(registry);
  }

  get duplicates(): readonly string[] {
    return this.index.duplicateIds;
  }

  get size(): number {
    return this.index.entries.size;
  }

  /** Registry entries in a stable order, for tooling and validation reports. */
  list(): readonly AssetRegistryEntry[] {
    return [...this.index.entries.values()];
  }

  resolve(assetId: AssetId, options: ResolveOptions = {}): Result<ResolvedAsset, ContractIssue> {
    const entry = this.index.entries.get(assetId);
    if (entry === undefined) {
      return err(issue("asset", "asset.unknown", `asset "${assetId}" is not registered in the asset registry`));
    }
    if (options.requireReady === true && entry.status !== "ready") {
      return err(issue("asset", "asset.not_ready", `asset "${assetId}" is ${entry.status}; a shipping build needs status "ready"`));
    }
    const url = toRuntimeUrl(entry.runtimePath);
    if (!url.ok) return url;

    const lods: { level: number; url: string; triangles?: number }[] = [];
    for (const lod of entry.lods ?? []) {
      const lodUrl = toRuntimeUrl(lod.runtimePath);
      if (!lodUrl.ok) return lodUrl;
      lods.push({
        level: lod.level,
        url: lodUrl.value,
        ...(lod.triangles === undefined ? {} : { triangles: lod.triangles }),
      });
    }

    const resolved: ResolvedAsset = {
      assetId: entry.assetId,
      kind: entry.kind,
      status: entry.status,
      url: url.value,
      ...(entry.triangles === undefined ? {} : { triangles: entry.triangles }),
      ...(entry.shadowCaster === undefined ? {} : { shadowCaster: entry.shadowCaster }),
      ...(lods.length === 0 ? {} : { lods }),
    };
    return ok(resolved);
  }
}
