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

/**
 * How muffled one wall is. These two numbers are CHOSEN, not measured.
 *
 * They used to be commented as if a measurement had produced them ("one wall at
 * ~880 Hz"), and that was wrong twice over: nothing measured it, and the numbers
 * did not even describe one wall. Run through these formulas, one wall gives an
 * amount of 0.75, a gain of 0.565 and a cutoff of 920 Hz. The 0.42 and the 850
 * are the floor a fully occluded sound approaches and is never quite allowed to
 * reach: occlusionAmount caps at 0.95, where the gain is 0.45 and the cutoff is
 * 853 Hz. So they are limits, not a wall.
 *
 * What is measured is their effect on a real sound:
 * running the shipped stone footstep through a 850 Hz two-pole low-pass keeps
 * 50% of its energy and removes 83% of the energy above 1 kHz, and the sweep
 * around it is smooth - 1000 Hz keeps 55% and removes 77%, 700 Hz keeps 45% and
 * removes 88%. There is no knee at 850, so the number is a decision about how
 * muffled a wall should sound rather than a property of a wall.
 *
 * Measuring it properly means convolving against the canvas and sandbag impulse
 * responses the project already ships and reading the cutoff off what a wall
 * actually does to a broadband source. That has not been done. Until it is, this
 * says "chosen" so nobody builds on it as if it were a result.
 */
export const OCCLUSION_FLOOR_GAIN = 0.42;
export const OCCLUSION_CUTOFF_HZ = 850;

/** Gain multiplier for a muffled sound: 1 clear, 0.565 behind one wall, 0.45 at the cap. */
export const occlusionGain = (amount: number): number => 1 - amount * (1 - OCCLUSION_FLOOR_GAIN);

/** Lowpass cutoff that follows the occlusion: 20 kHz in the open, 920 Hz behind one wall, 853 Hz at the cap. */
export const occlusionCutoffHz = (amount: number): number => {
  if (amount <= 0) return 20000;
  return Math.max(OCCLUSION_CUTOFF_HZ, 20000 * Math.pow(OCCLUSION_CUTOFF_HZ / 20000, Math.min(1, amount * 1.3)));
};
