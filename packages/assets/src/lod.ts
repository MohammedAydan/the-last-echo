/**
 * LOD choice and the budgets behind it.
 *
 * The rules are the ones the pipeline already applies, moved here so a test can
 * state them: below the floor a prop ships no tiers, L1 is min(50%, 1200) and L2
 * is 40% of L1, and a tier that is not meaningfully lighter than the one above it
 * does not ship at all.
 */
import type { LodLevel } from "@echo/shared-contracts";

/** What LOD choice needs from an entry; the registry carries more than this. */
export interface LodEntry {
  readonly lods?: readonly LodLevel[];
  /** Distance past which the prop is not drawn at all. */
  readonly cullDistance?: number;
  readonly triangles?: number;
}

const tiers = (entry: LodEntry): readonly LodLevel[] => [...(entry.lods ?? [])].sort((a, b) => a.level - b.level);

/** Below this, a lighter copy costs a draw call to save nothing worth having. */
export const LOD_FLOOR_TRIANGLES = 1500;

/** A tier has to be at least this much lighter than the one above it. */
export const LOD_MAX_RATIO_OF_PREVIOUS = 0.8;

export interface LodBudget {
  readonly level: number;
  readonly triangles: number;
}

export const lodBudgets = (triangles: number): readonly LodBudget[] => {
  if (triangles < LOD_FLOOR_TRIANGLES) return [];
  const l1 = Math.min(1200, Math.round(triangles / 2));
  return [
    { level: 1, triangles: l1 },
    { level: 2, triangles: Math.round(l1 * 0.4) },
  ];
};

/**
 * Which tier to draw. Distance is the only input: a tier exists to stop paying
 * for triangles the frame cannot show, and the cull distance is where the prop
 * stops being drawn at all.
 */
export const pickLod = (entry: LodEntry, distanceMeters: number): LodLevel | "culled" | "l0" => {
  const cull = entry.cullDistance;
  if (cull !== undefined && distanceMeters > cull) return "culled";
  const available = tiers(entry);
  if (available.length === 0) return "l0";
  // Half the cull distance is where a tier stops reading at full detail; with no
  // cull distance the prop is large, and the switch follows the tier spacing.
  const cullAt = cull ?? 120;
  const share = distanceMeters / cullAt;
  const index = Math.min(available.length - 1, Math.floor((share * (available.length + 1)) / 2));
  return available[index] ?? "l0";
};
