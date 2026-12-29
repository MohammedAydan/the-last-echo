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

/** A tier as the registry declares it. L0 is the asset itself, not a tier. */
export interface LodTier {
  readonly level: number;
  readonly triangles?: number;
}

export interface LodSelection {
  /** 0 is the asset's own mesh; 1 and up are the shipped tiers. */
  readonly level: number;
  readonly culled: boolean;
}

export interface LodSelectionOptions {
  /** Distance past which the prop is not drawn at all. */
  readonly cullDistance?: number;
  /** Metres either side of a threshold where the current tier is kept. */
  readonly hysteresisMetres?: number;
  /** The tier being drawn now, so the switch can refuse to flap. */
  readonly currentLevel?: number;
  /**
   * Measured one-pixel distance for each tier, in ladder order after L0. When
   * given, the bands come from the asset's own surface error instead of an even
   * split, because a wicker basket and a sandbag do not lose the same amount of
   * shape when they are simplified (measured: 9.4 cm against 7.6 mm, a switch at
   * 62.9 m against 5.1 m). Even bands are the fallback, not the rule.
   */
  readonly switchDistancesM?: readonly number[];
}

/** A tier as it survives a rebuild, with the measurement it may carry. */
export interface LodMeasurement {
  readonly level: number;
  readonly switchDistanceM?: number;
}

/**
 * Which measured switch distances survive a rebuild.
 *
 * **A measurement survives a rebuild unless the thing it measured changed.** The
 * distance is a property of one specific mesh, measured from the two GLBs: a tier
 * whose geometry came back different has to be measured again, and a tier that
 * came back byte-identical keeps the distance it already has. A build that drops
 * a measurement it did not take re-bands the asset without changing a single
 * triangle, and nothing in the registry would say so.
 */
export const carrySwitchDistances = (
  previous: readonly LodMeasurement[],
  changedLevels: readonly number[],
): readonly LodMeasurement[] =>
  previous
    .filter((tier): tier is LodMeasurement & { readonly switchDistanceM: number } =>
      tier.switchDistanceM !== undefined && !changedLevels.includes(tier.level))
    .map((tier) => ({ level: tier.level, switchDistanceM: tier.switchDistanceM }));

/**
 * The ladder the switch draws from: the tiers in level order, and their measured
 * one-pixel distances in the same order.
 *
 * The distances only mean anything as a ladder — `chooseLodTier` counts how many
 * thresholds a distance has passed, so a threshold that arrives without the tier
 * it belongs to would shift every band below it. One tier with no measurement
 * therefore takes the whole asset back to even bands, which is the honest
 * fallback: a guessed threshold is worse than no threshold.
 */
export const lodLadder = (
  tiers: readonly (LodTier & { readonly switchDistanceM?: number })[],
): { readonly tiers: readonly LodTier[]; readonly switchDistancesM?: readonly number[] } => {
  const ladder = [...tiers].sort((a, b) => a.level - b.level);
  const measured = ladder.map((tier) => tier.switchDistanceM);
  const complete = ladder.length > 0 && measured.every((distance) => typeof distance === "number");
  return {
    tiers: ladder.map((tier) => ({ level: tier.level, ...(tier.triangles === undefined ? {} : { triangles: tier.triangles }) })),
    ...(complete ? { switchDistancesM: measured as number[] } : {}),
  };
};

/** Metres of hysteresis that keep a boundary from flapping as the camera walks. */
export const DEFAULT_LOD_HYSTERESIS_METRES = 4;

/**
 * Which tier to draw at a distance.
 *
 * The ladder is L0 plus the tiers the asset actually ships, split evenly across
 * the distance at which the prop stops being drawn at all. Even bands are the
 * only defensible split without per-asset tuning, and per-asset tuning is how a
 * switch becomes a pile of special cases.
 *
 * Hysteresis is applied against the tier being drawn now: a switch outward has
 * to clear the threshold by `hysteresisMetres`, and a switch inward has to fall
 * back by the same. Without it a camera standing on a boundary swaps meshes
 * every frame, which reads as the prop flickering.
 */
export const chooseLodTier = (
  tiers: readonly LodTier[],
  distanceMeters: number,
  options: LodSelectionOptions = {},
): LodSelection => {
  const cull = options.cullDistance;
  const hysteresis = options.hysteresisMetres ?? DEFAULT_LOD_HYSTERESIS_METRES;
  const ladder = [0, ...tiers.map((tier) => tier.level).sort((a, b) => a - b)];
  const top = ladder.length - 1;
  const at = (index: number): LodSelection => ({
    level: ladder[Math.min(top, Math.max(0, index))] ?? 0,
    culled: false,
  });

  const current = options.currentLevel;
  if (cull !== undefined && cull > 0 && distanceMeters > cull + (current === undefined ? 0 : hysteresis)) {
    return { level: ladder[top] ?? 0, culled: true };
  }

  const measured = options.switchDistancesM;
  if (measured !== undefined && measured.length === top) {
    // Index is how many measured thresholds this distance has passed.
    let index = 0;
    for (const threshold of measured) if (distanceMeters > threshold) index += 1;
    if (current === undefined || hysteresis <= 0) return at(index);
    const currentIndex = Math.max(0, ladder.indexOf(current));
    // Leaving the current tier needs the distance to clear the boundary it would
    // cross by the hysteresis, in whichever direction it is moving.
    if (index > currentIndex && distanceMeters < (measured[currentIndex] ?? Infinity) + hysteresis) return at(currentIndex);
    if (index < currentIndex && distanceMeters > (measured[index] ?? 0) - hysteresis) return at(currentIndex);
    return at(index);
  }

  const band = cull !== undefined && cull > 0 ? cull / ladder.length : undefined;
  // Without a cull distance the prop is large and always visible, so the bands
  // are fixed: L0 under 12 m, L1 under 30 m, the lightest tier beyond that.
  const index = band === undefined
    ? distanceMeters < 12 ? 0 : distanceMeters < 30 ? 1 : top
    : Math.floor(distanceMeters / band);

  if (current === undefined || hysteresis <= 0 || band === undefined) return at(index);
  const currentIndex = Math.max(0, ladder.indexOf(current));
  if (index > currentIndex && distanceMeters < currentIndex * band + band + hysteresis) return at(currentIndex);
  if (index < currentIndex && distanceMeters > currentIndex * band - hysteresis) return at(currentIndex);
  return at(index);
};
