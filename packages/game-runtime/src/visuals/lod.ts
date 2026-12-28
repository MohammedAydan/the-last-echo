/**
 * Per-object level of detail.
 *
 * The switch is screen-space size, not distance: a trowel at 3 m and a boulder
 * at 50 m should both be at full detail, and a raw distance switch cannot say
 * that. The value is the object's bounding-sphere diameter projected to pixels,
 * so the same thresholds hold at any field of view or aspect ratio.
 *
 * Two guards against flapping, both required: a hysteresis band on each
 * threshold, and a dwell time so a player walking along a boundary cannot make
 * the same object swap every frame.
 */
import type { Entity } from "playcanvas";

/** Projected diameter in pixels at which each tier gives way to the next. */
export const LOD_THRESHOLDS = { l0ToL1: 220, l1ToL2: 90, l2ToL3: 30 } as const;

/** 12 percent band: switch down at 88 percent of the threshold that switched up. */
const HYSTERESIS = 0.88;

/** A tier cannot change again within this window. */
const DWELL_MS = 250;

/** Tiers in order of decreasing detail. 3 is a billboard and is not built yet. */
export type LodTier = 0 | 1 | 2 | 3;

/**
 * The tier a projected size asks for, given the tier the object is already at.
 * Pure, so the hysteresis and dwell rules are testable without a renderer.
 */
export const pickTier = (projectedPixels: number, current: LodTier): LodTier => {
  const up = (threshold: number): boolean => projectedPixels >= threshold;
  const down = (threshold: number): boolean => projectedPixels < threshold * HYSTERESIS;
  if (current === 0 && down(LOD_THRESHOLDS.l0ToL1)) return 1;
  if (current === 1 && up(LOD_THRESHOLDS.l0ToL1)) return 0;
  if (current === 1 && down(LOD_THRESHOLDS.l1ToL2)) return 2;
  if (current === 2 && up(LOD_THRESHOLDS.l1ToL2)) return 1;
  if (current === 2 && down(LOD_THRESHOLDS.l2ToL3)) return 3;
  if (current === 3 && up(LOD_THRESHOLDS.l2ToL3)) return 2;
  return current;
};

/** Projected diameter in pixels of a sphere of `radius` at `distance` from a camera. */
export const projectedDiameter = (
  radius: number,
  distance: number,
  viewportHeight: number,
  fovDegrees: number,
): number => {
  if (distance <= 0) return Number.POSITIVE_INFINITY;
  const halfFov = (fovDegrees * Math.PI) / 360;
  return ((radius * 2) / distance) * (viewportHeight / (2 * Math.tan(halfFov)));
};

export interface LodVariant {
  readonly level: LodTier;
  readonly entity: Entity;
}

export interface LodObject {
  readonly id: string;
  /** The full-detail entity, which is also the one the level placed. */
  readonly l0: Entity;
  /** Bounding-sphere radius in metres, from the asset's measured size. */
  readonly radius: number;
  readonly variants: readonly LodVariant[];
}

export interface LodController {
  /** Which tier each object is at, for the cost probe's histogram. */
  readonly tiers: Readonly<Record<string, number>>;
  /** Update every registered object for the current camera. Call once per frame. */
  update(): void;
  dispose(): void;
}

const scope = globalThis as unknown as { __ECHO_TIER_OF__?: Record<string, number> };

/**
 * Registers the objects that have variants and switches them by projected size.
 * Nothing is loaded here: the caller supplies the entities, so a variant that
 * failed to load simply is not registered and its object stays at L0.
 */
export const createLodController = (options: {
  readonly camera: Entity;
  readonly viewportHeight: () => number;
  readonly fov: number;
  readonly objects: readonly LodObject[];
}): LodController => {
  const tiers: Record<string, number> = {};
  const changedAt = new Map<string, number>();
  scope.__ECHO_TIER_OF__ = tiers;

  for (const object of options.objects) {
    tiers[object.id] = 0;
    object.l0.enabled = true;
    for (const variant of object.variants) variant.entity.enabled = false;
  }

  const setTier = (object: LodObject, tier: LodTier): void => {
    for (const variant of object.variants) variant.entity.enabled = variant.level === tier;
    object.l0.enabled = tier === 0;
    tiers[object.id] = tier;
  };

  return {
    tiers,
    update: () => {
      const now = performance.now();
      const cameraPosition = options.camera.getPosition();
      for (const object of options.objects) {
        const position = object.l0.getPosition();
        const distance = Math.sqrt(
          (position.x - cameraPosition.x) ** 2 +
            (position.y - cameraPosition.y) ** 2 +
            (position.z - cameraPosition.z) ** 2,
        );
        const projected = projectedDiameter(object.radius, distance, options.viewportHeight(), options.fov);
        const current = (tiers[object.id] ?? 0) as LodTier;
        const next = pickTier(projected, current);
        if (next === current) continue;
        if (now - (changedAt.get(object.id) ?? 0) < DWELL_MS) continue;
        // A tier with no variant built for it falls back to the nearest lighter
        // one that exists, so a mesh without an L2 still gets its L1.
        const available = next === 0 || object.variants.some((variant) => variant.level === next)
          ? next
          : ((object.variants.filter((variant) => variant.level < next).sort((a, b) => b.level - a.level)[0]?.level ?? 0) as LodTier);
        if (available === current) continue;
        setTier(object, available);
        changedAt.set(object.id, now);
      }
    },
    dispose: () => {
      delete scope.__ECHO_TIER_OF__;
    },
  };
};
