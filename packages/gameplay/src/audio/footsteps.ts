/**
 * Footstep surface model (plan section 6.2: "footstep material system").
 *
 * The surfaces are the level's, not this package's: a collider in the manifest
 * names one, so the list is the manifest's list. It used to be copied here, and
 * a copy of an enum is a second source of truth that agrees until someone adds
 * a surface to one of them.
 */
import type { AudioEventId, SurfaceType } from "@echo/shared-contracts";

export { SURFACE_TYPES as SURFACES } from "@echo/shared-contracts";
export type { SurfaceType } from "@echo/shared-contracts";

/** Stride length in metres per step, by gait. */
export const STRIDE_WALK = 0.78;
export const STRIDE_JOG = 1.05;

export const footstepEvent = (surface: SurfaceType): AudioEventId => `audio.step.${surface}` as AudioEventId;

/**
 * The take that ends a walk, where the audio has one.
 *
 * A stop is not a quieter step: a foot that is already planted does not strike
 * the ground again, it takes the weight and the grit crunches once as it settles.
 * Not every surface has a recording of that, which is why the caller checks the
 * event exists rather than assuming it does.
 */
export const stopFootstepEvent = (surface: SurfaceType): AudioEventId => `audio.step.${surface}_stop` as AudioEventId;

/** Noise the Listener can hear, 0..1. Running is loud; crouching is not. */
export const stepNoise = (speed: number, stance: "stand" | "crouch"): number => {
  const base = Math.min(1, speed / 4.4);
  return stance === "crouch" ? base * 0.25 : base;
};
