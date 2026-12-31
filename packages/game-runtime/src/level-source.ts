/**
 * Fetches and validates runtime data. Nothing reaches the renderer until both
 * the asset registry and the level manifest pass their contracts.
 */
import {
  err,
  issue,
  ok,
  type AssetRegistry,
  type AssetId,
  type ContractIssue,
  type Result,
} from "@echo/shared-contracts";
import {
  AssetResolver,
  loadLevel,
  validateAgainstSchema,
  type ResolvedLevel,
} from "@echo/level-loader";
import { knownStoryTriggerIds } from "@echo/narrative";
import { generatedAssetIds } from "@echo/masonry";
import type { InteractionRegistry } from "@echo/gameplay";

export interface RuntimeData {
  readonly level: ResolvedLevel;
  readonly registry: AssetRegistry;
  readonly warnings: readonly ContractIssue[];
}

export const DATA_BASE = "./data";

const fetchJson = async (url: string): Promise<Result<unknown, readonly ContractIssue[]>> => {
  let response: Response;
  try {
    response = await fetch(url, { cache: "no-store" });
  } catch (cause) {
    return err([issue(url, "data.fetch_failed", `could not fetch ${url}: ${String(cause)}`)]);
  }
  if (!response.ok) {
    return err([issue(url, "data.http_error", `${url} answered ${response.status} ${response.statusText}`)]);
  }
  try {
    return ok((await response.json()) as unknown);
  } catch (cause) {
    return err([issue(url, "data.invalid_json", `${url} is not valid JSON: ${String(cause)}`)]);
  }
};

export interface LoadOptions {
  readonly levelFile: string;
  readonly interactions: InteractionRegistry;
  readonly requireReadyAssets?: boolean;
}

const SAFE_LEVEL_PATH = /^[a-z0-9_]+\/[A-Za-z0-9_.]+\.level\.json$/;

export const loadRuntimeData = async (options: LoadOptions): Promise<Result<RuntimeData, readonly ContractIssue[]>> => {
  if (!SAFE_LEVEL_PATH.test(options.levelFile)) {
    return err([
      issue("levelFile", "data.unsafe_path", `level file "${options.levelFile}" must be <chapter>/<LEVEL_ID>.level.json`),
    ]);
  }
  const registryRaw = await fetchJson(`${DATA_BASE}/manifests/asset-registry.json`);
  if (!registryRaw.ok) return registryRaw;

  const registryIssues = validateAgainstSchema("assetRegistry", registryRaw.value);
  if (registryIssues.length > 0) return err(registryIssues);
  const registry = registryRaw.value as AssetRegistry;

  const levelRaw = await fetchJson(`${DATA_BASE}/levels/${options.levelFile}`);
  if (!levelRaw.ok) return levelRaw;

  const loaded = loadLevel(levelRaw.value, {
    registry,
    // The kit's pieces have no registry row: they are built from parameters at
    // boot. Without this set the loader rejects the level on the six placements
    // before anything draws, which is a boot that never becomes ready - the
    // capture sees a timeout and nothing in the console says why.
    generatedAssets: generatedAssetIds() as readonly AssetId[],
    knownStoryTriggers: knownStoryTriggerIds,
    knownInteractions: options.interactions.ids(),
    ...(options.requireReadyAssets === undefined ? {} : { requireReadyAssets: options.requireReadyAssets }),
  });
  if (!loaded.ok) return err(loaded.error);

  return ok({ level: loaded.value.level, registry, warnings: loaded.value.warnings });
};

/**
 * `generated` is the set of asset ids built in code rather than fetched. The
 * caller derives it from the kit's placements; nothing here imports the kit, so
 * the loader keeps no dependency on the packages that generate geometry.
 *
 * INERT UNTIL THE KIT LANDS: nothing on main passes a set yet, so every id
 * resolves exactly as it did before. The injection point exists so the kit
 * branch's call site is two lines, not so generated assets already work.
 */
export const createResolver = (registry: AssetRegistry, generated: readonly string[] = []): AssetResolver =>
  new AssetResolver(registry, generated as readonly Parameters<typeof AssetResolver.prototype.resolve>[0][]);
