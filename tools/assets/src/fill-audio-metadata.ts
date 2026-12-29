/**
 * Fills the audio half of the registry from the shipped files and the contract.
 *
 * Three of the six fields are measured from the file itself (bytes, durationSec,
 * channels, codec) and two are read from AUDIO_EVENTS (loop, eventId), so the
 * file-to-event binding stops living only in packages/shared-contracts/src/audio.ts
 * and drifting silently. Anything that cannot be measured is reported, never
 * guessed: a row with no matching event gets eventId null and a line on stderr.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { AUDIO_EVENTS } from "@echo/shared-contracts";

interface AudioStream {
  readonly codec_name?: string;
  readonly channels?: number;
  readonly duration?: string;
}

const ROOT = resolve(import.meta.dirname, "../../..");
const REGISTRY = resolve(ROOT, "assets/manifests/asset-registry.json");

const probe = (path: string): AudioStream => {
  const out = execFileSync("ffprobe", [
    "-v", "error",
    "-select_streams", "a:0",
    "-show_entries", "stream=codec_name,channels:format=duration",
    "-of", "json",
    path,
  ], { encoding: "utf8" });
  // WebM keeps its duration on the container, not on the stream, so reading a
  // stream duration gives 0 for every file in the library.
  const parsed = JSON.parse(out) as { streams?: AudioStream[]; format?: { duration?: string } };
  // `duration` is left off rather than set to undefined when the container does
  // not report one: with exactOptionalPropertyTypes an explicit undefined is not
  // the same as an absent property, and "no duration" is an absent fact.
  const stream = parsed.streams?.[0] ?? {};
  const duration = parsed.format?.duration;
  return duration === undefined ? { ...stream } : { ...stream, duration };
};

const main = (): void => {
  const registry = JSON.parse(readFileSync(REGISTRY, "utf8")) as { assets: Array<Record<string, unknown>> };

  // Asset id -> the event that plays it. An asset in two events is reported,
  // because the registry can only carry one.
  const byAsset = new Map<string, { eventId: string; loop: boolean }>();
  const doubled: string[] = [];
  for (const event of AUDIO_EVENTS) {
    for (const variant of event.variants) {
      const id = variant as string;
      if (byAsset.has(id)) doubled.push(`${id} (${byAsset.get(id)!.eventId} and ${event.id})`);
      else byAsset.set(id, { eventId: event.id as string, loop: event.loop });
    }
  }

  const audioIds = new Set<string>();
  let filled = 0;
  const unbound: string[] = [];
  for (const row of registry.assets) {
    if (row.kind !== "audio") continue;
    const assetId = row.assetId as string;
    audioIds.add(assetId);
    const runtimePath = row.runtimePath as string;
    const file = resolve(ROOT, runtimePath);
    const bytes = statSync(file).size;
    const stream = probe(file);
    const binding = byAsset.get(assetId);
    if (binding === undefined) unbound.push(assetId);
    const codec = stream.codec_name ?? "";
    if (codec !== "opus") throw new Error(`${runtimePath}: codec is "${codec}", and the shipped format is WebM/Opus only`);
    const channels = stream.channels ?? 0;
    if (channels !== 1 && channels !== 2) throw new Error(`${runtimePath}: ${channels} channels`);
    row.audio = {
      bytes,
      durationSec: Number(Number(stream.duration ?? 0).toFixed(3)),
      channels,
      codec: "opus",
      loop: binding?.loop ?? false,
      eventId: binding?.eventId ?? null,
    };
    filled += 1;
  }

  const orphanEvents = [...byAsset.keys()].filter((id) => !audioIds.has(id));
  writeFileSync(REGISTRY, `${JSON.stringify(registry, null, 2)}\n`);
  console.error(`filled ${filled} audio rows`);
  if (unbound.length > 0) console.error(`no event plays: ${unbound.join(", ")}`);
  if (doubled.length > 0) console.error(`played by two events: ${doubled.join(", ")}`);
  if (orphanEvents.length > 0) console.error(`events reference missing assets: ${orphanEvents.join(", ")}`);
};

main();
