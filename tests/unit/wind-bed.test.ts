/**
 * The wind bed is always there, and never on top of a footstep.
 *
 * Two claims are checked here, both against the shipped files:
 *
 *  1. every profile's wind bed measures at least six dB under a footstep at the
 *     master bus - the level the player hears both at, after the zone weight and
 *     the bus gain - and the correction written into the registry is what gets it
 *     there, so the same measurement without the correction fails;
 *  2. the one parameter the bed follows is the player's own speed, referenced to
 *     the speed the movement code actually has.
 *
 * The files are decoded here rather than trusted from the registry, because the
 * registry's level numbers are what the correction was computed from.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, unlinkSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  AMBIENCE_PROFILES,
  DEFAULT_MIX_PROFILES,
  FOOTSTEP_TARGET_DBFS,
  WIND_BED_EVENTS,
  WIND_REST_DB,
  WIND_SPEED_FULL_MPS,
  ZONE_WEIGHT_GAIN,
  gainToDb,
  isWindBedEvent,
  bedCeilingDbfs,
  bedLevelDb,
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
  const raw = "/tmp/wind-bed.raw";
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

const registry = loadRegistry();
const audioById = new Map(
  registry.assets.filter((asset) => asset.kind === "audio").map((asset) => [asset.assetId as string, asset]),
);
const pathOf = (assetId: string): string => {
  const asset = audioById.get(assetId);
  if (asset?.runtimePath === undefined) throw new Error(`no runtime file for ${assetId}`);
  return resolve(REPO_ROOT, asset.runtimePath);
};

const busGain = (bus: "ambience" | "sfx"): number =>
  DEFAULT_MIX_PROFILES.headphones.gains.find((candidate) => candidate.bus === bus)?.gain ?? 1;

/** A footstep, heard at the master bus. */
const stepLevelDbfs = FOOTSTEP_TARGET_DBFS + gainToDb(busGain("sfx"));
const ceiling = bedCeilingDbfs(stepLevelDbfs);

/** The wind layers of a profile, with the file measured and the registry correction read. */
const layersOf = (profileId: keyof typeof AMBIENCE_PROFILES, useCorrection: boolean): BedLayerLevel[] =>
  AMBIENCE_PROFILES[profileId].layers
    .filter((layer) => isWindBedEvent(layer.event))
    .map((layer) => {
      const assetId = audioEventDefinition(layer.event)?.variants[0] as string | undefined;
      if (assetId === undefined) throw new Error(`${profileId}: ${layer.event} has no variant`);
      const measured = rmsDb(pathOf(assetId));
      const assetGainDb = useCorrection ? audioById.get(assetId)?.audio?.gainDb : undefined;
      return { eventId: layer.event, rmsDb: measured, layerGainDb: layer.gainDb, ...(assetGainDb === undefined ? {} : { assetGainDb }) };
    });

const levelOf = (profileId: keyof typeof AMBIENCE_PROFILES, useCorrection: boolean): number =>
  bedLevelDb(layersOf(profileId, useCorrection), {
    trimDb: AMBIENCE_PROFILES[profileId].trimDb,
    weightGain: ZONE_WEIGHT_GAIN,
    busGain: busGain("ambience"),
  });

const windProfiles = (Object.keys(AMBIENCE_PROFILES) as (keyof typeof AMBIENCE_PROFILES)[]).filter((id) =>
  AMBIENCE_PROFILES[id].layers.some((layer) => isWindBedEvent(layer.event)),
);

describe("the wind bed sits under the footsteps", () => {
  it("is at least six dB below a footstep in every profile that has wind", () => {
    expect(windProfiles.length).toBeGreaterThan(0);
    for (const id of windProfiles) {
      const level = levelOf(id, true);
      const margin = stepLevelDbfs - level;
      expect(Number.isFinite(level), `${id}: no measurable bed`).toBe(true);
      expect(margin, `${id}: bed ${level.toFixed(2)} dBFS against a step at ${stepLevelDbfs.toFixed(2)}`).toBeGreaterThanOrEqual(6);
    }
  });

  it("would be too loud without the measured correction, so the correction is doing the work", () => {
    // The defect this guards against: a correction written into the registry that
    // nobody applies, or applied at a level that never mattered. Every wind bed
    // is measured both ways; at least the loudest one has to be over the line
    // uncorrected, or this test would pass on a mix that never had a problem.
    const uncorrected = windProfiles.map((id) => levelOf(id, false));
    expect(Math.max(...uncorrected)).toBeGreaterThan(ceiling);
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
});

describe("the wind bed follows the player's speed", () => {
  it("is referenced to the speed the movement code actually has", () => {
    // A curve referenced to a number of its own would top out at a speed nobody
    // moves at; this holds it to the jog.
    expect(WIND_SPEED_FULL_MPS).toBe(SPEEDS["stand:jog"]);
    expect(WIND_SPEED_FULL_MPS).toBeGreaterThan(SPEEDS["stand:walk"]);
  });

  it("drops when the player stops and opens when they jog", () => {
    expect(windSpeedGainDb(0)).toBeCloseTo(WIND_REST_DB, 6);
    expect(windSpeedGainDb(WIND_SPEED_FULL_MPS)).toBeCloseTo(0, 6);
    expect(windSpeedGainDb(SPEEDS["stand:walk"])).toBeLessThan(0);
    expect(windSpeedGainDb(SPEEDS["stand:walk"])).toBeGreaterThan(WIND_REST_DB);
    // Faster than the game can move is not louder than the ceiling, and a bad
    // frame is not a reason for a negative gain.
    expect(windSpeedGainDb(WIND_SPEED_FULL_MPS * 10)).toBeCloseTo(0, 6);
    expect(windSpeedGainDb(-3)).toBeCloseTo(WIND_REST_DB, 6);
    expect(windSpeedGainDb(Number.NaN)).toBeCloseTo(WIND_REST_DB, 6);
  });

  it("rises with every step of speed, with no flat spot in the middle", () => {
    const speeds = [0, 0.5, 1.15, 1.6, 2.6, 3.4, 4.4];
    const gains = speeds.map((speed) => windSpeedGainDb(speed));
    for (let index = 1; index < gains.length; index += 1) {
      expect(gains[index] as number).toBeGreaterThan(gains[index - 1] as number);
    }
  });

  it("measures the speed from the listener and smooths it", () => {
    // A frame's distance is noisy, so the value the bed follows is filtered.
    expect(windSpeedMps(0, null, [0, 0, 0], 0.016)).toBe(0);
    expect(windSpeedMps(2, [0, 0, 0], [0, 0, 0], 0)).toBe(2);
    let speed = 0;
    const step = 0.44; // 4.4 m/s at ten frames a second
    let position: [number, number, number] = [0, 0, 0];
    for (let frame = 0; frame < 40; frame += 1) {
      const next: [number, number, number] = [position[0] + step, 0, 0];
      speed = windSpeedMps(speed, position, next, 0.1);
      position = next;
    }
    expect(speed).toBeCloseTo(WIND_SPEED_FULL_MPS, 1);
    // Standing still again comes back down to nothing, not to a floor.
    for (let frame = 0; frame < 60; frame += 1) speed = windSpeedMps(speed, position, position, 0.1);
    expect(speed).toBeLessThan(0.05);
  });
});
