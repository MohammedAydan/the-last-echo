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

export const footstepEvent = (surface: SurfaceType): AudioEventId => `audio.step.${surface}` as AudioEventId;

/** Noise the Listener can hear, 0..1. Running is loud; crouching is not. */
export const stepNoise = (speed: number, stance: "stand" | "crouch"): number => {
  const base = Math.min(1, speed / 4.4);
  return stance === "crouch" ? base * 0.25 : base;
};
