/**
 * Footstep surface model (plan section 6.2: "footstep material system").
 *
 * Phase 1 emits typed step events; Phase 2 turns them into audio. The event ID
 * shape is the audio contract's `audio.step.<surface>`.
 */
import type { AudioEventId } from "@echo/shared-contracts";

export const SURFACES = ["sand", "stone", "wood", "water", "metal", "gravel", "mud", "rubble", "debris"] as const;
export type SurfaceType = (typeof SURFACES)[number];

/** Stride length in metres per step, by gait. */
export const STRIDE_WALK = 0.78;
export const STRIDE_JOG = 1.05;

/**
 * How much longer or shorter a step is on each surface, as a multiple of the
 * gait's stride.
 *
 * **CHOSEN, not measured.** The recordings set the direction and nothing else:
 * over the shipped walk takes, sand's spectral centroid is 2544 Hz against
 * gravel's 4708, stone's attack is 3.9 ms against sand's 60, and metal's take is
 * 168 ms against rubble's 450. Dull and long-bodied reads as sand, bright and
 * crisp as gravel, shortest and sharpest as metal, and the cadence follows that
 * character: sand takes longer strides and fewer steps, gravel shorter ones and
 * more.
 *
 * What is not a choice is that the cadence differs at all. It did not: the
 * stride was 0.78 m on every surface, so the takes said sand and gravel while
 * the body said the same thing in both places. A surface the ear can hear and
 * the body cannot feel is half a surface.
 *
 * The numbers stay inside 0.93-1.08 so the movement keeps its character; a
 * surface that changed how fast the player crosses the site would be a movement
 * change wearing a footstep's clothes.
 */
export const SURFACE_STRIDE_SCALE: Readonly<Record<SurfaceType, number>> = {
  sand: 1.08,
  gravel: 0.95,
  stone: 0.97,
  wood: 1.02,
  metal: 0.93,
  water: 1.06,
  mud: 1.08,
  rubble: 1.05,
  debris: 1.03,
};

/** The stride multiplier for a surface; throws rather than defaulting. */
export const strideScaleFor = (surface: SurfaceType): number => {
  const scale = SURFACE_STRIDE_SCALE[surface];
  if (scale === undefined) throw new Error(`no stride scale for surface "${surface}"`);
  return scale;
};

export const footstepEvent = (surface: SurfaceType): AudioEventId => `audio.step.${surface}` as AudioEventId;

/** Noise the Listener can hear, 0..1. Running is loud; crouching is not. */
export const stepNoise = (speed: number, stance: "stand" | "crouch"): number => {
  const base = Math.min(1, speed / 4.4);
  return stance === "crouch" ? base * 0.25 : base;
};
