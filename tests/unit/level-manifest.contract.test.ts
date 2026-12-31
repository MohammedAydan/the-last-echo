import { describe, expect, it } from "vitest";
import { loadLevel, validateAgainstSchema } from "@echo/level-loader";
import { generatedAssetIds } from "@echo/masonry";
import { knownStoryTriggerIds } from "@echo/narrative";
import { createDefaultInteractions } from "@echo/gameplay";
import { clone, loadGizaLevel, loadRegistry, typedGizaLevel } from "../helpers/repo.js";

const context = () => ({
  registry: loadRegistry(),
  generatedAssets: generatedAssetIds() as never,
  knownStoryTriggers: knownStoryTriggerIds,
  knownInteractions: createDefaultInteractions().ids(),
});

const issuesFor = (mutate: (manifest: Record<string, unknown>) => void) => {
  const manifest = clone(loadGizaLevel()) as Record<string, unknown>;
  mutate(manifest);
  const result = loadLevel(manifest, context());
  return result.ok ? [] : result.error;
};

describe("level manifest contract", () => {
  it("accepts the Giza manifest from the technical plan", () => {
    const result = loadLevel(loadGizaLevel(), context());
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.level.manifest.levelId).toBe("GIZA_FIELD_BASE");
      // Derived from the manifest, not typed out here: the contract is that every
      // entity in the level resolves, in the manifest's order, with none added and
      // none dropped. A literal list of 148 ids proves that once and then fails
      // every time a prop is placed, which is a test that punishes the level for
      // growing.
      const manifest = loadGizaLevel() as { entities: { id: string }[] };
      expect(result.value.level.entities.map((entity) => entity.id)).toEqual(manifest.entities.map((entity) => entity.id));
    }
  });

  it("keeps the TypeScript interface in step with the JSON Schema", () => {
    expect(validateAgainstSchema("levelManifest", typedGizaLevel())).toEqual([]);
  });

  it("rejects an unknown asset reference", () => {
    const issues = issuesFor((manifest) => {
      const entities = manifest["entities"] as Record<string, unknown>[];
      entities[0]!["asset"] = "prop.does.not_exist";
    });
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ path: "entities[0].asset", code: "asset.unknown" });
  });

  it("rejects an entity outside the play area", () => {
    const issues = issuesFor((manifest) => {
      const entities = manifest["entities"] as Record<string, unknown>[];
      entities[0]!["position"] = [500, 0, 8];
    });
    expect(issues[0]).toMatchObject({ path: "entities[0].position", code: "level.out_of_bounds" });
  });

  it("rejects a duplicate entity id", () => {
    const issues = issuesFor((manifest) => {
      const entities = manifest["entities"] as Record<string, unknown>[];
      entities[1]!["id"] = "generator_01";
    });
    expect(issues[0]).toMatchObject({ path: "entities[1].id", code: "level.duplicate_entity" });
  });

  it("rejects an unregistered story trigger", () => {
    const issues = issuesFor((manifest) => {
      manifest["storyTriggers"] = ["giza_arrival", "trigger_that_does_not_exist"];
    });
    expect(issues[0]).toMatchObject({ path: "storyTriggers[1]", code: "level.unknown_trigger" });
  });

  it("rejects an interactive entity without an interaction id", () => {
    const issues = issuesFor((manifest) => {
      const entities = manifest["entities"] as Record<string, unknown>[];
      delete entities[1]!["interactionId"];
    });
    expect(
      issues.some((problem) => problem.code === "schema.required" && problem.path === "entities[1].interactionId"),
    ).toBe(true);
  });

  it("rejects an interaction id on a non-interactive entity", () => {
    const issues = issuesFor((manifest) => {
      const entities = manifest["entities"] as Record<string, unknown>[];
      // A boulder, by id rather than by position: the position of the first
      // non-interactive entity moves every time a prop is wired, and a test that
      // says "entity 0" quietly stops testing anything the day entity 0 becomes
      // interactive.
      const boulder = entities.find((entity) => entity["id"] === "boulder_01");
      expect(boulder).toBeDefined();
      boulder!["interactionId"] = "inspect_recorder_case";
    });
    expect(issues.some((problem) => problem.code === "schema.not")).toBe(true);
  });

  it("rejects an interaction with no registered handler", () => {
    const issues = issuesFor((manifest) => {
      const entities = manifest["entities"] as Record<string, unknown>[];
      entities[1]!["interactionId"] = "open_every_door";
    });
    expect(issues[0]).toMatchObject({ path: "entities[1].interactionId", code: "level.unknown_interaction" });
  });

  it("rejects a malformed level id", () => {
    const issues = issuesFor((manifest) => {
      manifest["levelId"] = "giza field base";
    });
    expect(issues[0]).toMatchObject({ path: "levelId", code: "schema.pattern" });
  });

  it("rejects an unknown field instead of silently ignoring it", () => {
    const issues = issuesFor((manifest) => {
      manifest["fogDensity"] = 0.4;
    });
    expect(issues[0]).toMatchObject({ path: "fogDensity", code: "schema.additionalProperties" });
  });

  it("rejects a duplicate audio zone id", () => {
    const issues = issuesFor((manifest) => {
      const zones = manifest["audioZones"] as Record<string, unknown>[];
      zones.push({ ...zones[0], profile: "desert_near" });
    });
    expect(issues.some((problem) => problem.code === "level.duplicate_zone")).toBe(true);
  });
});

// The path a real typo takes: the level file itself, loaded through the same
// loader the game uses, with the generated set injected the way the runtime
// injects it. A unit test of the set would pass while the first entity failed.
describe("generated assets in a real level", () => {
  // The level places three generated asset ids; the set has to be the kit's own,
  // not one id chosen to make the case pass.
  const GENERATED = generatedAssetIds();

  const withEntityAsset = (asset: string, generated: readonly string[]) => {
    const manifest = clone(loadGizaLevel()) as { entities: { asset: string }[] };
    manifest.entities[0]!.asset = asset;
    return loadLevel(manifest, { ...context(), generatedAssets: generated });
  };

  it("loads a level whose entity names a generated asset", () => {
    const result = withEntityAsset("env.masonry.casing_block", GENERATED);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const entity = result.value.level.entities[0];
    expect(entity?.asset.source).toBe("generated");
    expect("url" in (entity?.asset ?? {})).toBe(false);
  });

  it("rejects a near-miss id in the level as an unknown asset", () => {
    const result = withEntityAsset("env.masonry.casing_blockk", GENERATED);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.map((entry) => entry.code)).toContain("asset.unknown");
  });

  it("rejects the generated id too when the set was not injected", () => {
    const result = withEntityAsset("env.masonry.casing_block", []);
    expect(result.ok).toBe(false);
  });
});
