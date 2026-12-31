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
 * The level every footstep take is brought to, in dBFS.
 *
 * A footstep is a short transient and the takes come from six libraries: before
 * any correction the spread was 13.3 dB between surfaces and 9 dB inside one.
 * -31.5 is the quietest level all of them can reach without a take's peak
 * passing -0.5 dBFS, because the takes are peak-normalised and most have almost
 * no headroom left to be lifted into.
 */
const FOOTSTEP_TARGET_DBFS = -31.5;
const PEAK_CEILING_DBFS = -0.5;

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

const registry = JSON.parse(readFileSync(REGISTRY, "utf8")) as { assets: Entry[] };
let updated = 0;
let missing = 0;
for (const entry of registry.assets) {
  if (entry.kind !== "audio") continue;
  const path = resolve(REPO_ROOT, entry.runtimePath);
  if (!existsSync(path)) {
    missing += 1;
    continue;
  }
  const measured = measure(path);
  const binding = eventOf.get(entry.assetId);
  const level = levels(path);
  const eventId = binding?.eventId ?? entry.audio?.eventId ?? "";
  // A take can always be pulled down; it can only be lifted as far as its own
  // peak allows, so the correction is the smaller of what the level wants and
  // what the headroom permits.
  // The take's correction is measured against the level the player hears, which
  // is the file plus the event's own gain: a take is brought to the target
  // *after* the event gain, so the two corrections cannot double up.
  const eventGain = AUDIO_EVENTS.find((candidate) => candidate.id === eventId)?.gainDb ?? 0;
  const wanted = FOOTSTEP_TARGET_DBFS - eventGain - level.rmsDb;
  const headroom = PEAK_CEILING_DBFS - level.peakDb;
  entry.audio = {
    ...measured,
    loop: binding?.loop ?? entry.audio?.loop ?? false,
    eventId,
    rmsDb: level.rmsDb,
    peakDb: level.peakDb,
    ...(eventId.startsWith("audio.step.") ? { gainDb: Number(Math.min(wanted, headroom).toFixed(2)) } : {}),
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
console.log(JSON.stringify({ updated, missing, shippedBytes: total, shippedMegabytes: Number((total / 1024 / 1024).toFixed(2)) }, null, 2));
