/**
 * Fetches and validates runtime data. Nothing reaches the renderer until both
 * the asset registry and the level manifest pass their contracts.
 */
import {
  err,
  issue,
  ok,
  type AssetRegistry,
  type ContractIssue,
  type Result,
} from "@echo/shared-contracts";
import { AssetResolver, validateAgainstSchema, type ResolvedLevel } from "@echo/level-loader";
import { loadBakedLevel } from "@echo/scene";
import { resolveBakedLevel } from "./baked-decode.js";
import { knownStoryTriggerIds } from "@echo/narrative";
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

const fetchText = async (url: string): Promise<Result<string, readonly ContractIssue[]>> => {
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
    return ok(await response.text());
  } catch (cause) {
    return err([issue(url, "data.read_failed", `could not read ${url}: ${String(cause)}`)]);
  }
};

export interface LoadOptions {
  readonly levelFile: string;
  readonly interactions: InteractionRegistry;
  readonly requireReadyAssets?: boolean;
}

const SAFE_LEVEL_PATH = /^[a-z0-9_]+\/[A-Za-z0-9_.]+\.bake\.json$/;

export const loadRuntimeData = async (options: LoadOptions): Promise<Result<RuntimeData, readonly ContractIssue[]>> => {
  if (!SAFE_LEVEL_PATH.test(options.levelFile)) {
    return err([
      issue("levelFile", "data.unsafe_path", `level file "${options.levelFile}" must be <chapter>/<LEVEL_ID>.bake.json`),
    ]);
  }
  const registryRaw = await fetchJson(`${DATA_BASE}/manifests/asset-registry.json`);
  if (!registryRaw.ok) return registryRaw;

  const registryIssues = validateAgainstSchema("assetRegistry", registryRaw.value);
  if (registryIssues.length > 0) return err(registryIssues);
  const registry = registryRaw.value as AssetRegistry;

  // The artifact, not the storage form. The loader is the same seam the build
  // fills; what changes behind it is the encoding, never the caller.
  const levelText = await fetchText(`${DATA_BASE}/levels-baked/${options.levelFile}`);
  if (!levelText.ok) return levelText;

  const loaded = loadBakedLevel(levelText.value);
  if (!loaded.ok) return err([issue(options.levelFile, "data.baked_level", loaded.error)]);

  const resolved = resolveBakedLevel(loaded.level, {
    registry,
    knownStoryTriggers: knownStoryTriggerIds,
    knownInteractions: options.interactions.ids(),
    ...(options.requireReadyAssets === undefined ? {} : { requireReadyAssets: options.requireReadyAssets }),
  });
  if (!resolved.ok) return err(resolved.error);

  return ok({ level: resolved.value, registry, warnings: resolved.value.warnings });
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
