import { describe, expect, it } from "vitest";
import { loadLevel, validateAgainstSchema } from "@echo/level-loader";
import { generatedAssetIds } from "@echo/masonry";
import { knownStoryTriggerIds } from "@echo/narrative";
import { createDefaultInteractions } from "@echo/gameplay";
import { audioEventDefinition, type AssetRegistry } from "@echo/shared-contracts";
import { clone, loadGizaLevel, loadRegistry } from "../helpers/repo.js";

/**
 * Contracts added for the phase-2 audio work: placed emitters, an optional
 * position on an ambience zone, and triangle counts that only apply to mesh
 * assets. The runtime reads these, so the schema and the semantic pass have to
 * reject bad data before it reaches it.
 */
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

const emitter = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: "camp_bed",
  event: "audio.ambience.generator",
  position: [0, 1, 4],
  loop: true,
  ...overrides,
});

const withEmitters = (emitters: readonly Record<string, unknown>[]) => (manifest: Record<string, unknown>) => {
  manifest["audioEmitters"] = [...emitters];
};

describe("audio emitters", () => {
  it("accepts an emitter that names a catalog event", () => {
    expect(issuesFor(withEmitters([emitter()]))).toEqual([]);
  });

  it("accepts the optional gain and distance limits", () => {
    expect(issuesFor(withEmitters([emitter({ gainDb: -6, maxDistance: 40 })]))).toEqual([]);
  });

  it("rejects an event that is not in the audio catalog", () => {
    const issues = issuesFor(withEmitters([emitter({ event: "audio.ambience.does_not_exist" })]));
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ path: "audioEmitters[0].event", code: "level.unknown_audio_event" });
  });

  it("rejects two emitters with the same id", () => {
    const issues = issuesFor(withEmitters([emitter(), emitter({ event: "audio.ambience.tunnel" })]));
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ path: "audioEmitters[1].id", code: "level.duplicate_emitter" });
  });

  it("rejects an emitter outside the play area", () => {
    const issues = issuesFor(withEmitters([emitter({ position: [500, 0, 8] })]));
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ path: "audioEmitters[0].position", code: "level.out_of_bounds" });
  });

  it("rejects an emitter without a loop flag", () => {
    const bare = emitter();
    delete bare["loop"];
    const issues = issuesFor(withEmitters([bare]));
    expect(issues[0]?.path).toBe("audioEmitters[0].loop");
  });

  it("rejects a gain above the catalog ceiling", () => {
    const issues = issuesFor(withEmitters([emitter({ gainDb: 12 })]));
    expect(issues[0]?.path).toBe("audioEmitters[0].gainDb");
  });
});

describe("audio zones", () => {
  const withZonePosition = (position: unknown) => (manifest: Record<string, unknown>) => {
    const zones = manifest["audioZones"] as Record<string, unknown>[];
    zones[0]!["position"] = position;
  };

  it("accepts a zone with a position", () => {
    expect(issuesFor(withZonePosition([0, 2, 0]))).toEqual([]);
  });

  it("keeps the position optional", () => {
    expect(issuesFor((manifest) => {
      const zones = manifest["audioZones"] as Record<string, unknown>[];
      delete zones[0]!["position"];
    })).toEqual([]);
  });

  it("rejects a zone position outside the play area", () => {
    const issues = issuesFor(withZonePosition([500, 0, 8]));
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ path: "audioZones[0].position", code: "level.out_of_bounds" });
  });

  it("rejects an ambience profile that does not exist", () => {
    const issues = issuesFor((manifest) => {
      const zones = manifest["audioZones"] as Record<string, unknown>[];
      zones[0]!["profile"] = "not_a_profile";
    });
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ path: "audioZones[0].profile", code: "level.unknown_audio_profile" });
  });
});

describe("asset registry triangle counts", () => {
  const registry = (): Record<string, unknown> => clone(loadRegistry()) as unknown as Record<string, unknown>;

  const assets = (data: Record<string, unknown>): Record<string, unknown>[] =>
    data["assets"] as Record<string, unknown>[];

  const find = (data: Record<string, unknown>, assetId: string): Record<string, unknown> => {
    const found = assets(data).find((asset) => asset["assetId"] === assetId);
    if (found === undefined) throw new Error(`registry has no asset ${assetId}`);
    return found;
  };

  it("accepts a ready audio asset that states no triangle count", () => {
    const data = registry();
    expect(find(data, "audio.footstep.sand_cc0_v1").kind).toBe("audio");
    expect(validateAgainstSchema("assetRegistry", data)).toEqual([]);
  });

  it("rejects a ready mesh asset without a triangle count", () => {
    const data = registry();
    delete find(data, "prop.pipeline.probe")["triangles"];
    const issues = validateAgainstSchema("assetRegistry", data);
    expect(issues.some((problem) => problem.path.endsWith(".triangles") && problem.code === "schema.required")).toBe(true);
  });

  it("still requires a triangle count from every mesh kind", () => {
    for (const assetId of ["env.boulder.desert", "env.rocks.sand_cluster", "env.wood.dead_trunk"]) {
      const data = registry();
      delete find(data, assetId)["triangles"];
      expect(validateAgainstSchema("assetRegistry", data).length).toBeGreaterThan(0);
    }
  });

  it("keeps a pending asset exempt", () => {
    // Every shipped asset is ready now, so the pending case is made here.
    const data = registry();
    const pending = find(data, "env.boulder.desert");
    pending["status"] = "pending";
    delete pending["triangles"];
    expect(validateAgainstSchema("assetRegistry", data)).toEqual([]);
  });

  it("validates the registry the game actually ships", () => {
    const typed: AssetRegistry = loadRegistry();
    expect(validateAgainstSchema("assetRegistry", typed)).toEqual([]);
  });
});

describe("the synthesised camp bed stays deleted", () => {
  it("has no audio.ambience.camp event and no asset behind it", () => {
    // It was a continuous noise wash with zero events above median +6 dB, and it
    // sat under a camp that now has a real generator, voices, fire and tent
    // flaps with their own positions. Removing it is the fix; the guard is so
    // nobody brings it back by accident.
    expect(audioEventDefinition("audio.ambience.camp" as never)).toBeUndefined();
    const registry = loadGizaLevel() as { audioEmitters?: readonly { event: string }[] };
    expect((registry.audioEmitters ?? []).some((emitter) => emitter.event === "audio.ambience.camp")).toBe(false);
  });
});
