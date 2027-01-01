/**
 * Every bed sits under the footsteps, and the wind is the one that moves.
 *
 * Three claims are checked here, all against the shipped files:
 *
 *  1. every profile's whole bed measures six dB under a footstep, give or take
 *     two, at the speed a player spends the level at - and the corrections in the
 *     registry are what get it there, so the same measurement without them fails;
 *  2. the wind bed on its own never comes within six dB of a footstep either;
 *  3. the one parameter the wind follows is the player's own speed, referenced to
 *     the speed the movement code actually has.
 *
 * The files are decoded here rather than trusted from the registry, because the
 * registry's level numbers are what the corrections were computed from.
 */
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { readFileSync, unlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  AMBIENCE_PROFILES,
  BED_STEP_MARGIN_DB,
  DEFAULT_MIX_PROFILES,
  FOOTSTEP_TARGET_DBFS,
  WIND_BED_EVENTS,
  WIND_REST_DB,
  ZONE_WEIGHT_GAIN,
  bedLevelDb,
  gainToDb,
  isWindBedEvent,
  windSpeedGainDb,
  windSpeedMps,
  type BedLayerLevel,
} from "@echo/audio-system";
import { SPEEDS } from "@echo/gameplay";
import { audioEventDefinition } from "@echo/shared-contracts";
import { REPO_ROOT, loadRegistry } from "../helpers/repo.js";

/**
 * RMS of a shipped file, decoded to raw PCM.
 *
 * The master graph rolls off below 32 Hz before anything is heard, and a wind
 * recording carries more of its energy down there than a footstep does, so the
 * same roll-off is applied to both sides of the comparison. Measuring without it
 * would flatter the bed.
 */
const rmsDb = (path: string): number => {
  // Not "/tmp": this runs on windows-latest too, where that path does not exist and
  // the four tests that read the raw file failed on every run, not intermittently.
  const raw = join(tmpdir(), "wind-bed.raw");
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", path, "-ac", "1", "-ar", "16000", "-af", "highpass=f=32", "-f", "s16le", raw]);
  const buffer = readFileSync(raw);
  unlinkSync(raw);
  let sum = 0;
  const count = buffer.length / 2;
  for (let index = 0; index < count; index += 1) {
    const sample = buffer.readInt16LE(index * 2) / 32768;
    sum += sample * sample;
  }
  return 20 * Math.log10(Math.sqrt(sum / Math.max(count, 1)) || 1e-12);
};

/**
 * Every file is decoded once.
 *
 * The measurement is a real decode - that is what makes it worth having - and a
 * decode is the expensive part. Without this cache the budget test decodes the
 * same eleven files once per profile and the mutation test does it again, which
 * is a couple of hundred ffmpeg spawns for six files and five seconds of a busy
 * runner's time.
 */
const measured = new Map<string, number>();

const rmsOf = (assetId: string): number => {
  const cached = measured.get(assetId);
  if (cached !== undefined) return cached;
  const value = rmsDb(pathOf(assetId));
  measured.set(assetId, value);
  return value;
};

const registry = loadRegistry();
const audioById = new Map(
  registry.assets.filter((asset) => asset.kind === "audio").map((asset) => [asset.assetId as string, asset]),
);
const profileLevels = registry.ambienceProfiles ?? {};

const pathOf = (assetId: string): string => {
  const asset = audioById.get(assetId);
  if (asset?.runtimePath === undefined) throw new Error(`no runtime file for ${assetId}`);
  return resolve(REPO_ROOT, asset.runtimePath);
};

const busGain = (bus: "ambience" | "sfx"): number =>
  DEFAULT_MIX_PROFILES.headphones.gains.find((candidate) => candidate.bus === bus)?.gain ?? 1;

/** A footstep, heard at the master bus. */
const stepLevelDbfs = FOOTSTEP_TARGET_DBFS + gainToDb(busGain("sfx"));
const targetDbfs = stepLevelDbfs - BED_STEP_MARGIN_DB;

type ProfileId = keyof typeof AMBIENCE_PROFILES;

interface Corrections {
  /** Use the per-file wind correction the registry measured. */
  readonly wind: boolean;
  /** Use the per-profile trim the registry measured. */
  readonly trim: boolean;
}

/**
 * A profile's layers, measured from the files, with the corrections that apply.
 *
 * The wind carries a correction per file; everything else carries the profile's
 * own trim. Both are read from the registry and both can be switched off, so the
 * defect each one fixes can be measured as well as the fix.
 */
const layersOf = (profileId: ProfileId, corrections: Corrections): BedLayerLevel[] =>
  AMBIENCE_PROFILES[profileId].layers
    .map((layer) => {
      const assetId = audioEventDefinition(layer.event)?.variants[0] as string | undefined;
      if (assetId === undefined) return null;
      const wind = isWindBedEvent(layer.event);
      const assetGainDb = wind
        ? corrections.wind
          ? audioById.get(assetId)?.audio?.gainDb
          : undefined
        : corrections.trim
          ? profileLevels[profileId]?.trimDb
          : undefined;
      return {
        eventId: layer.event,
        rmsDb: rmsOf(assetId),
        layerGainDb: layer.gainDb,
        ...(assetGainDb === undefined ? {} : { assetGainDb }),
      };
    })
    .filter((layer): layer is BedLayerLevel => layer !== null);

const levelOf = (profileId: ProfileId, corrections: Corrections): number =>
  bedLevelDb(layersOf(profileId, corrections), {
    trimDb: AMBIENCE_PROFILES[profileId].trimDb,
    weightGain: ZONE_WEIGHT_GAIN,
    busGain: busGain("ambience"),
  });

const profileIds = Object.keys(AMBIENCE_PROFILES) as ProfileId[];

describe("every bed sits under the footsteps", () => {
  // A real decode of every file in the profile, not a table lookup: that is the
  // point of the test, and it is why it gets its own timeout. Five seconds is the
  // vitest default and a busy runner with several renders on it took 5.1.
  it("measures six dB under, give or take two, in every profile", { timeout: 30_000 }, () => {
    expect(profileIds.length).toBeGreaterThan(0);
    for (const id of profileIds) {
      const margin = stepLevelDbfs - levelOf(id, { wind: true, trim: true });
      expect(margin, `${id} measures ${margin.toFixed(2)} dB under a footstep`).toBeGreaterThanOrEqual(BED_STEP_MARGIN_DB - 2);
      expect(margin, `${id} measures ${margin.toFixed(2)} dB under a footstep`).toBeLessThanOrEqual(BED_STEP_MARGIN_DB + 2);
    }
  });

  it("would be over the line without the measured corrections, so they are doing the work", { timeout: 30_000 }, () => {
    // The defect this guards against: a correction written into the registry that
    // nobody applies. Every profile is measured both ways, and at least one has to
    // be over the line uncorrected, or this test would pass on a mix that never
    // had a problem.
    const uncorrected = profileIds.map((id) => stepLevelDbfs - levelOf(id, { wind: false, trim: false }));
    expect(Math.min(...uncorrected)).toBeLessThan(BED_STEP_MARGIN_DB - 2);
  });

  it("is the profile trim, not the wind, that brings the tunnel under the line", { timeout: 30_000 }, () => {
    // The tunnel has no wind at all, so its correction can only be the profile's.
    const margin = stepLevelDbfs - levelOf("tunnel_deep", { wind: true, trim: true });
    const without = stepLevelDbfs - levelOf("tunnel_deep", { wind: true, trim: false });
    expect(without).toBeLessThan(0);
    expect(margin).toBeGreaterThanOrEqual(BED_STEP_MARGIN_DB - 2);
  });
});

describe("the wind bed", () => {
  it("never comes within six dB of a footstep on its own", { timeout: 30_000 }, () => {
    const windProfiles = profileIds.filter((id) => AMBIENCE_PROFILES[id].layers.some((layer) => isWindBedEvent(layer.event)));
    expect(windProfiles.length).toBeGreaterThan(0);
    for (const id of windProfiles) {
      const windOnly = AMBIENCE_PROFILES[id].layers.filter((layer) => isWindBedEvent(layer.event));
      const level = bedLevelDb(
        windOnly.map((layer) => {
          const assetId = audioEventDefinition(layer.event)?.variants[0] as string | undefined;
          if (assetId === undefined) throw new Error(`${id}: ${layer.event} has no variant`);
          return {
            eventId: layer.event,
            rmsDb: rmsOf(assetId),
            layerGainDb: layer.gainDb,
            ...(audioById.get(assetId)?.audio?.gainDb === undefined ? {} : { assetGainDb: audioById.get(assetId)?.audio?.gainDb as number }),
          };
        }),
        { trimDb: AMBIENCE_PROFILES[id].trimDb, weightGain: ZONE_WEIGHT_GAIN, busGain: busGain("ambience") },
      );
      const margin = stepLevelDbfs - level;
      expect(margin, `${id}: wind measures ${margin.toFixed(2)} dB under a footstep`).toBeGreaterThanOrEqual(BED_STEP_MARGIN_DB);
    }
  });

  it("keeps every wind layer on the ambience bus, looping and not positional", () => {
    for (const eventId of WIND_BED_EVENTS) {
      const definition = audioEventDefinition(eventId);
      expect(definition, `${eventId} is not in the catalog`).toBeDefined();
      expect(definition?.bus, `${eventId} must sit on the ambience bus`).toBe("ambience");
      expect(definition?.loop, `${eventId} must loop`).toBe(true);
      expect(definition?.spatial, `${eventId} must not be positional`).toBe(false);
      const assetId = definition?.variants[0] as string | undefined;
      expect(assetId, `${eventId} has no variant`).toBeDefined();
      expect(audioById.get(assetId as string)?.audio?.rmsDb, `${assetId} has no measured level`).toBeTypeOf("number");
    }
  });

  it("names every wind layer as wind, and uses every name it has", () => {
    // Both directions: a wind layer left out of the set is a layer that stays at a
    // fixed level over the footsteps, and a name nobody uses is a modulation that
    // is wired to nothing.
    const used = new Set<string>();
    for (const profile of Object.values(AMBIENCE_PROFILES)) {
      for (const layer of profile.layers) {
        if (!layer.event.includes("wind") && !layer.event.includes("sand_hiss")) continue;
        used.add(layer.event);
        expect(isWindBedEvent(layer.event), `${profile.id}: ${layer.event} is wind but is not in WIND_BED_EVENTS`).toBe(true);
      }
    }
    for (const eventId of WIND_BED_EVENTS) {
      expect(used.has(eventId), `${eventId} is in WIND_BED_EVENTS but no profile plays it`).toBe(true);
    }
  });

  it("plays only events that exist", () => {
    // A layer for an event the catalog does not have is a layer that has never
    // played: it is skipped by the runtime and counted by nobody. The open-desert
    // profile carried one for `audio.ambience.camp` for exactly that long.
    for (const profile of Object.values(AMBIENCE_PROFILES)) {
      for (const layer of profile.layers) {
        expect(audioEventDefinition(layer.event), `${profile.id}: ${layer.event} is not in the catalog`).toBeDefined();
      }
    }
  });
});

describe("the wind bed follows the player's speed", () => {
  /**
   * The reference is the walk, taken from the movement code.
   *
   * Nothing here compares a number in this repository to the same number typed
   * again: every assertion is written against SPEEDS, so the day the walk is
   * re-tuned the test keeps measuring the same property instead of failing on
   * the re-tune. The speed a test has to name is the one the game runs at.
   */
  const walk = SPEEDS["stand:walk"];
  const jog = SPEEDS["stand:jog"];

  it("reaches its ceiling at the walk, and not before or after", () => {
    expect(windSpeedGainDb(walk, walk)).toBeCloseTo(0, 6);
    expect(windSpeedGainDb(walk * 0.99, walk)).toBeLessThan(0);
    expect(windSpeedGainDb(jog, walk)).toBeCloseTo(0, 6);
    expect(walk).toBeLessThan(jog);
  });

  it("drops when the player stops", () => {
    expect(windSpeedGainDb(0, walk)).toBeCloseTo(WIND_REST_DB, 6);
    expect(windSpeedGainDb(walk / 2, walk)).toBeCloseTo(WIND_REST_DB / 2, 6);
    expect(windSpeedGainDb(-3, walk)).toBeCloseTo(WIND_REST_DB, 6);
    expect(windSpeedGainDb(Number.NaN, walk)).toBeCloseTo(WIND_REST_DB, 6);
    // A reference of zero would divide by zero: the bed goes to its ceiling
    // rather than to a gain nobody can reason about.
    expect(windSpeedGainDb(walk, 0)).toBeCloseTo(0, 6);
  });

  it("rises with every step of speed, with no flat spot in the middle", () => {
    const speeds = [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1].map((fraction) => fraction * walk);
    const gains = speeds.map((speed) => windSpeedGainDb(speed, walk));
    for (let index = 1; index < gains.length; index += 1) {
      expect(gains[index] as number).toBeGreaterThan(gains[index - 1] as number);
    }
  });

  it("measures the speed from the listener and smooths it", () => {
    // A frame's distance is noisy, so the value the bed follows is filtered.
    expect(windSpeedMps(0, null, [0, 0, 0], 0.016)).toBe(0);
    expect(windSpeedMps(2, [0, 0, 0], [0, 0, 0], 0)).toBe(2);
    let speed = 0;
    const step = walk * 0.1; // a walk at ten frames a second
    let position: [number, number, number] = [0, 0, 0];
    for (let frame = 0; frame < 40; frame += 1) {
      const next: [number, number, number] = [position[0] + step, 0, 0];
      speed = windSpeedMps(speed, position, next, 0.1);
      position = next;
    }
    expect(speed).toBeCloseTo(walk, 2);
    // Standing still again comes back down to nothing, not to a floor.
    for (let frame = 0; frame < 60; frame += 1) speed = windSpeedMps(speed, position, position, 0.1);
    expect(speed).toBeLessThan(0.05);
  });
});
