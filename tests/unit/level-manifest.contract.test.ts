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
        "ladder_pit",
        "ladder_trench",
        "sandbag_0",
        "sandbag_1",
        "sandbag_2",
        "sandbag_3",
        "sandbag_4",
        "sandbag_5",
        "sandbag_6",
        "sandbag_7",
        "sandbag_8",
        "sandbag_9",
        "sandbag_10",
        "sandbag_11",
        "sandbag_12",
        "sandbag_13",
        "sandbag_14",
        "sandbag_15",
        "sandbag_16",
        "sandbag_17",
        "sandbag_18",
        "sandbag_19",
        "sandbag_20",
        "sandbag_21",
        "sandbag_22",
        "sandbag_23",
        "sandbag_24",
        "sandbag_25",
        "sandbag_26",
        "sandbag_27",
        "sandbag_28",
        "sandbag_29",
        "sandbag_30",
        "sandbag_31",
        "sandbag_32",
        "sandbag_33",
        "sandbag_34",
        "sandbag_35",
        "sandbag_36",
        "sandbag_37",
        "sandbag_38",
        "sandbag_39",
        "sandbag_40",
        "sandbag_41",
        "sandbag_42",
        "sandbag_43",
        "sandbag_44",
        "sandbag_45",
        "sandbag_46",
        "sandbag_47",
        "sandbag_48",
        "sandbag_49",
        "sandbag_50",
        "sandbag_51",
        "sandbag_52",
        "sandbag_53",
        "sandbag_54",
        "sandbag_55",
        "sandbag_56",
        "sandbag_57",
        "sandbag_58",
        "sandbag_59",
        "sandbag_60",
        "sandbag_61",
        "sandbag_62",
        "sandbag_63",
        "sandbag_64",
        "sandbag_65",
        "sandbag_66",
        "sandbag_67",
        "sandbag_68",
        "sandbag_69",
        "sandbag_70",
        "sandbag_71",
        "sandbag_72",
        "sandbag_73",
        "sandbag_74",
        "sandbag_75",
        "sandbag_76",
        "sandbag_77",
        "sandbag_78",
        "sandbag_79",
        "sandbag_80",
        "sandbag_81",
        "sandbag_82",
        "sandbag_slump_0",
        "sandbag_slump_1",
        "sandbag_slump_2",
        "crate_plain_01",
        "crate_plain_02",
        "barrel_01",
        "crowbar_01",
        "trowel_01",
        "hammer_01",
        "compass_01",
        "ladder_01",
        "ladder_02",
        "bucket_floor_01",
        "bucket_floor_02",
        "trowel_floor_01",
        "broom_floor_01",
        "can_floor_01",
        "basket_floor_01",
        "rod_floor_01",
        "spade_floor_01",
        "pickaxe_floor_01",
        "basket_01",
        "basket_02",
        "litter_mallet_01",
        "litter_mallet_02",
        "litter_jug_metal_01",
        "litter_crockery_01",
        "litter_vessel_01",
        "litter_stool_01",
        "litter_rope_01",
        "litter_rope_02",
        "lantern_table_01",
        "lantern_tent_a",
        "lantern_trench",
        "crate_period_01",
        "bucket_01",
        "bucket_02",
        "chair_01",
        "chair_02",
        "broom_01",
        "stones_spoil_01",
        "stones_spoil_02",
        "stones_camp_01",
        "rope_coil_01",
        "dump_crate_01",
        "dump_crate_02",
        "dump_crate_03",
        "dump_barrel_01",
        "dump_barrel_02",
        "dump_tarp_01",
        "dump_stones_01",
        "dump_stones_02",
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
  const GENERATED = ["env.masonry.casing_block"] as const;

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
