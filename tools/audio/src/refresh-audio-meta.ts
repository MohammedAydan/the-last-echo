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
  DEFAULT_MIX_PROFILES,
  FOOTSTEP_PEAK_CEILING_DBFS,
  FOOTSTEP_TARGET_DBFS,
  ZONE_WEIGHT_GAIN,
  bedCeilingDbfs,
  bedLevelDb,
  gainToDb,
  isWindBedEvent,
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
 * The wind bed has to sit under the footsteps, and how far it has to come down is
 * a property of the files: five recordings from different libraries, each with
 * its own RMS, summed as uncorrelated sources. So the correction is measured here
 * and written per asset, exactly like a footstep take's: replace a recording and
 * the number follows it, nobody has to remember the old one.
 *
 * The worst case is the loudest wind any profile can play, measured where the
 * player hears it - after the zone weight and the ambience bus, on the preset
 * whose ambience sits highest against the effects bus.
 */
const windAssetIds = new Set<string>(
  AUDIO_EVENTS.filter((event) => isWindBedEvent(event.id)).flatMap((event) => event.variants as readonly string[]),
);

const busGain = (bus: "ambience" | "sfx"): number =>
  DEFAULT_MIX_PROFILES.headphones.gains.find((candidate) => candidate.bus === bus)?.gain ?? 1;

const stepLevelDbfs = FOOTSTEP_TARGET_DBFS + gainToDb(busGain("sfx"));

/** The measured level of a profile's bed, over the layers that actually play. */
const profileLevelDb = (
  profile: (typeof AMBIENCE_PROFILES)[keyof typeof AMBIENCE_PROFILES],
  rmsByAsset: ReadonlyMap<string, number>,
  windOnly: boolean,
  windGainDb = 0,
): number => {
  const layers = [];
  for (const layer of profile.layers) {
    if (windOnly && !isWindBedEvent(layer.event)) continue;
    const assetId = AUDIO_EVENTS.find((event) => event.id === layer.event)?.variants[0];
    const rmsDb = assetId === undefined ? undefined : rmsByAsset.get(assetId as string);
    // A layer whose event is not in the catalog plays nothing, so it is not in
    // the sum either: counting a sound that never happens would make the bed
    // quieter than it has to be.
    if (rmsDb === undefined) continue;
    layers.push({
      eventId: layer.event,
      rmsDb,
      layerGainDb: layer.gainDb,
      ...(isWindBedEvent(layer.event) ? { assetGainDb: windGainDb } : {}),
    });
  }
  if (layers.length === 0) return Number.NEGATIVE_INFINITY;
  return bedLevelDb(layers, {
    trimDb: profile.trimDb,
    weightGain: ZONE_WEIGHT_GAIN,
    busGain: busGain("ambience"),
  });
};

const windOffsetDb = (rmsByAsset: ReadonlyMap<string, number>): number => {
  let loudest = Number.NEGATIVE_INFINITY;
  for (const profile of Object.values(AMBIENCE_PROFILES)) {
    const level = profileLevelDb(profile, rmsByAsset, true);
    if (level > loudest) loudest = level;
  }
  if (!Number.isFinite(loudest)) return 0;
  return Number((bedCeilingDbfs(stepLevelDbfs) - loudest).toFixed(2));
};

/**
 * What every profile's whole bed measures against a footstep, in dB of margin.
 *
 * Only the wind is corrected by this tool, so this is the number that says where
 * the rest of the ambience stands. It is printed rather than enforced: a profile
 * whose room tone sits over the footsteps needs its own trim, which is a mix
 * decision, not something a correction for the wind should quietly absorb.
 */
const bedMargins = (rmsByAsset: ReadonlyMap<string, number>, windGainDb: number): Record<string, number> => {
  const margins: Record<string, number> = {};
  for (const profile of Object.values(AMBIENCE_PROFILES)) {
    const level = profileLevelDb(profile, rmsByAsset, false, windGainDb);
    if (!Number.isFinite(level)) continue;
    margins[profile.id] = Number((stepLevelDbfs - level).toFixed(2));
  }
  return margins;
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
const windGainDb = windOffsetDb(rmsByAsset);
const margins = bedMargins(rmsByAsset, windGainDb);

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
writeFileSync(REGISTRY, `${JSON.stringify(registry, null, 2)}\n`);
const total = registry.assets
  .filter((entry) => entry.kind === "audio" && entry.status === "ready")
  .reduce((sum, entry) => sum + (entry.audio?.bytes ?? 0), 0);
console.log(
  JSON.stringify(
    {
      updated,
      missing,
      windGainDb,
      bedMargins: margins,
      shippedBytes: total,
      shippedMegabytes: Number((total / 1024 / 1024).toFixed(2)),
    },
    null,
    2,
  ),
);
