import { describe, expect, it } from "vitest";
import { loadLevel } from "@echo/level-loader";
import { generatedAssetIds } from "@echo/masonry";
import { knownStoryTriggerIds } from "@echo/narrative";
import { createDefaultInteractions } from "@echo/gameplay";
import { clone, loadGizaLevel, loadRegistry } from "../helpers/repo.js";

/**
 * The `structures` list is the level's built environment: the dig and the camp.
 * These tests hold the contract the runtime's structure builders rely on, so a
 * malformed structure fails validation instead of building silently wrong
 * geometry in the scene.
 */
const context = (registry = loadRegistry()) => ({
  registry,
  generatedAssets: generatedAssetIds() as never,
  knownStoryTriggers: knownStoryTriggerIds,
  knownInteractions: createDefaultInteractions().ids(),
});

type Mutable = Record<string, unknown>;

const issuesFor = (mutate: (manifest: Mutable) => void, registry = loadRegistry()) => {
  const manifest = clone(loadGizaLevel()) as Mutable;
  mutate(manifest);
  const result = loadLevel(manifest, context(registry));
  return result.ok ? [] : result.error;
};

/** A registry where one asset is pending, so the not-ready path has a case to test. */
const registryWithPending = (assetId: string) => {
  const registry = clone(loadRegistry()) as { assets: Mutable[] };
  const asset = registry.assets.find((entry) => entry["assetId"] === assetId);
  if (asset === undefined) throw new Error(`no such asset: ${assetId}`);
  asset["status"] = "pending";
  return registry as unknown as ReturnType<typeof loadRegistry>;
};

const structuresOf = (manifest: Mutable): Mutable[] => manifest["structures"] as Mutable[];

const firstStructure = (manifest: Mutable): Mutable => structuresOf(manifest)[0] as Mutable;

describe("level structures", () => {
  it("accepts the Giza dig and camp", () => {
    const result = loadLevel(loadGizaLevel(), context());
    expect(result.ok).toBe(true);
    if (result.ok) {
      const structures = result.value.level.manifest.structures ?? [];
      expect(structures.length).toBeGreaterThan(20);
      expect(structures.map((structure) => structure.kind)).toContain("excavation");
      expect(structures.map((structure) => structure.kind)).toContain("tent");
    }
  });

  it("rejects a kind the builders do not know", () => {
    const issues = issuesFor((manifest) => {
      firstStructure(manifest)["kind"] = "pyramid";
    });
    expect(issues.some((problem) => problem.path.endsWith(".kind"))).toBe(true);
  });

  it("rejects a duplicate structure id", () => {
    const issues = issuesFor((manifest) => {
      const structures = structuresOf(manifest);
      (structures[1] as Mutable)["id"] = (structures[0] as Mutable)["id"];
    });
    expect(issues.some((problem) => problem.code === "level.duplicate_structure")).toBe(true);
  });

  it("rejects a structure outside the play area", () => {
    const issues = issuesFor((manifest) => {
      firstStructure(manifest)["position"] = [900, 0, 0];
    });
    expect(issues.some((problem) => problem.code === "level.out_of_bounds")).toBe(true);
  });

  it("rejects a zero or negative size", () => {
    const issues = issuesFor((manifest) => {
      firstStructure(manifest)["size"] = [0, 2, 3];
    });
    expect(issues.some((problem) => problem.path.includes("size"))).toBe(true);
  });

  it("rejects an unknown field on a structure", () => {
    const issues = issuesFor((manifest) => {
      firstStructure(manifest)["colour"] = "sand";
    });
    expect(issues.length).toBeGreaterThan(0);
  });

  it("rejects a structure id that is not lower_snake", () => {
    const issues = issuesFor((manifest) => {
      firstStructure(manifest)["id"] = "Pit Main";
    });
    expect(issues.some((problem) => problem.path.endsWith(".id"))).toBe(true);
  });

  it("keeps the optional variant and yaw", () => {
    const issues = issuesFor((manifest) => {
      firstStructure(manifest)["variant"] = "lit";
      firstStructure(manifest)["yaw"] = 42;
    });
    expect(issues).toEqual([]);
  });
  it("accepts a structure that names a ready model", () => {
    const issues = issuesFor((manifest) => {
      firstStructure(manifest)["model"] = "env.rocks.sand_cluster";
    });
    expect(issues).toEqual([]);
  });

  it("rejects a structure model that is not in the registry", () => {
    const issues = issuesFor((manifest) => {
      firstStructure(manifest)["model"] = "prop.crate.does_not_exist";
    });
    expect(issues.map((entry) => entry.code)).toContain("level.structure_model_unknown");
  });

  it("rejects a structure model that is not ready", () => {
    // Every shipped asset is ready now, so the pending case is made here rather
    // than borrowed from the registry: a test that depends on one asset still
    // being unfinished breaks the day it is finished.
    const issues = issuesFor(
      (manifest) => {
        firstStructure(manifest)["model"] = "prop.generator.small";
      },
      registryWithPending("prop.generator.small"),
    );
    expect(issues.map((entry) => entry.code)).toContain("level.structure_model_not_ready");
  });
});
