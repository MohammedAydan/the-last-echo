import { describe, expect, it } from "vitest";
import { bakeLevel, serializeBakedLevel } from "./bake.js";
import { loadBakedLevel } from "./load.js";
import { summarizeUnpacked } from "./unpacked.js";
import { BAKED_FORMAT_VERSION } from "./types.js";

/**
 * A small level in the storage form: what a person would write, with the defaults
 * left out and the ids as strings.
 */
const storage = {
  schemaVersion: 1,
  levelId: "test_field",
  displayName: "Test Field",
  worldBounds: { x: 200, y: 40, z: 120 },
  spawn: { position: [0, 1, 0], rotationY: 90 },
  entities: [
    { id: "sandbag_02", asset: "prop.sandbag.filled_01", position: [4, 0, 1], yaw: 12 },
    { id: "sandbag_01", asset: "prop.sandbag.filled_01", position: [2, 0, 1] },
    {
      id: "ladder_01",
      asset: "prop.ladder.wooden_01",
      position: [8, -2.5, 3],
      scale: 1.2,
      interactive: true,
      interactionId: "climb_ladder",
    },
  ],
  structures: [{ id: "pit_main", kind: "excavation", position: [12, 0, 7], size: [18, 2.8, 12] }],
  audioZones: [{ id: "bed", shape: "box", bounds: [800, 20, 120], profile: "wind" }],
};

describe("bakeLevel", () => {
  it("bakes the same storage form to identical bytes every time", () => {
    const first = bakeLevel(storage);
    const second = bakeLevel(storage);
    expect(first.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(serializeBakedLevel(first.value)).toBe(serializeBakedLevel(second.value));
  });

  it("leaves an absence absent, because a default here is a key the level never had", () => {
    const result = bakeLevel(storage);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const sandbag = result.value.entities.find((entity) => entity.id === "sandbag_01");
    // The resolver applies scale 1 and treats a missing pitch as upright. Writing
    // those into the artifact would make the decode hand back a level the author
    // did not write, and the round-trip test catches exactly that.
    expect(sandbag).toEqual({
      id: "sandbag_01",
      asset: result.value.assets.indexOf("prop.sandbag.filled_01"),
      position: [2, 0, 1],
      yaw: 0,
      interactive: false,
    });
  });

  it("keeps the values that were written", () => {
    const result = bakeLevel(storage);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const ladder = result.value.entities.find((entity) => entity.id === "ladder_01");
    expect(ladder?.scale).toBe(1.2);
    expect(ladder?.interactive).toBe(true);
    expect(ladder?.position).toEqual([8, -2.5, 3]);
  });

  it("turns asset ids into indices against a table sorted by id", () => {
    const result = bakeLevel(storage);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.assets).toEqual(["prop.ladder.wooden_01", "prop.sandbag.filled_01"]);
    for (const entity of result.value.entities) {
      // The index has to point back at the id the entity named.
      expect(result.value.assets[entity.asset]).toBe(
        (storage.entities.find((entry) => entry.id === entity.id) as { asset: string }).asset,
      );
    }
  });

  it("gives two entities that share an asset the same index", () => {
    const result = bakeLevel(storage);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const a = result.value.entities.find((entity) => entity.id === "sandbag_01");
    const b = result.value.entities.find((entity) => entity.id === "sandbag_02");
    expect(a?.asset).toBe(b?.asset);
  });

  it("keeps entities in authoring order, so the level decodes to itself", () => {
    const result = bakeLevel(storage);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.entities.map((entity) => entity.id)).toEqual(
      storage.entities.map((entity) => entity.id),
    );
  });

  it("reports how much is still unpacked, so the number cannot grow unnoticed", () => {
    const baked = bakeLevel(storage);
    expect(baked.ok).toBe(true);
    if (!baked.ok) return;
    const unpacked = summarizeUnpacked(baked.value);
    // This level's collections are all packed, so the count is zero. It was one
    // collection and one item before audio zones were packed; a collection that
    // slips back into `rest` fails here.
    expect(unpacked.collections).toEqual([]);
    expect(unpacked.items).toBe(0);
    expect(unpacked.fields).toEqual([]);
  });

  it("reports the unpacked count from the loader too, not only from the bake", () => {
    const baked = bakeLevel(storage);
    expect(baked.ok).toBe(true);
    if (!baked.ok) return;
    const loaded = loadBakedLevel(serializeBakedLevel(baked.value));
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.unpacked).toEqual({ collections: [], items: 0, fields: [] });
  });

  it("packs audio zones, and stops carrying them in rest", () => {
    const result = bakeLevel(storage);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.rest?.audioZones).toBeUndefined();
    expect(result.value.audioZones).toEqual([
      { id: "bed", shape: "box", bounds: [800, 20, 120], position: [0, 0, 0], profile: "wind" },
    ]);
  });

  it("defaults an absent zone centre to the origin, which is where a bed sits", () => {
    const result = bakeLevel(storage);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.audioZones[0]?.position).toEqual([0, 0, 0]);
  });

  it("keeps a zone centre that was written", () => {
    const placed = {
      ...storage,
      audioZones: [{ id: "camp", shape: "sphere", bounds: [10, 10, 10], profile: "camp", position: [-6, 3, 11] }],
    };
    const result = bakeLevel(placed);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.audioZones[0]?.position).toEqual([-6, 3, 11]);
    expect(result.value.audioZones[0]?.shape).toBe("sphere");
  });

  it("keeps zones in authoring order, like every other collection", () => {
    const many = {
      ...storage,
      audioZones: [
        { id: "z_last", shape: "box", bounds: [1, 1, 1], profile: "a" },
        { id: "a_first", shape: "box", bounds: [1, 1, 1], profile: "b" },
      ],
    };
    const result = bakeLevel(many);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.audioZones.map((zone) => zone.id)).toEqual(["z_last", "a_first"]);
  });

  it("rejects a zone whose shape is not box or sphere", () => {
    const bad = {
      ...storage,
      audioZones: [{ id: "bad", shape: "cone", bounds: [1, 1, 1], profile: "a" }],
    };
    const result = bakeLevel(bad);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error[0]?.code).toBe("bake.bad-shape");
  });

  it("packs colliders in authoring order", () => {
    const level = {
      ...storage,
      colliders: [
        { id: "pit_rim_s", min: [3, 0, 12.85], max: [21, 1.1, 13.15], surface: "stone" },
        { id: "pit_rim_n", min: [3, 0, 0.85], max: [21, 1.1, 1.15], surface: "stone" },
      ],
    };
    const result = bakeLevel(level);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.colliders.map((collider) => collider.id)).toEqual(["pit_rim_s", "pit_rim_n"]);
    expect(result.value.colliders[0]?.surface).toBe("stone");
  });

  it("rejects an inverted collider box, which would silently do nothing", () => {
    const level = {
      ...storage,
      colliders: [{ id: "bad", min: [5, 0, 0], max: [1, 1, 1], surface: "stone" }],
    };
    const result = bakeLevel(level);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error[0]?.code).toBe("bake.inverted-box");
    expect(result.error[0]?.message).toContain("x");
  });

  it("packs audio emitters, applying zero gain where absent meant zero", () => {
    const level = {
      ...storage,
      audioEmitters: [
        { id: "generator_hum", event: "audio.ambience.generator", position: [-6.4, 0.9, 12.6], loop: true },
      ],
    };
    const result = bakeLevel(level);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.audioEmitters).toEqual([
      {
        id: "generator_hum",
        event: "audio.ambience.generator",
        position: [-6.4, 0.9, 12.6],
        loop: true,
        gainDb: 0,
      },
    ]);
  });

  it("leaves maxDistance absent, because absent means inherit and a number does not", () => {
    const withDistance = {
      ...storage,
      audioEmitters: [
        { id: "a", event: "audio.ambience.wind", position: [0, 0, 0], loop: false, maxDistance: 26 },
        { id: "b", event: "audio.ambience.wind", position: [0, 0, 0], loop: false },
      ],
    };
    const result = bakeLevel(withDistance);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const a = result.value.audioEmitters.find((emitter) => emitter.id === "a");
    const b = result.value.audioEmitters.find((emitter) => emitter.id === "b");
    expect(a?.maxDistance).toBe(26);
    // The runtime reads `emitter.maxDistance ?? definition.maxDistance`: filling in a
    // number here would cut the sound off at a range the level never asked for.
    expect(b === undefined ? "missing" : "maxDistance" in b).toBe(false);
  });

  it("keeps a written gain and keeps emitters in authoring order", () => {
    const level = {
      ...storage,
      audioEmitters: [
        { id: "z_second", event: "audio.ambience.camp", position: [0, 0, 0], loop: false, gainDb: -9 },
        { id: "a_first", event: "audio.ambience.camp", position: [0, 0, 0], loop: false },
      ],
    };
    const result = bakeLevel(level);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.audioEmitters.map((emitter) => emitter.id)).toEqual(["z_second", "a_first"]);
    expect(result.value.audioEmitters[0]?.gainDb).toBe(-9);
  });

  it("rejects an emitter with no loop flag, which the contract requires", () => {
    const level = {
      ...storage,
      audioEmitters: [{ id: "x", event: "audio.ambience.camp", position: [0, 0, 0] }],
    };
    const result = bakeLevel(level);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error[0]?.code).toBe("bake.missing-loop");
  });

  it("rejects a maxDistance of zero or less", () => {
    const level = {
      ...storage,
      audioEmitters: [{ id: "x", event: "audio.ambience.camp", position: [0, 0, 0], loop: false, maxDistance: 0 }],
    };
    const result = bakeLevel(level);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error[0]?.code).toBe("bake.bad-max-distance");
  });

  it("packs the two id lists in authoring order", () => {
    const level = {
      ...storage,
      storyTriggers: ["giza_arrival", "first_echo_test"],
      assetPack: ["pack.core", "pack.giza"],
    };
    const result = bakeLevel(level);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // uniqueItems makes these sets, but a set that comes back reordered is a
    // different value to whoever reads the manifest, and the round-trip test
    // caught the sort doing exactly that.
    expect(result.value.storyTriggers).toEqual(["giza_arrival", "first_echo_test"]);
    expect(result.value.assetPack).toEqual(["pack.core", "pack.giza"]);
  });

  it("rejects an id list holding something that is not a string", () => {
    const level = { ...storage, storyTriggers: ["ok_one", 7] };
    const result = bakeLevel(level);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error[0]?.code).toBe("bake.bad-id");
    expect(result.error[0]?.path).toBe("storyTriggers[1]");
  });

  it("treats a missing id list as empty rather than an error", () => {
    const result = bakeLevel(storage);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.storyTriggers).toEqual([]);
    expect(result.value.assetPack).toEqual([]);
  });

  it("packs the header: spawn is typed, and an absent environment stays absent", () => {
    const result = bakeLevel(storage);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.spawn).toEqual({ position: [0, 1, 0], rotationY: 90 });
    // Absent means "the runtime's procedural sky". An empty object would claim the
    // level has no sky instead of saying nothing, which is a different thing.
    expect(result.value.environment).toBeNull();
    expect(result.value.environmentProfile).toBeNull();
    expect(result.value.lightingProfile).toBeNull();
  });

  it("copies an environment the level did write, without inventing its defaults", () => {
    const lit = {
      ...storage,
      environment: { skyAsset: null, fallback: "flat", shadowMinExtent: 0.25 },
      environmentProfile: "giza_field",
      lightingProfile: "dawn",
    };
    const result = bakeLevel(lit);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.environment).toEqual({ skyAsset: null, fallback: "flat", shadowMinExtent: 0.25 });
    expect(result.value.environmentProfile).toBe("giza_field");
    expect(result.value.lightingProfile).toBe("dawn");
  });

  it("rejects a level with no spawn", () => {
    const { spawn: _dropped, ...withoutSpawn } = storage;
    const result = bakeLevel(withoutSpawn);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error[0]?.code).toBe("bake.missing-spawn");
  });

  it("rejects an environment with no skyAsset, which the contract requires", () => {
    const result = bakeLevel({ ...storage, environment: { fallback: "flat" } });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error[0]?.code).toBe("bake.bad-sky-asset");
  });

  it("carries interactionId, and leaves it absent when the level did not set one", () => {
    const level = {
      ...storage,
      entities: [
        { id: "generator_01", asset: "prop.generator.small", position: [-6.4, 0, 12.6], yaw: 35, interactive: true, interactionId: "use_generator" },
        { id: "boulder_01", asset: "prop.boulder.01", position: [1, 0, 1], yaw: 0, interactive: false },
      ],
    };
    const result = bakeLevel(level);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const generator = result.value.entities.find((entity) => entity.id === "generator_01");
    const boulder = result.value.entities.find((entity) => entity.id === "boulder_01");
    expect(generator?.interactionId).toBe("use_generator");
    expect(boulder === undefined ? "missing" : "interactionId" in boulder).toBe(false);
  });

  it("carries variant and points model at the shared asset table", () => {
    const level = {
      ...storage,
      entities: [
        { id: "crate_01", asset: "prop.crate.wooden_01", position: [0, 0, 0], yaw: 0, interactive: false },
      ],
      structures: [
        { id: "tent_a", kind: "tent", position: [0, 0, 0], size: [3, 3, 3], yaw: 0, variant: "lit", model: "prop.tent.small" },
        { id: "stake_a", kind: "stake", position: [1, 0, 0], size: [1, 1, 1], yaw: 0 },
      ],
    };
    const result = bakeLevel(level);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const tent = result.value.structures.find((structure) => structure.id === "tent_a");
    const stake = result.value.structures.find((structure) => structure.id === "stake_a");
    expect(tent?.variant).toBe("lit");
    // The model lives in the same table an entity's asset does, not a second one.
    expect(tent?.model).toBe(result.value.assets.indexOf("prop.tent.small"));
    expect(result.value.assets).toContain("prop.crate.wooden_01");
    expect(stake === undefined ? "missing" : "model" in stake).toBe(false);
    expect(stake === undefined ? "missing" : "variant" in stake).toBe(false);
  });

  it("fails when a structure names a model that is not an asset id", () => {
    const level = {
      ...storage,
      structures: [{ id: "tent_a", kind: "tent", position: [0, 0, 0], size: [3, 3, 3], yaw: 0, model: 7 }],
    };
    const result = bakeLevel(level);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error[0]?.code).toBe("bake.bad-model");
  });

  it("refuses an interactive entity that names no interaction", () => {
    const level = {
      ...storage,
      entities: [{ id: "crate_01", asset: "prop.crate.wooden_01", position: [0, 0, 0], yaw: 0, interactive: true }],
    };
    const result = bakeLevel(level);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error[0]?.code).toBe("bake.unbound-interaction");
  });

  it("refuses to load a baked file whose interactive entity lost its interactionId", () => {
    // This is the shape an artifact baked by the older bake arrives in: the level
    // loads, the model appears, and nothing responds. It has to fail here.
    const bytes = JSON.stringify({
      formatVersion: BAKED_FORMAT_VERSION,
      schemaVersion: 1,
      levelId: "giza_field_base",
      displayName: "Giza",
      worldBounds: { min: [0, 0, 0], max: [1, 1, 1] },
      assets: ["prop.crate.wooden_01"],
      entities: [
        { id: "crate_01", asset: 0, position: [0, 0, 0], yaw: 0, scale: 1, interactive: true },
        { id: "rock_01", asset: 0, position: [1, 0, 0], yaw: 0, scale: 1, interactive: false },
      ],
      structures: [],
      audioZones: [],
      colliders: [],
      audioEmitters: [],
      storyTriggers: [],
      assetPack: [],
      spawn: { position: [0, 0, 0], yaw: 0 },
      environment: null,
      environmentProfile: null,
      lightingProfile: null,
    });
    const loaded = loadBakedLevel(bytes);
    expect(loaded.ok).toBe(false);
    if (loaded.ok) return;
    expect(loaded.error).toContain("crate_01");
    expect(loaded.error).toContain("interactionId");
  });

  it("fails the bake rather than silently dropping a field the storage form carries", () => {
    // The schema forbids additional properties, so a key that reaches here is a
    // field the bake forgot. interactionId was exactly that, on 26 entities.
    const level = {
      ...storage,
      entities: [
        { id: "a", asset: "prop.x", position: [0, 0, 0], yaw: 0, interactive: false, lean: 12 },
      ],
    };
    const result = bakeLevel(level);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error[0]?.code).toBe("bake.dropped-field");
    expect(result.error[0]?.message).toContain("lean");
  });

  it("leaves rest out entirely when everything is packed", () => {
    const result = bakeLevel(storage);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // This level has nothing the bake does not pack, so there is no rest field at
    // all. An empty object would be a promise that something goes in it.
    expect("rest" in result.value).toBe(false);
  });

  it("migrates before it bakes, and refuses a level from a newer build", () => {
    const newer = { ...storage, schemaVersion: 2 };
    const result = bakeLevel(newer);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error[0]?.code).toBe("storage.newer-than-code");
  });

  it("reports every broken entity at once instead of the first", () => {
    const broken = {
      ...storage,
      entities: [
        { id: "a", asset: "prop.x", position: [0, 0] },
        { id: "", asset: "prop.x", position: [0, 0, 0] },
      ],
    };
    const result = bakeLevel(broken);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.length).toBeGreaterThan(1);
  });
});

describe("loadBakedLevel", () => {
  it("round-trips a baked level through its bytes", () => {
    const baked = bakeLevel(storage);
    expect(baked.ok).toBe(true);
    if (!baked.ok) return;
    const loaded = loadBakedLevel(serializeBakedLevel(baked.value));
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.level.entities).toEqual(baked.value.entities);
    expect(loaded.level.assets).toEqual(baked.value.assets);
  });

  it("refuses a bake from another format version, loudly", () => {
    const stale = JSON.stringify({ formatVersion: BAKED_FORMAT_VERSION + 1, entities: [] });
    const loaded = loadBakedLevel(stale);
    expect(loaded.ok).toBe(false);
    if (loaded.ok) return;
    expect(loaded.error).toContain("re-run the bake");
  });

  it("refuses bytes that are not JSON", () => {
    const loaded = loadBakedLevel("{ not json");
    expect(loaded.ok).toBe(false);
  });
});

describe("the design in one example", () => {
  it("shows one entity in the storage form and in the baked form", () => {
    const written = {
      id: "ladder_01",
      asset: "prop.ladder.wooden_01",
      position: [8, -2.5, 3],
      scale: 1.2,
      interactive: true,
      interactionId: "climb_ladder",
    };
    const baked = bakeLevel({ ...storage, entities: [written] });
    expect(baked.ok).toBe(true);
    if (!baked.ok) return;
    console.log(`\nstorage: ${JSON.stringify(written)}`);
    console.log(`baked:   ${JSON.stringify(baked.value.entities[0])}`);
    console.log(`assets:  ${JSON.stringify(baked.value.assets)}\n`);
    expect(baked.value.entities[0]?.asset).toBe(0);
  });
});
