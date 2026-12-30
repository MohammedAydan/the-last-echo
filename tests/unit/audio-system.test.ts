import { describe, expect, it } from "vitest";
import {
  reverbAssetId,
  reverbSendDb,
  reverbSendGain,
  reverbSpec,
  airCutoffHz,
  ambienceProfile,
  distanceGain,
  dominantZone,
  footstepEventId,
  occlusionAmount,
  occlusionCutoffHz,
  occlusionGain,
  occludersBetween,
  segmentIntersectsBox,
  smoothWeight,
  stepPlayback,
  stereoPan,
  azimuthDegrees,
  directionSector,
  elevationDegrees,
  zoneMix,
  zoneWeight,
} from "@echo/audio-system";
import {
  AMBIENCE_PROFILE_IDS,
  AUDIO_EVENTS,
  SURFACE_TYPES,
  AUDIO_VARIANT_ASSET_IDS,
  audioEventDefinition,
  isAmbienceProfileId,
  type AudioZone,
  type AudioZoneId,
  type Vec3,
} from "@echo/shared-contracts";
import { INTERACTION_SOUNDS, SURFACES, soundsForInteraction } from "@echo/gameplay";
import { AMBIENCE_PROFILES } from "@echo/audio-system";
import { levelInteractions, loadRegistry } from "../helpers/repo.js";

const zone = (overrides: Partial<AudioZone> = {}): AudioZone => ({
  id: "test_room" as AudioZoneId,
  shape: "box",
  bounds: [20, 8, 20],
  profile: "test_room",
  ...overrides,
});

describe("distance attenuation", () => {
  it("is 1 at the reference distance and 0 at the maximum", () => {
    expect(distanceGain(1.5)).toBe(1);
    expect(distanceGain(0.2)).toBe(1);
    expect(distanceGain(40)).toBe(0);
    expect(distanceGain(400)).toBe(0);
  });

  it("falls monotonically in between", () => {
    const samples = [2, 5, 10, 20, 30].map((distance) => distanceGain(distance));
    for (let index = 1; index < samples.length; index += 1) {
      expect(samples[index]!).toBeLessThan(samples[index - 1]!);
    }
  });

  it("dulls the top end with distance before the sound is gone", () => {
    expect(airCutoffHz(1)).toBe(20000);
    expect(airCutoffHz(30)).toBeLessThan(airCutoffHz(5));
    expect(airCutoffHz(30)).toBeGreaterThanOrEqual(1200);
  });
});

describe("occlusion", () => {
  const box = { min: [4, 0, -1] as Vec3, max: [5, 3, 1] as Vec3 };

  it("detects a wall between the listener and the sound", () => {
    expect(segmentIntersectsBox([0, 1, 0], [10, 1, 0], box)).toBe(true);
    expect(segmentIntersectsBox([0, 1, 5], [10, 1, 5], box)).toBe(false);
  });

  it("counts the walls on the line", () => {
    const second = { min: [7, 0, -1] as Vec3, max: [8, 3, 1] as Vec3 };
    expect(occludersBetween([0, 1, 0], [10, 1, 0], [box, second])).toBe(2);
    expect(occludersBetween([0, 1, 5], [10, 1, 5], [box, second])).toBe(0);
  });

  it("muffles behind a wall without silencing it", () => {
    expect(occlusionAmount(0)).toBe(0);
    expect(occlusionAmount(1)).toBeGreaterThan(0.6);
    expect(occlusionAmount(4)).toBeLessThan(1);
    expect(occlusionGain(occlusionAmount(1))).toBeLessThan(0.6);
    expect(occlusionGain(occlusionAmount(1))).toBeGreaterThan(0.3);
    expect(occlusionCutoffHz(occlusionAmount(1))).toBeLessThan(1000);
    expect(occlusionCutoffHz(0)).toBe(20000);
  });
});

describe("listener geometry", () => {
  const pose = { position: [0, 1, 0] as Vec3, forward: [0, 0, -1] as Vec3 };

  it("reports azimuth clockwise from forward", () => {
    expect(azimuthDegrees(pose, [0, 1, -5])).toBeCloseTo(0, 5);
    expect(azimuthDegrees(pose, [5, 1, 0])).toBeCloseTo(90, 5);
    expect(azimuthDegrees(pose, [-5, 1, 0])).toBeCloseTo(-90, 5);
    expect(Math.abs(azimuthDegrees(pose, [0, 1, 5]))).toBeCloseTo(180, 5);
  });

  it("maps azimuth to the eight sectors the indicator shows", () => {
    expect(directionSector(0)).toBe("front");
    expect(directionSector(90)).toBe("right");
    expect(directionSector(-90)).toBe("left");
    expect(directionSector(180)).toBe("back");
    expect(directionSector(370)).toBe("front");
    expect(directionSector(45)).toBe("front_right");
  });

  it("reports elevation and stereo pan", () => {
    expect(elevationDegrees(pose, [0, 5, -5])).toBeGreaterThan(20);
    expect(stereoPan(pose, [5, 1, 0])).toBeCloseTo(1, 5);
    expect(stereoPan(pose, [-5, 1, 0])).toBeCloseTo(-1, 5);
  });
});

describe("audio zones", () => {
  it("is 1 inside and 0 beyond the fade band", () => {
    expect(zoneWeight(zone(), [0, 1.8, 0])).toBe(1);
    expect(zoneWeight(zone(), [0, 1.8, 20])).toBe(0);
    const justOutside = zoneWeight(zone(), [0, 1.8, 11]);
    expect(justOutside).toBeGreaterThan(0);
    expect(justOutside).toBeLessThan(1);
  });

  it("uses a sphere when the zone is a sphere", () => {
    const sphere = zone({ shape: "sphere", bounds: [10, 10, 10] });
    expect(zoneWeight(sphere, [0, 1, 0])).toBe(1);
    expect(zoneWeight(sphere, [8, 1, 0])).toBe(0);
  });

  it("orders active zones by weight and fades smoothly", () => {
    const mixes = zoneMix([zone(), zone({ id: "wind_open" as AudioZoneId, bounds: [80, 30, 80], profile: "desert_open" })], [0, 1, 0]);
    expect(mixes[0]?.profile).toBe("test_room");
    expect(dominantZone(mixes)?.profile).toBe("test_room");
    const rising = smoothWeight(0, 1, 0.35);
    expect(rising).toBeGreaterThan(0.4);
    expect(rising).toBeLessThan(0.6);
    expect(smoothWeight(1, 1, 0.5)).toBe(1);
  });

  it("has a profile for every id the level may name", () => {
    for (const id of AMBIENCE_PROFILE_IDS) {
      expect(isAmbienceProfileId(id)).toBe(true);
      const profile = ambienceProfile(id);
      expect(profile).toBeDefined();
      expect(profile?.layers.length).toBeGreaterThan(0);
    }
    expect(ambienceProfile("not_a_profile")).toBeUndefined();
  });
});

describe("footsteps", () => {
  it("maps a surface to its catalog event", () => {
    expect(footstepEventId("sand")).toBe("audio.step.sand");
    expect(audioEventDefinition("audio.step.stone")).toBeDefined();
  });

  it("picks a registered variant and scales with noise", () => {
    const definition = audioEventDefinition("audio.step.sand")!;
    const quiet = stepPlayback({ surface: "sand", noise: 0.2, position: [0, 0, -2], listener: [0, 1.8, 0], occlusion: 0, strideIndex: 3 });
    const loud = stepPlayback({ surface: "sand", noise: 1, position: [0, 0, -2], listener: [0, 1.8, 0], occlusion: 0, strideIndex: 3 });
    expect(quiet).not.toBeNull();
    expect(definition.variants).toContain(quiet!.assetId);
    expect(loud!.gainDb).toBeGreaterThan(quiet!.gainDb);
  });

  it("is silent past the event's maximum distance", () => {
    const far = stepPlayback({ surface: "sand", noise: 1, position: [0, 0, -80], listener: [0, 1.8, 0], occlusion: 0, strideIndex: 1 });
    expect(far).toBeNull();
  });

  it("is deterministic for the same step", () => {
    const a = stepPlayback({ surface: "stone", noise: 0.8, position: [1, 0, 2], listener: [0, 1.8, 0], occlusion: 0, strideIndex: 9 });
    const b = stepPlayback({ surface: "stone", noise: 0.8, position: [1, 0, 2], listener: [0, 1.8, 0], occlusion: 0, strideIndex: 9 });
    expect(a?.assetId).toBe(b?.assetId);
    expect(a?.pitchCents).toBe(b?.pitchCents);
  });
});

describe("audio catalog and registry", () => {
  const registry = loadRegistry();

  it("registers every catalog variant as a ready audio asset", () => {
    for (const assetId of AUDIO_VARIANT_ASSET_IDS) {
      const entry = registry.assets.find((candidate) => candidate.assetId === assetId);
      expect(entry, `${assetId} is in the catalog but not the registry`).toBeDefined();
      expect(entry?.kind).toBe("audio");
      expect(entry?.status).toBe("ready");
      // Either the project made it, or a licence row owns it (validate:licenses
      // is what proves that row is approved).
      expect(typeof entry?.licenseRecordId).toBe("string");
    }
  });

  it("has no registry audio asset the catalog cannot play", () => {
    const registered = registry.assets.filter((entry) => entry.kind === "audio").map((entry) => entry.assetId);
    for (const assetId of registered) {
      expect(AUDIO_VARIANT_ASSET_IDS).toContain(assetId);
    }
  });

  it("gives every event at least one variant and a sane level", () => {
    for (const definition of AUDIO_EVENTS) {
      expect(definition.variants.length).toBeGreaterThan(0);
      expect(definition.gainDb).toBeLessThanOrEqual(0);
      if (definition.spatial) expect(definition.maxDistance).toBeGreaterThan(0);
    }
  });
});

describe("reverb spaces", () => {
  it("gives every space a longer tail the more enclosed it is", () => {
    const tails = ["open_air", "small_room", "corridor", "tunnel"].map((space) => reverbSpec(space as never).decaySeconds);
    for (let index = 1; index < tails.length; index += 1) {
      expect(tails[index]!).toBeGreaterThan(tails[index - 1]!);
    }
    expect(reverbSpec("open_air").wetDb).toBeLessThan(reverbSpec("tunnel").wetDb);
  });

  it("sends more into the room as the sound gets farther away", () => {
    expect(reverbSendDb("tunnel", 20)).toBeGreaterThan(reverbSendDb("tunnel", 0));
    expect(reverbSendGain("tunnel", 0)).toBeLessThan(1);
    expect(reverbSendGain("tunnel", 200)).toBeLessThanOrEqual(1);
  });

  it("names an impulse response asset for every space", () => {
    for (const space of ["open_air", "small_room", "corridor", "tunnel"] as const) {
      expect(reverbAssetId(space)).toBe(`audio.reverb.${space}_v1`);
    }
  });

  it("puts every ambience profile in a space", () => {
    for (const id of AMBIENCE_PROFILE_IDS) {
      const profile = ambienceProfile(id);
      expect(profile?.reverb, `${id} has no reverb space`).toBeDefined();
    }
    expect(ambienceProfile("street_night")?.layers.some((layer) => layer.event === "audio.ambience.city_hum")).toBe(true);
  });
});

/** A recorded take: the file's own licence tag says where it came from. */
const isRecordedTake = (assetId: string): boolean => /_cc0_|_ccby_|_pd\b/.test(assetId) || assetId.endsWith("_pd");

describe("licensed audio leads the mix", () => {
  it("plays the licensed footstep takes before the synthesised ones", () => {
    for (const surface of ["sand", "stone"] as const) {
      const definition = audioEventDefinition(`audio.step.${surface}`)!;
      expect(isRecordedTake(definition.variants[0] as string), `${surface} leads with ${definition.variants[0]}`).toBe(true);
      expect(definition.variants.some((variant) => !isRecordedTake(variant as string))).toBe(true);
    }
  });

  it("keeps music on the music bus, non-spatial and loop only where the file loops", () => {
    const music = AUDIO_EVENTS.filter((definition) => definition.bus === "music");
    // The sting plus the licensed cue library (batch 4). The bible forbids
    // constant music, so cues are triggered, never layered into a bed profile.
    expect(music.map((definition) => definition.id)).toContain("audio.music.sting");
    for (const definition of music) {
      expect(definition.spatial, `${definition.id} must not be positional`).toBe(false);
      expect(definition.maxDistance).toBe(0);
    }
    const loops = music.filter((definition) => definition.loop).map((definition) => definition.id);
    expect(loops.sort()).toEqual(["audio.music.desert_loop", "audio.music.watch_the_sand"]);
    for (const profile of Object.values(AMBIENCE_PROFILES)) {
      for (const layer of profile.layers) {
        expect(
          audioEventDefinition(layer.event)?.bus,
          `${profile.id} must not layer music (${layer.event})`,
        ).not.toBe("music");
      }
    }
  });
});

describe("bed balance", () => {
  it("keeps every layer inside a window where it is heard but never leads the profile", () => {
    for (const profile of Object.values(AMBIENCE_PROFILES)) {
      const gains = profile.layers.map((layer) => layer.gainDb);
      const lead = Math.max(...gains);
      for (const layer of profile.layers) {
        // A layer more than 26 dB under the lead bed is silent in practice, and
        // a layer above the lead means the profile is named for the wrong thing.
        expect(layer.gainDb, `${profile.id}/${layer.event} is buried`).toBeGreaterThanOrEqual(lead - 26);
        expect(layer.gainDb, `${profile.id}/${layer.event} leads the profile`).toBeLessThanOrEqual(lead);
      }
    }
  });
});

describe("surfaces", () => {
  it("has one footstep event for every surface a collider can declare", () => {
    for (const surface of SURFACE_TYPES) {
      expect(SURFACES).toContain(surface);
      const definition = audioEventDefinition(`audio.step.${surface}`);
      expect(definition, `no audio.step.${surface} in the catalog`).toBeDefined();
      expect(definition?.variants.length ?? 0).toBeGreaterThan(0);
    }
    expect([...SURFACES].sort()).toEqual([...SURFACE_TYPES].sort());
  });

  it("plays a licensed take first on every surface that has one", () => {
    for (const surface of ["sand", "stone", "wood", "metal", "water", "gravel", "mud"] as const) {
      const definition = audioEventDefinition(`audio.step.${surface}`)!;
      expect(
        isRecordedTake(definition.variants[0] as string),
        `${surface} does not lead with a licensed take: ${definition.variants[0]}`,
      ).toBe(true);
    }
  });
});

describe("interaction sounds", () => {
  const levels = levelInteractions();

  it("gives every interaction in every shipped level a sound", () => {
    const silent: string[] = [];
    for (const { file, interactionIds } of levels) {
      for (const id of interactionIds) {
        if (soundsForInteraction(id) === undefined) silent.push(`${id} (${file})`);
      }
    }
    expect(silent, "interactions a player can use with no sound").toEqual([]);
  });

  it("names no interaction that no shipped level contains", () => {
    const placed = new Set(levels.flatMap((level) => level.interactionIds));
    const dead = Object.keys(INTERACTION_SOUNDS).filter((id) => !placed.has(id));
    expect(dead, "sounds for interactions no level has").toEqual([]);
  });

  it("names a catalog event for every interaction that makes a sound", () => {
    for (const [interactionId, sound] of Object.entries(INTERACTION_SOUNDS)) {
      expect(audioEventDefinition(sound.enter), `${interactionId} enter`).toBeDefined();
      if (sound.exit !== undefined) expect(audioEventDefinition(sound.exit), `${interactionId} exit`).toBeDefined();
    }
  });

  it("has no sound for an interaction it does not know", () => {
    expect(soundsForInteraction("not_an_interaction")).toBeUndefined();
  });
});
