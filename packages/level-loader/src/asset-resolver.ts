/**
 * Asset ID resolution: registry lookup, path safety, duplicate detection.
 *
 * AGENTS.md: "Do not accept arbitrary absolute paths from the frontend" and
 * "Every runtime asset must have a manifest entry". Both rules are enforced
 * here, on data, before anything reaches the renderer or the Rust host.
 */
import { err, issue, ok, type AssetId, type AssetRegistry, type AssetRegistryEntry, type ContractIssue, type Result } from "@echo/shared-contracts";

interface ResolvedAssetCommon {
  readonly assetId: AssetId;
  readonly kind: AssetRegistryEntry["kind"];
  readonly status: AssetRegistryEntry["status"];
}

/** An asset the registry names a file for. */
export interface ResolvedFileAsset extends ResolvedAssetCommon {
  readonly source: "file";
  /** URL the runtime fetches, relative to the served asset root. */
  readonly url: string;
  /** Whether this asset casts a shadow, when the registry says so explicitly. */
  readonly shadowCaster?: boolean;
  /** Per-channel albedo multiplier, when the registry grades the texture. */
  readonly albedoGrade?: readonly [number, number, number];
  /**
   * Lighter copies of the same asset, resolved to fetchable URLs.
   *
   * This was declared and never assigned for as long as the switch has existed,
   * so `entity.asset.lods` was undefined for every asset, always — which also
   * meant the scene's rule "an asset that ships variants keeps its own entities"
   * never fired, and every LOD-capable prop was welded. A declared field that
   * nothing fills is a fact-shaped default.
   */
  readonly lods?: readonly {
    readonly level: number;
    readonly url: string;
    readonly triangles?: number;
    /** Measured one-pixel switch distance; absent means no measurement exists. */
    readonly switchDistanceM?: number;
  }[];
  readonly triangles?: number;
  /** Measured size in metres, in the asset's own frame; absent means unmeasured. */
  readonly bounds?: readonly [number, number, number];
  /** The centre of `bounds` in the asset's frame. */
  readonly boundsCentre?: readonly [number, number, number];
  /** Boxes that follow the shape, when one box around the prop is mostly air. */
  readonly boundsParts?: readonly {
    readonly size: readonly [number, number, number];
    readonly centre: readonly [number, number, number];
  }[];
}

/**
 * An asset built in code. There is no file, so there is no `url` field at all:
 * a caller that reaches for one gets a type error rather than a fetch that
 * fails at the far end. `requireFile` is the way back for the code that knows
 * it is holding a file.
 */
export interface ResolvedGeneratedAsset extends ResolvedAssetCommon {
  readonly source: "generated";
}

export type ResolvedAsset = ResolvedFileAsset | ResolvedGeneratedAsset;

/** Narrows to a file asset, and throws rather than inventing a URL for a generated one. */
export const requireFile = (asset: ResolvedAsset): ResolvedFileAsset => {
  if (asset.source !== "file") {
    throw new Error(`asset "${asset.assetId}" is generated in code and has no file to fetch`);
  }
  return asset;
};

export interface ResolveOptions {
  /** Builds and release checks set this; dev tooling can resolve pending assets to report on them. */
  readonly requireReady?: boolean;
}

// .hdr is an equirectangular sky; the engine reads it as RGBE for image-based
// lighting. .exr is deliberately absent: PlayCanvas 2.25 has no EXR parser.
const RUNTIME_PATH = /^assets\/runtime\/[a-z0-9_]+(?:\/[a-z0-9_]+)*\.(?:glb|ktx2|hdr|ogg|wav|webm|json)$/;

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

/**
 * Assets built in code rather than fetched.
 *
 * The registry is a list of files, and a kit piece has none: it is generated at
 * load time from parameters the level carries. Rather than invent registry
 * entries for things with no bytes, or split entities into two shapes, or claim
 * a reserved id prefix, the caller injects the set of ids it knows are
 * generated. An id that is not in the set resolves exactly as it always did, so
 * a typo fails loudly as an unknown asset instead of quietly becoming geometry.
 *
 * Nothing here imports the kit: the loader stays free of the packages that
 * generate geometry, and the set arrives from the one place that has both.
 */
export class AssetResolver {
  private readonly index: AssetIndex;
  private readonly generated: ReadonlySet<string>;

  constructor(registry: AssetRegistry, generated: readonly AssetId[] = []) {
    this.index = buildAssetIndex(registry);
    this.generated = new Set<string>(generated);
  }

  /** True when the id is one the caller declared as built in code. */
  isGenerated(assetId: AssetId): boolean {
    return this.generated.has(assetId);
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
    if (this.generated.has(assetId)) {
      // The id grammar already carries the namespace, so the kind is read from
      // the id rather than assumed. There is no file, so there is no url, and a
      // caller that reads one gets a type error instead of a failed fetch.
      const namespace = assetId.split(".")[0] as AssetRegistryEntry["kind"];
      return ok({ assetId, kind: namespace, status: "ready", source: "generated" });
    }
    const entry = this.index.entries.get(assetId);
    if (entry === undefined) {
      return err(issue("asset", "asset.unknown", `asset "${assetId}" is not registered in the asset registry`));
    }
    if (options.requireReady === true && entry.status !== "ready") {
      return err(issue("asset", "asset.not_ready", `asset "${assetId}" is ${entry.status}; a shipping build needs status "ready"`));
    }
    const url = toRuntimeUrl(entry.runtimePath);
    if (!url.ok) return url;

    // A tier with a bad path drops the tier, not the asset: the base mesh is
    // still shippable and a missing lighter copy costs triangles, not a prop.
    const lods = (entry.lods ?? []).flatMap((tier) => {
      const tierUrl = toRuntimeUrl(tier.runtimePath);
      if (!tierUrl.ok) return [];
      return [{
        level: tier.level,
        url: tierUrl.value,
        ...(tier.triangles === undefined ? {} : { triangles: tier.triangles }),
        ...(tier.switchDistanceM === undefined ? {} : { switchDistanceM: tier.switchDistanceM }),
      }];
    });

    const resolved: ResolvedFileAsset = {
      assetId: entry.assetId,
      kind: entry.kind,
      status: entry.status,
      source: "file",
      url: url.value,
      ...(entry.triangles === undefined ? {} : { triangles: entry.triangles }),
      ...(entry.shadowCaster === undefined ? {} : { shadowCaster: entry.shadowCaster }),
      ...(entry.albedoGrade === undefined ? {} : { albedoGrade: entry.albedoGrade }),
      ...(entry.bounds === undefined ? {} : { bounds: entry.bounds }),
      ...(entry.boundsCentre === undefined ? {} : { boundsCentre: entry.boundsCentre }),
      ...(entry.boundsParts === undefined ? {} : { boundsParts: entry.boundsParts }),
      ...(lods.length === 0 ? {} : { lods }),
    };
    return ok(resolved);
  }
}
