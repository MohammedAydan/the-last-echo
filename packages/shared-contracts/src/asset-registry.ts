/**
 * Asset registry contract.
 *
 * AGENTS.md: "Every runtime asset must have a manifest entry and a successful
 * validation report." The registry is that manifest. A level manifest may only
 * reference assets that exist here, and a build may only ship assets whose
 * status is "ready".
 */
import type { AssetId, AssetNamespace } from "./ids.js";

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
  // Audio assets carry the facts the mixer and the budget need, so the file is
  // the record and no consumer has to re-measure it.
  readonly bytes?: number;
  readonly durationSec?: number;
  readonly channels?: number;
  readonly codec?: string;
  readonly loop?: boolean;
  readonly eventId?: string;
  /** Simplified collision mesh, inside assets/runtime/. */
  readonly colliderPath?: string;
  /**
   * Whether this asset casts a shadow. Absent means "decide by size", which is
   * the rule the shadow budget applies; set it to false for a big flat thing
   * that would only cost a draw call, or true for a small thing that must read.
   */
  readonly shadowCaster?: boolean;
}

export interface AssetRegistry {
  readonly schemaVersion: typeof ASSET_REGISTRY_SCHEMA_VERSION;
  readonly assets: readonly AssetRegistryEntry[];
}
