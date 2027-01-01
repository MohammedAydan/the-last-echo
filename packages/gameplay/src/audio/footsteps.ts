/**
 * Footstep surface model (plan section 6.2: "footstep material system").
 *
 * Phase 1 emits typed step events; Phase 2 turns them into audio. The event ID
 * shape is the audio contract's `audio.step.<surface>`.
 */
import { FOOTSTEP_SURFACES, RUN_TAKE_SPEED, footstepSurfaceRow, type AudioEventId } from "@echo/shared-contracts";

import { SPEEDS } from "../player/movement.js";

const JOG_SPEED = SPEEDS["stand:jog"];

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
export const SURFACE_STRIDE_SCALE: Readonly<Partial<Record<SurfaceType, number>>> = Object.fromEntries(
  Object.entries(FOOTSTEP_SURFACES).map(([surface, row]) => [surface, row.strideScale]),
);

/**
 * The surfaces the game can actually put under a foot.
 *
 * Nine surfaces exist in the audio vocabulary and six have a route: sand and
 * gravel from the ground, stone, wood, metal and rubble from the colliders a
 * player can stand on. Water, mud and debris have takes and no way to reach
 * them - no ground kind produces one and no collider carries one - so they are
 * not in the table. A surface nobody can stand on is a state with no route to
 * it, and a state with no route to it is where a default gets written.
 */
export const REACHABLE_SURFACES: readonly SurfaceType[] = ["sand", "gravel", "stone", "wood", "metal", "rubble"];

/** The stride multiplier for a surface; throws rather than defaulting. */
export const strideScaleFor = (surface: SurfaceType): number => {
  const scale = SURFACE_STRIDE_SCALE[surface];
  if (scale === undefined) throw new Error(`no stride scale for surface "${surface}"`);
  return scale;
};

/**
 * Why a surface with takes has no route to it.
 *
 * Every surface is either in SURFACE_STRIDE_SCALE (the game can put a foot on
 * it) or here with the reason it cannot. A surface with recordings and no route
 * is not an oversight to be discovered later: it is either wired or named, and
 * a test fails if one is neither.
 */
export const UNWIRED_SURFACES: Readonly<Partial<Record<SurfaceType, string>>> = {
  water: "no ground kind produces it and no collider carries it: the level has no water to stand in",
  mud: "the renderer defines a mud set, but surfaceAt never returns it and no region sends it",
  debris: "the audio vocabulary has it; the ground kinds and the colliders do not",
};

/**
 * Recordings kept as raw source that no event plays, and why.
 *
 * The source is not the take. A derived file can fail - cut too hard, the wrong
 * length for the surface it belongs to - without the recording being wrong, and
 * deleting the source because one cut of it failed throws away the only thing a
 * different cut could use. These four are 370 ms gravel steps that lost their
 * crunch when cut to a 262 ms surface: measured, 8 to 24 per cent of their
 * energy and 2600 Hz down to 1286. They stay in assets/source/audio/, out of
 * the registry and out of the bundle, until someone cuts them again or records
 * a shorter take.
 *
 * The key is the source file's name without its extension.
 */
export const REJECTED_TAKES: Readonly<Record<string, string>> = {
  step_gravel_v1: "370 ms gravel step; trimmed to 262 ms it lost its crunch (1518 Hz to 840, 88 per cent of its energy)",
  step_gravel_v2: "370 ms gravel step; trimmed to 262 ms it lost its crunch (2600 Hz to 1286, 76 per cent of its energy)",
  step_gravel_v3: "370 ms gravel step; trimmed to 262 ms it dulled (2046 Hz to 1057, 92 per cent of its energy)",
  step_gravel_v4: "370 ms gravel step; trimmed to 262 ms it lost its crunch (2392 Hz to 1922, 80 per cent of its energy)",
};

/** Re-exported so gameplay code and its tests read one table, not a copy. */
export { FOOTSTEP_SURFACES, RUN_TAKE_SPEED, footstepSurfaceRow };

export const footstepEvent = (surface: SurfaceType): AudioEventId => `audio.step.${surface}` as AudioEventId;

/** Noise the Listener can hear, 0..1. Running is loud; crouching is not. */
export const stepNoise = (speed: number, stance: "stand" | "crouch"): number => {
  // Normalised against the jog speed: a full-speed jog is as loud as a step gets,
  // and that has to be the speed the controller actually jogs at, not a constant
  // that used to be it.
  const base = Math.min(1, speed / JOG_SPEED);
  return stance === "crouch" ? base * 0.25 : base;
};
