/**
 * Asset registry contract.
 *
 * AGENTS.md: "Every runtime asset must have a manifest entry and a successful
 * validation report." The registry is that manifest. A level manifest may only
 * reference assets that exist here, and a build may only ship assets whose
 * status is "ready".
 */
import type { AssetId, AssetNamespace, AudioEventId } from "./ids.js";

export const ASSET_REGISTRY_SCHEMA_VERSION = 1 as const;

export type AssetKind = AssetNamespace;
export type AssetStatus = "ready" | "pending";

/** Sentinel for assets authored inside this repository (no third-party licence row needed). */
export const PROJECT_ORIGINAL_LICENSE = "project-original" as const;

export interface LodLevel {
  readonly level: number;
  readonly runtimePath: string;
  /** Triangles in this tier, so the switch can reason about cost without loading it. */
  readonly triangles?: number;
  /**
   * Distance at which this tier's surface error is under one pixel with the
   * game's camera (68 degrees vertical, 900 px), measured from the two GLBs by
   * tools/assets/src/measure-lod-deviation.ts. Absent means no measurement
   * exists, and the switch falls back to even bands rather than inventing one.
   */
  readonly switchDistanceM?: number;
}

/**
 * The measured half of an audio asset, so the registry can answer what the
 * runtime will actually download. `bytes` is here because the 8 MB ceiling
 * cannot be asserted without a number, and `eventId` because the binding
 * between a file and the event that plays it otherwise lives only in
 * packages/shared-contracts/src/audio.ts and drifts silently.
 */
export interface AssetAudio {
  readonly bytes: number;
  readonly durationSec: number;
  readonly channels: 1 | 2;
  /** The shipped format is WebM/Opus only. */
  readonly codec: "opus";
  readonly loop: boolean;
  /** The event that plays this file, or null when nothing does yet. */
  readonly eventId: AudioEventId | null;
  /**
   * Level of the file itself, measured by decoding it.
   *
   * `rmsDb` is what the take averages and `peakDb` what it peaks at, both in
   * dBFS. They are measurements of the shipped file, written by
   * `pnpm audio:refresh`, so a replaced take carries a new number rather than
   * the old one.
   */
  readonly rmsDb?: number;
  readonly peakDb?: number;
  /**
   * The level correction for a footstep take, in dB.
   *
   * Derived from `rmsDb` against the footstep target and capped by `peakDb`, so
   * it is a measurement turned into a gain rather than a number somebody chose.
   * Present only on takes an `audio.step.*` event plays.
   */
  readonly gainDb?: number;
}

export interface AssetRegistryEntry {
  readonly assetId: AssetId;
  readonly kind: AssetKind;
  readonly status: AssetStatus;
  /** Path relative to the repository root, always inside assets/runtime/. */
  readonly runtimePath: string;
  /** Optional original download or .blend file, inside assets/source/. */
  readonly sourcePath?: string;
  /** asset_id of the matching row in assets/licenses/ASSET_LICENSES.csv, or "project-original". */
  readonly licenseRecordId: string;
  readonly triangles?: number;
  readonly lods?: readonly LodLevel[];
  /** Simplified collision mesh, inside assets/runtime/. */
  readonly colliderPath?: string;
  /**
   * Whether this asset casts a shadow. Absent means "decide by size", which is
   * the rule the shadow budget applies; set it to false for a big flat thing
   * that would only cost a draw call, or true for a small thing that must read.
   */
  readonly shadowCaster?: boolean;
  /** Per-channel albedo multiplier applied at load; absent leaves the texture alone. */
  readonly albedoGrade?: readonly [number, number, number];
  /** Required for kind "audio": measured from the shipped file. */
  readonly audio?: AssetAudio;
  /**
   * The asset's own size in metres, in its own frame, measured from the shipped
   * GLB's POSITION accessors by `build:prop-bounds`.
   *
   * It is here rather than in a side file because the runtime already fetches
   * this manifest, and because a prop's size is a property of the prop. Without
   * it a prop has no collider and the player walks through it.
   */
  readonly bounds?: readonly [number, number, number];
  /**
   * Where the middle of `bounds` sits in the asset's frame.
   *
   * Not optional decoration: the pipeline rebakes an origin to the footprint
   * with the base at y = 0, so a rock's box centre is 0.6 m above its origin and
   * a box centred on the origin would float above the rock and bury its base.
   */
  readonly boundsCentre?: readonly [number, number, number];
  /**
   * The file the bounds were measured from, and its hash.
   *
   * `build:prop-bounds --check` recomputes and fails when the file no longer
   * hashes to this, so a model that changed size cannot keep its old collider.
   */
  readonly boundsFrom?: { readonly path: string; readonly sha256: string };
  /**
   * Boxes that follow the shape, in the asset's frame, when one box does not.
   *
   * A ladder's bounding box is 0.96 x 1.33 x 0.50 m and the ladder fills 4 percent
   * of it: the player is stopped by the space beside the ladder, which reads as an
   * invisible wall. `build:prop-bounds` slices the model along its long axis and
   * records a box per slice, so the collider follows the thing it is for.
   */
  readonly boundsParts?: readonly {
    readonly size: readonly [number, number, number];
    readonly centre: readonly [number, number, number];
  }[];
}

/**
 * What a profile's bed measured, and the correction it needed.
 *
 * The level is a measurement of the shipped files, summed as uncorrelated
 * sources through the zone weight and the ambience bus; the margin is that
 * against a footstep. The trim is the correction the mix needed, and it is
 * applied to the profile's layers that are not wind - the wind carries its own
 * measured correction per file.
 */
export interface AmbienceProfileLevel {
  readonly levelDb: number;
  readonly marginDb: number;
  readonly trimDb: number;
}

export interface AssetRegistry {
  readonly schemaVersion: typeof ASSET_REGISTRY_SCHEMA_VERSION;
  readonly assets: readonly AssetRegistryEntry[];
  readonly ambienceProfiles?: Readonly<Record<string, AmbienceProfileLevel>>;
}
