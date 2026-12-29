/**
 * What the audio library costs a player, and what each level asks for.
 *
 * The library is counted as the union of what the shipped levels can actually
 * play: their zones, emitters, surfaces and walk beds, plus the cues the music
 * director can trigger. A file nothing can reach is kept in the repository but
 * does not count against the player.
 *
 * Run: pnpm audio:budget
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { levelAudioPayload, MUSIC_CUES, WALK_BEDS } from "@echo/audio-system";
import { audioEventDefinition } from "@echo/shared-contracts";

interface RegistryEntry {
  readonly assetId: string;
  readonly kind: string;
  readonly status: string;
  /** The measured file, as the registry schema requires it for an audio asset. */
  readonly audio?: { readonly bytes?: number };
  /** The flat field this branch used before that schema landed. */
  readonly bytes?: number;
}

const registry = JSON.parse(readFileSync("assets/manifests/asset-registry.json", "utf8")) as { assets: RegistryEntry[] };
const bytesOf = new Map(
  registry.assets.map((asset) => [asset.assetId, asset.audio?.bytes ?? asset.bytes ?? 0]),
);

const levelFiles: string[] = [];
const walk = (dir: string): void => {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) walk(path);
    else if (entry.endsWith(".level.json")) levelFiles.push(path);
  }
};
walk("levels");

const used = new Map<string, string>();
const perLevel: { level: string; bytes: number; assets: number }[] = [];
for (const file of levelFiles) {
  const data = JSON.parse(readFileSync(file, "utf8")) as {
    audioZones?: { id: string; profile: string }[];
    audioEmitters?: { id?: string; event: string }[];
    colliders?: { surface: string }[];
  };
  const payload = levelAudioPayload(
    {
      zones: data.audioZones ?? [],
      emitters: data.audioEmitters ?? [],
      surfaces: [...new Set((data.colliders ?? []).map((collider) => collider.surface))],
    },
    { assets: registry.assets.map((asset) => ({ assetId: asset.assetId, bytes: bytesOf.get(asset.assetId) ?? 0 })) },
  );
  perLevel.push({ level: file, bytes: payload.totalBytes, assets: payload.assetCount });
  for (const entry of payload.entries) used.set(entry.assetId, file);
}
for (const cue of Object.values(MUSIC_CUES)) {
  const asset = audioEventDefinition(cue)?.variants[0];
  if (asset !== undefined) used.set(asset, "music director");
}
for (const bed of Object.values(WALK_BEDS)) {
  const asset = bed === undefined ? undefined : audioEventDefinition(bed)?.variants[0];
  if (asset !== undefined) used.set(asset, "walk bed");
}

const libraryBytes = [...used.keys()].reduce((sum, assetId) => sum + (bytesOf.get(assetId) ?? 0), 0);
const shippedBytes = registry.assets
  .filter((asset) => asset.kind === "audio" && asset.status === "ready")
  .reduce((sum, asset) => sum + (asset.audio?.bytes ?? asset.bytes ?? 0), 0);

console.log(
  JSON.stringify(
    {
      library: { bytes: libraryBytes, megabytes: Number((libraryBytes / 1024 / 1024).toFixed(2)), assets: used.size },
      shipped: { bytes: shippedBytes, megabytes: Number((shippedBytes / 1024 / 1024).toFixed(2)) },
      perLevel: perLevel.map((entry) => ({
        level: entry.level,
        megabytes: Number((entry.bytes / 1024 / 1024).toFixed(2)),
        assets: entry.assets,
      })),
    },
    null,
    2,
  ),
);
