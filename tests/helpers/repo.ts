import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { AssetRegistry, LevelManifest } from "@echo/shared-contracts";

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

export const readJson = <T>(relativePath: string): T =>
  JSON.parse(readFileSync(resolve(REPO_ROOT, relativePath), "utf8")) as T;

export const loadRegistry = (): AssetRegistry => readJson<AssetRegistry>("assets/manifests/asset-registry.json");

export const loadGizaLevel = (): unknown => readJson<unknown>("levels/giza/GIZA_FIELD_BASE.level.json");

/** A deep clone so a test can mutate a copy without leaking state. */
export const clone = <T>(value: T): T => structuredClone(value);

export const typedGizaLevel = (): LevelManifest => loadGizaLevel() as unknown as LevelManifest;
