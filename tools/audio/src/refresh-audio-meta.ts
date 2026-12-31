/**
 * Re-measures every shipped audio file and writes the numbers into the registry.
 *
 * The registry's audio block is a measurement, not an entry someone types: bytes,
 * duration, channels and codec come from the file that actually ships, so a
 * re-encode cannot leave a stale size behind. The event binding and the loop flag
 * come from the catalog, which is where they are authored.
 *
 * Run: pnpm audio:refresh
 */
import { readFileSync, writeFileSync, existsSync, unlinkSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { AUDIO_EVENTS } from "@echo/shared-contracts";
import {
  AMBIENCE_PROFILES,
  BED_STEP_MARGIN_DB,
  DEFAULT_MIX_PROFILES,
  FOOTSTEP_PEAK_CEILING_DBFS,
  FOOTSTEP_TARGET_DBFS,
  OFFSET_BED_GAIN_DB,
  ZONE_WEIGHT_GAIN,
  gainToDb,
  isWindBedEvent,
  offsetVoicesFor,
} from "@echo/audio-system";

const REPO_ROOT = resolve(import.meta.dirname, "../../..");
const REGISTRY = resolve(REPO_ROOT, "assets/manifests/asset-registry.json");

interface AudioBlock {
  bytes: number;
  durationSec: number;
  channels: number;
  codec: string;
  loop: boolean;
  eventId: string;
  rmsDb?: number;
  peakDb?: number;
  gainDb?: number;
}

interface Entry {
  assetId: string;
  kind: string;
  status: string;
  runtimePath: string;
  audio?: AudioBlock;
  bytes?: number;
  durationSec?: number;
  channels?: number;
  codec?: string;
  loop?: boolean;
  eventId?: string;
}

const eventOf = new Map<string, { eventId: string; loop: boolean }>();
for (const event of AUDIO_EVENTS) {
  for (const variant of event.variants) eventOf.set(variant as string, { eventId: event.id, loop: event.loop });
}

/**
 * RMS and peak of a take, measured by decoding it to raw PCM.
 *
 * The level correction is derived from this rather than typed: a take whose
 * file is replaced gets a new number the next time this runs, and nobody has to
 * remember that the old number was a measurement.
 */
const levels = (path: string): { rmsDb: number; peakDb: number } => {
  const raw = resolve(REPO_ROOT, "assets/runtime/audio/.levels.raw");
  try {
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", path, "-ac", "1", "-ar", "16000", "-f", "s16le", raw]);
    const buffer = readFileSync(raw);
    let sum = 0;
    let peak = 0;
    const count = buffer.length / 2;
    for (let index = 0; index < count; index += 1) {
      const sample = buffer.readInt16LE(index * 2) / 32768;
      sum += sample * sample;
      const magnitude = Math.abs(sample);
      if (magnitude > peak) peak = magnitude;
    }
    return {
      rmsDb: Number((20 * Math.log10(Math.sqrt(sum / Math.max(count, 1)) || 1e-12)).toFixed(2)),
      peakDb: Number((20 * Math.log10(peak || 1e-12)).toFixed(2)),
    };
  } finally {
    // The decode lands next to the files that ship, and a scratch file left
    // there is a file the runtime allowlist counts: one run of this tool was
    // enough to make check:runtime-allowlist report 848 on disk against 847.
    if (existsSync(raw)) unlinkSync(raw);
  }
};

const measure = (path: string): { bytes: number; durationSec: number; channels: number; codec: string } => {
  const raw = execFileSync("ffprobe", [
    "-v", "error", "-show_entries", "format=duration,size:stream=channels,codec_name", "-of", "json", path,
  ]).toString();
  const parsed = JSON.parse(raw) as {
    format?: { duration?: string; size?: string };
    streams?: { channels?: number; codec_name?: string }[];
  };
  const stream = parsed.streams?.[0] ?? {};
  return {
    bytes: Number(parsed.format?.size ?? 0),
    durationSec: Number(Number(parsed.format?.duration ?? 0).toFixed(3)),
    channels: stream.channels ?? 0,
    codec: stream.codec_name ?? "unknown",
  };
};

/**
 * Every bed has to sit under the footsteps, and how far it has to come down is a
 * property of the files: the layers come from a dozen libraries, each with its
 * own RMS, summed as uncorrelated sources. So the corrections are measured here
 * and written into the registry - a level per file for the wind, and a trim per
 * profile for the layers that are not wind - and a replaced recording carries its
 * new number with it, nobody has to remember the old one.
 *
 * The wind is corrected per file because a wind layer is shared between profiles
 * and its own level is a property of the recording. The rest of a bed is
 * corrected per profile, because that is the unit the mix is authored in: the
 * room tone that is too loud in the tunnel is the tunnel's problem, not the
 * room-tone file's.
 *
 * The line is the footstep: a bed at the level of a footstep is a bed that eats
 * it. The budget is measured at a walking speed, which is the speed a player
 * spends the level at, and the wind's ceiling is the walk for the same reason.
 */
const windAssetIds = new Set<string>(
  AUDIO_EVENTS.filter((event) => isWindBedEvent(event.id)).flatMap((event) => event.variants as readonly string[]),
);

const busGain = (bus: "ambience" | "sfx"): number =>
  DEFAULT_MIX_PROFILES.headphones.gains.find((candidate) => candidate.bus === bus)?.gain ?? 1;

const stepLevelDbfs = FOOTSTEP_TARGET_DBFS + gainToDb(busGain("sfx"));
/** Where a bed has to measure: the footstep less the margin. */
const bedTargetDbfs = stepLevelDbfs - BED_STEP_MARGIN_DB;
/** The zone weight and the bus are fixed gains between a layer and the master. */
const fixedGainDb = gainToDb(ZONE_WEIGHT_GAIN) + gainToDb(busGain("ambience"));
const linear = (db: number): number => Math.pow(10, db / 10);
const decibels = (power: number): number => 10 * Math.log10(Math.max(power, 1e-24));

interface ProfilePower {
  readonly id: string;
  /** Power of the wind layers, before the wind correction, offset voices included. */
  readonly wind: number;
  /** Power of everything else, at the profile's own layer gains. */
  readonly rest: number;
  readonly trimDb: number;
}

/**
 * A profile's layers as two powers: the wind and the rest.
 *
 * A layer whose event is not in the catalog plays nothing, so it is not in the
 * sum either: counting a sound that never happens would make the bed quieter
 * than it has to be.
 */
const profilePower = (
  profile: (typeof AMBIENCE_PROFILES)[keyof typeof AMBIENCE_PROFILES],
  rmsByAsset: ReadonlyMap<string, number>,
): ProfilePower => {
  let wind = 0;
  let rest = 0;
  for (const layer of profile.layers) {
    const assetId = AUDIO_EVENTS.find((event) => event.id === layer.event)?.variants[0];
    const rmsDb = assetId === undefined ? undefined : rmsByAsset.get(assetId as string);
    if (rmsDb === undefined) continue;
    const voices = offsetVoicesFor(layer.event);
    for (let voice = 0; voice < voices; voice += 1) {
      const power = linear(rmsDb + layer.gainDb + (voice === 0 ? 0 : OFFSET_BED_GAIN_DB));
      if (isWindBedEvent(layer.event)) wind += power;
      else rest += power;
    }
  }
  return { id: profile.id, wind, rest, trimDb: profile.trimDb };
};

/**
 * The wind correction, and the profile trims that go with it.
 *
 * The wind's ceiling is set by the profile the wind dominates: that is the one
 * where a loud wind is the reason the bed is over the line, so it is the one that
 * gets to spend the budget. Every other profile is then brought to the line by
 * its own trim, which touches only the layers that are not wind.
 */
const bedCorrections = (rmsByAsset: ReadonlyMap<string, number>) => {
  const profiles = Object.values(AMBIENCE_PROFILES).map((profile) => profilePower(profile, rmsByAsset));
  const loudestWind = profiles.filter((profile) => profile.wind > 0).sort((a, b) => b.wind - a.wind)[0];
  let windGainDb = 0;
  if (loudestWind !== undefined) {
    // The target in "layer space": what the layers may sum to before the zone
    // weight and the bus take their share.
    const budget = linear(bedTargetDbfs - loudestWind.trimDb - fixedGainDb);
    const wanted = budget - loudestWind.rest;
    windGainDb = Number(decibels(Math.max(wanted, 1e-9) / loudestWind.wind).toFixed(2));
  }
  const windGain = linear(windGainDb);

  const trims: Record<string, { levelDb: number; marginDb: number; trimDb: number }> = {};
  for (const profile of profiles) {
    const wind = profile.wind * windGain;
    const budget = linear(bedTargetDbfs - profile.trimDb - fixedGainDb);
    // The trim only touches the non-wind layers, so it has to make up the
    // difference between what they are and what is left of the budget.
    const wanted = budget - wind;
    const trimDb =
      profile.rest <= 0
        ? 0
        : Number(Math.max(-24, Math.min(6, decibels(Math.max(wanted, 1e-9) / profile.rest))).toFixed(2));
    const level = decibels(wind + profile.rest * linear(trimDb)) + profile.trimDb + fixedGainDb;
    trims[profile.id] = {
      levelDb: Number(level.toFixed(2)),
      marginDb: Number((stepLevelDbfs - level).toFixed(2)),
      trimDb,
    };
  }
  return { windGainDb, trims };
};

const registry = JSON.parse(readFileSync(REGISTRY, "utf8")) as { assets: Entry[] };
interface Shipped {
  readonly measured: { bytes: number; durationSec: number; channels: number; codec: string };
  readonly level: { rmsDb: number; peakDb: number };
  readonly eventId: string;
}

// Every file is measured before any of it is written: the wind correction is one
// number for a group of files, so it cannot be computed while the group is still
// being read.
const shipped = new Map<string, Shipped>();
let missing = 0;
for (const entry of registry.assets) {
  if (entry.kind !== "audio") continue;
  const path = resolve(REPO_ROOT, entry.runtimePath);
  if (!existsSync(path)) {
    missing += 1;
    continue;
  }
  shipped.set(entry.assetId, {
    measured: measure(path),
    level: levels(path),
    eventId: eventOf.get(entry.assetId)?.eventId ?? entry.audio?.eventId ?? "",
  });
}
const rmsByAsset = new Map([...shipped].map(([assetId, file]) => [assetId, file.level.rmsDb]));
const { windGainDb, trims } = bedCorrections(rmsByAsset);

let updated = 0;
for (const entry of registry.assets) {
  const file = shipped.get(entry.assetId);
  if (file === undefined) continue;
  const { eventId } = file;
  // A take can always be pulled down; it can only be lifted as far as its own
  // peak allows, so the correction is the smaller of what the level wants and
  // what the headroom permits.
  // The take's correction is measured against the level the player hears, which
  // is the file plus the event's own gain: a take is brought to the target
  // *after* the event gain, so the two corrections cannot double up.
  const eventGain = AUDIO_EVENTS.find((candidate) => candidate.id === eventId)?.gainDb ?? 0;
  const wanted = FOOTSTEP_TARGET_DBFS - eventGain - file.level.rmsDb;
  const headroom = FOOTSTEP_PEAK_CEILING_DBFS - file.level.peakDb;
  entry.audio = {
    ...file.measured,
    loop: eventOf.get(entry.assetId)?.loop ?? entry.audio?.loop ?? false,
    eventId,
    rmsDb: file.level.rmsDb,
    peakDb: file.level.peakDb,
    ...(eventId.startsWith("audio.step.")
      ? { gainDb: Number(Math.min(wanted, headroom).toFixed(2)) }
      : windAssetIds.has(entry.assetId)
        ? { gainDb: windGainDb }
        : {}),
  };
  // The flat fields were this branch's earlier shape; they go, so there is one record.
  delete entry.bytes;
  delete entry.durationSec;
  delete entry.channels;
  delete entry.codec;
  delete entry.loop;
  delete entry.eventId;
  updated += 1;
}
writeFileSync(REGISTRY, `${JSON.stringify({ ...registry, ambienceProfiles: trims }, null, 2)}\n`);
const total = registry.assets
  .filter((entry) => entry.kind === "audio" && entry.status === "ready")
  .reduce((sum, entry) => sum + (entry.audio?.bytes ?? 0), 0);
console.log(
  JSON.stringify(
    {
      updated,
      missing,
      windGainDb,
      ambienceProfiles: trims,
      shippedBytes: total,
      shippedMegabytes: Number((total / 1024 / 1024).toFixed(2)),
    },
    null,
    2,
  ),
);
