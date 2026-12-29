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
import { readFileSync, writeFileSync, existsSync } from "node:fs";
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
  entry.audio = {
    ...measured,
    loop: binding?.loop ?? entry.audio?.loop ?? false,
    eventId: binding?.eventId ?? entry.audio?.eventId ?? "",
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
