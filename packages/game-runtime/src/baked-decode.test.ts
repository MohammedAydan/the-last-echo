/**
 * The switch is only safe if the artifact decodes to exactly what the old path
 * built. This test is that claim: bake the real Giza level, decode it, resolve it,
 * and compare against resolving the storage level directly.
 *
 * It compares the whole `ResolvedLevel`, and it fails on a field that is present
 * but different, not only on one that is missing. A missing field is loud; a field
 * that decodes to the wrong value is the silent-game failure with a fresh coat.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { bakeLevel } from "@echo/scene";
import { resolveLevel, type ResolvedLevel } from "@echo/level-loader";
import type { AssetRegistry, LevelManifest } from "@echo/shared-contracts";
import { knownStoryTriggerIds } from "@echo/narrative";
import { decodeBakedLevel } from "./baked-decode.js";

const repoRoot = join(import.meta.dirname, "..", "..", "..");
const readJson = (relative: string): unknown => JSON.parse(readFileSync(join(repoRoot, relative), "utf8"));

const levelPath = "levels/giza/GIZA_FIELD_BASE.level.json";
const storage = readJson(levelPath) as LevelManifest;
const registry = readJson("assets/manifests/asset-registry.json") as AssetRegistry;

// Both sides get the same context, so the comparison measures the bake and the
// decode, not the level's own validity.
const context = {
  registry,
  knownStoryTriggers: knownStoryTriggerIds,
  knownInteractions: new Set(
    (storage.entities ?? [])
      .map((entity) => (entity as { interactionId?: string }).interactionId)
      .filter((id): id is string => typeof id === "string"),
  ),
};

const direct = resolveLevel(storage, context);

describe("baked level round trip", () => {
  it("resolves the storage level, so there is something to compare against", () => {
    expect(direct.ok).toBe(true);
  });

  it("decodes the artifact to exactly what the old path resolved", () => {
    const baked = bakeLevel(storage);
    expect(baked.ok).toBe(true);
    if (!baked.ok) return;

    const decoded = decodeBakedLevel(baked.value, context);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;

    const resolved = resolveLevel(decoded.value, context);
    expect(resolved.ok).toBe(true);
    if (!resolved.ok || !direct.ok) return;

    // Field by field, so a failure names the field instead of dumping two trees.
    const a = direct.value as ResolvedLevel;
    const b = resolved.value;

    expect(b.manifest.levelId).toBe(a.manifest.levelId);
    expect(b.manifest.displayName).toBe(a.manifest.displayName);
    expect(b.manifest.worldBounds).toEqual(a.manifest.worldBounds);
    expect(b.manifest.spawn).toEqual(a.manifest.spawn);
    expect(b.manifest.environmentProfile).toBe(a.manifest.environmentProfile);
    expect(b.manifest.lightingProfile).toBe(a.manifest.lightingProfile);
    expect(b.manifest.assetPack).toEqual(a.manifest.assetPack);
    expect(b.manifest.storyTriggers).toEqual(a.manifest.storyTriggers);
    expect(b.manifest.audioZones).toEqual(a.manifest.audioZones);
    expect(b.manifest.audioEmitters).toEqual(a.manifest.audioEmitters);
    expect(b.manifest.colliders).toEqual(a.manifest.colliders);
    expect(b.manifest.structures).toEqual(a.manifest.structures);
    expect(b.manifest.environment).toEqual(a.manifest.environment);

    expect(b.entities.length).toBe(a.entities.length);
    const byId = new Map(b.entities.map((entity) => [entity.id, entity]));
    for (const expected of a.entities) {
      const actual = byId.get(expected.id);
      expect(actual, `entity ${expected.id}`).toBeDefined();
      if (actual === undefined) continue;
      expect(actual, `entity ${expected.id}`).toEqual(expected);
    }

    expect(b.warnings).toEqual(a.warnings);
  });
});
