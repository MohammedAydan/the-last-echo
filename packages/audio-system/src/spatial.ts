/**
 * Listener-relative geometry: distance, azimuth and elevation of a sound.
 *
 * PlayCanvas is Y-up, right-handed, forward is −Z (docs/TECH_ARCHITECTURE.md 5).
 * Azimuth is degrees clockwise from the listener's forward: 0 ahead, +90 to the
 * right, −90 to the left, 180 behind.
 */
import type { Vec3 } from "@echo/shared-contracts";

export interface ListenerPose {
  readonly position: Vec3;
  /** Unit forward vector (where the camera looks). */
  readonly forward: Vec3;
  /** Unit up vector, for the right-hand basis; defaults to +Y. */
  readonly up?: Vec3;
}

export const subtract = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const length = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
export const normalize = (a: Vec3): Vec3 => {
  const size = length(a);
  return size < 1e-9 ? [0, 0, -1] : [a[0] / size, a[1] / size, a[2] / size];
};

export interface ListenerBasis {
  readonly right: Vec3;
  readonly up: Vec3;
  readonly forward: Vec3;
}

export const listenerBasis = (pose: ListenerPose): ListenerBasis => {
  const forward = normalize(pose.forward);
  const upHint = pose.up ?? ([0, 1, 0] as Vec3);
  const right = normalize(cross(forward, upHint));
  const up = cross(right, forward);
  return { right, up, forward };
};

export interface ListenerSpace {
  readonly distance: number;
  /** Metres to the right (+) or left (−) of the listener. */
  readonly right: number;
  readonly up: number;
  /** Metres ahead (+) or behind (−). */
  readonly forward: number;
}

export const toListenerSpace = (pose: ListenerPose, point: Vec3): ListenerSpace => {
  const offset = subtract(point, pose.position);
  const basis = listenerBasis(pose);
  return {
    distance: length(offset),
    right: dot(offset, basis.right),
    up: dot(offset, basis.up),
    forward: dot(offset, basis.forward),
  };
};

export const azimuthDegrees = (pose: ListenerPose, point: Vec3): number => {
  const space = toListenerSpace(pose, point);
  if (space.distance < 1e-6) return 0;
  return (Math.atan2(space.right, space.forward) * 180) / Math.PI;
};

export const elevationDegrees = (pose: ListenerPose, point: Vec3): number => {
  const space = toListenerSpace(pose, point);
  if (space.distance < 1e-6) return 0;
  return (Math.atan2(space.up, Math.hypot(space.right, space.forward)) * 180) / Math.PI;
};

export type DirectionSector = "front" | "front_right" | "right" | "back_right" | "back" | "back_left" | "left" | "front_left";

/** Eight sectors, because the recorder's direction indicator shows eight. */
export const directionSector = (azimuth: number): DirectionSector => {
  const normalised = ((azimuth % 360) + 360) % 360;
  const index = Math.round(normalised / 45) % 8;
  return (["front", "front_right", "right", "back_right", "back", "back_left", "left", "front_left"] as const)[index] ?? "front";
};

/** Stereo pan for a non-HRTF fallback path, −1 left to +1 right. */
export const stereoPan = (pose: ListenerPose, point: Vec3): number => {
  const space = toListenerSpace(pose, point);
  if (space.distance < 1e-6) return 0;
  return Math.max(-1, Math.min(1, space.right / space.distance));
};
