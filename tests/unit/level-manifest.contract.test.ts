import { describe, expect, it } from "vitest";
import { loadLevel, validateAgainstSchema } from "@echo/level-loader";
import { knownStoryTriggerIds } from "@echo/narrative";
import { createDefaultInteractions } from "@echo/gameplay";
import { clone, loadGizaLevel, loadRegistry, typedGizaLevel } from "../helpers/repo.js";

const context = () => ({
  registry: loadRegistry(),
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
      expect(result.value.level.entities.map((entity) => entity.id)).toEqual([
        "generator_01",
        "recorder_case_01",
        "boulder_01",
        "rocks_01",
        "rocks_02",
        "rocks_03",
        "trunk_01",
        "trunk_02",
        "trunk_03",
        "crate_01",
        "crate_02",
        "crate_03",
        "chest_trench_01",
        "table_field_01",
        "ladder_pit_lower",
        "ladder_pit_upper",
        "ladder_trench_lower",
        "ladder_trench_upper",
      ]);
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
      entities[0]!["interactionId"] = "inspect_recorder_case";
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
