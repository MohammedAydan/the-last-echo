/**
 * Occlusion: does a wall stand between the listener and the sound?
 *
 * The level's colliders are axis-aligned boxes, so a segment/box test is exact
 * and cheap, and it works in a unit test with no audio context at all.
 */
import type { Vec3 } from "@echo/shared-contracts";

export interface Occluder {
  readonly min: Vec3;
  readonly max: Vec3;
}

export const SEGMENT_EPSILON = 1e-6;

/** Slab test. Returns true when the segment crosses the box. */
export const segmentIntersectsBox = (from: Vec3, to: Vec3, box: Occluder): boolean => {
  let tMin = 0;
  let tMax = 1;
  for (let axis = 0; axis < 3; axis += 1) {
    const origin = from[axis] as number;
    const delta = (to[axis] as number) - origin;
    const low = box.min[axis] as number;
    const high = box.max[axis] as number;
    if (Math.abs(delta) < SEGMENT_EPSILON) {
      if (origin < low || origin > high) return false;
      continue;
    }
    const inverse = 1 / delta;
    let near = (low - origin) * inverse;
    let far = (high - origin) * inverse;
    if (near > far) [near, far] = [far, near];
    if (near > tMin) tMin = near;
    if (far < tMax) tMax = far;
    if (tMin > tMax) return false;
  }
  return true;
};

export const occludersBetween = (from: Vec3, to: Vec3, boxes: readonly Occluder[]): number => {
  let count = 0;
  for (const box of boxes) if (segmentIntersectsBox(from, to, box)) count += 1;
  return count;
};

/**
 * 0 for a clear line, rising towards 1 as walls pile up. One stone wall already
 * takes most of the top end; two is muffled, never silent, so a sound behind a
 * wall still tells the player which way to run.
 */
export const occlusionAmount = (occluderCount: number): number => {
  if (occluderCount <= 0) return 0;
  return Math.min(0.95, 1 - Math.pow(0.25, occluderCount));
};

export const OCCLUSION_FLOOR_GAIN = 0.42;
export const OCCLUSION_CUTOFF_HZ = 850;

/** Gain multiplier for a muffled sound: 1 clear, 0.42 behind one wall. */
export const occlusionGain = (amount: number): number => 1 - amount * (1 - OCCLUSION_FLOOR_GAIN);

/** Lowpass cutoff that follows the occlusion: open air at 20 kHz, one wall at ~880 Hz. */
export const occlusionCutoffHz = (amount: number): number => {
  if (amount <= 0) return 20000;
  return Math.max(OCCLUSION_CUTOFF_HZ, 20000 * Math.pow(OCCLUSION_CUTOFF_HZ / 20000, Math.min(1, amount * 1.3)));
};
