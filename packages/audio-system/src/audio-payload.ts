/**
 * What a level actually asks the audio system to load.
 *
 * A level names zones, emitters and surfaces; the runtime resolves those to
 * assets and fetches them. This adds up the bytes that a level's own audio set
 * costs, so a size budget can be a number in CI instead of a hope.
 */
import { AMBIENCE_PROFILES } from "./profiles.js";
import { walkBedFor } from "./walk-beds.js";
import { audioEventDefinition, type AmbienceProfileId, type AudioEventId, type SurfaceType } from "@echo/shared-contracts";

export interface AudioPayloadEntry {
  readonly assetId: string;
  readonly bytes: number;
  /** Where the level asked for it: a zone profile, an emitter, or a surface. */
  readonly reason: string;
}

export interface LevelAudioPayload {
  readonly entries: readonly AudioPayloadEntry[];
  readonly totalBytes: number;
  readonly assetCount: number;
}

export interface AudioPayloadSource {
  readonly zones: readonly { readonly id: string; readonly profile: string }[];
  readonly emitters: readonly { readonly id?: string; readonly event: string }[];
  readonly surfaces: readonly string[];
}

export interface AudioByteSource {
  readonly assetId: string;
  /** The measured file, as the registry schema requires it for an audio asset. */
  readonly audio?: { readonly bytes?: number };
  /** The flat field this branch used before that schema landed. */
  readonly bytes?: number;
}

const variantOf = (eventId: string): string | undefined => audioEventDefinition(eventId)?.variants[0];

/** Sums the bytes a level's audio set costs, from the registry's own sizes. */
export const levelAudioPayload = (
  source: AudioPayloadSource,
  registry: { readonly assets: readonly AudioByteSource[] },
): LevelAudioPayload => {
  // The measured file lives in the `audio` block, which the registry schema
  // requires for a `kind: "audio"` asset. Flat `bytes` on the asset was this
  // branch's shape before the schema landed; both are read so an older registry
  // still budgets rather than reporting every asset as zero.
  const bytesOf = new Map(
    registry.assets.map((asset) => [asset.assetId, asset.audio?.bytes ?? asset.bytes ?? 0]),
  );
  const wanted = new Map<string, string>();

  for (const zone of source.zones) {
    const profile = AMBIENCE_PROFILES[zone.profile as AmbienceProfileId];
    for (const layer of profile?.layers ?? []) {
      const assetId = variantOf(layer.event as string);
      if (assetId !== undefined) wanted.set(assetId, `zone ${zone.id}`);
    }
  }
  for (const emitter of source.emitters) {
    const assetId = variantOf(emitter.event);
    if (assetId !== undefined) wanted.set(assetId, `emitter ${emitter.id ?? emitter.event}`);
  }
  for (const surface of source.surfaces) {
    const event = `audio.step.${surface}`;
    const assetId = variantOf(event);
    if (assetId !== undefined) wanted.set(assetId, `surface ${surface}`);
    const bed = walkBedFor(surface as SurfaceType);
    const bedAsset = bed === undefined ? undefined : variantOf(bed as AudioEventId);
    if (bedAsset !== undefined) wanted.set(bedAsset, `walk bed ${surface}`);
  }

  const entries = [...wanted.entries()].map(([assetId, reason]) => ({ assetId, bytes: bytesOf.get(assetId) ?? 0, reason }));
  return {
    entries,
    assetCount: entries.length,
    totalBytes: entries.reduce((sum, entry) => sum + entry.bytes, 0),
  };
};
