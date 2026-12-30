import { readFileSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { AssetRegistry, LevelManifest } from "@echo/shared-contracts";

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

export const readJson = <T>(relativePath: string): T =>
  JSON.parse(readFileSync(resolve(REPO_ROOT, relativePath), "utf8")) as T;

export const loadRegistry = (): AssetRegistry => readJson<AssetRegistry>("assets/manifests/asset-registry.json");

export const loadGizaLevel = (): unknown => readJson<unknown>("levels/giza/GIZA_FIELD_BASE.level.json");

/**
 * Every level file in the repository, discovered rather than listed.
 *
 * A test that hard-codes the three levels that exist today stops covering the
 * fourth one the moment somebody adds it, and the level that is missed is the
 * one whose interaction ids nobody checked.
 */
export const levelFiles = (): readonly string[] =>
  (readdirSync(resolve(REPO_ROOT, "levels"), { recursive: true }) as string[])
    .filter((name) => name.endsWith(".level.json"))
    .map((name) => `levels/${name.replace(/\\/g, "/")}`)
    .sort();

export interface LevelInteractions {
  readonly file: string;
  readonly interactionIds: readonly string[];
}

/** The interaction ids each shipped level places, by level file. */
export const levelInteractions = (): readonly LevelInteractions[] =>
  levelFiles().map((file) => ({
    file,
    interactionIds: (
      readJson<{ entities?: { id?: string; interactionId?: string }[] }>(file).entities ?? []
    )
      .map((entity) => entity.interactionId)
      .filter((id): id is string => id !== undefined),
  }));

/** A deep clone so a test can mutate a copy without leaking state. */
export const clone = <T>(value: T): T => structuredClone(value);

export const typedGizaLevel = (): LevelManifest => loadGizaLevel() as unknown as LevelManifest;
