/**
 * Surface-aware footsteps, from the event the player already emits.
 *
 * Phase 1 sends `audio.step.<surface>` with a noise value; this turns that into
 * something the audio runtime can play: which variant, how loud, how detuned.
 */
import {
  audioEventDefinition,
  type AudioEventDefinition,
  type AudioEventId,
  type AssetId,
  type SurfaceType,
  type Vec3,
} from "@echo/shared-contracts";
import { distanceGain } from "./attenuation.js";
import { occlusionCutoffHz, occlusionGain } from "./occlusion.js";

export const footstepEventId = (surface: SurfaceType): AudioEventId => `audio.step.${surface}` as AudioEventId;

/**
 * Above this step noise the player is running, and a run take is the right one.
 *
 * The threshold sits between the two speeds the controller actually has: a walk
 * is 2.6 m/s, which is a noise of 0.59, and a jog is 4.4 m/s, which is 1.0. Set
 * any lower and every normal walk is served a running footfall, which is exactly
 * the wrong take this partition exists to prevent.
 */
export const RUN_NOISE = 0.75;

/**
 * The takes that belong to a gait.
 *
 * A recorded footfall says which gait it is: `_walk_`, `_run_`, `_stop_`. A pool
 * with none of that naming (the synthesised takes) is left whole, because there
 * is nothing to separate.
 */
export const variantsForGait = (variants: readonly string[], gait: "walk" | "run"): readonly string[] => {
  const tagged = (tag: string): string[] => variants.filter((variant) => variant.includes(`_${tag}_`));
  const wanted = tagged(gait);
  if (wanted.length > 0) return wanted;
  const other = tagged(gait === "walk" ? "run" : "walk");
  const rest = variants.filter((variant) => !other.includes(variant) && !variant.includes("_stop_"));
  return rest.length > 0 ? rest : [...variants];
};

/** Deterministic variant choice: the same step never flickers between takes. */
export const variantIndex = (seed: number, count: number): number => {
  if (count <= 1) return 0;
  let value = seed | 0;
  value ^= value << 13;
  value ^= value >>> 17;
  value ^= value << 5;
  return Math.abs(value) % count;
};

/** Cheap position hash so variant choice follows the step, not the frame. */
export const stepSeed = (position: Vec3, strideIndex: number): number => {
  const x = Math.round(position[0] * 100);
  const z = Math.round(position[2] * 100);
  return (x * 73856093) ^ (z * 19349663) ^ (strideIndex * 83492791);
};

export interface StepPlayback {
  readonly eventId: AudioEventId;
  readonly definition: AudioEventDefinition;
  readonly assetId: AssetId;
  readonly gainDb: number;
  readonly pitchCents: number;
  readonly cutoffHz: number;
}

export interface StepOptions {
  readonly surface: SurfaceType;
  /** 0..1 from the controller's stepNoise(). */
  readonly noise: number;
  readonly position: Vec3;
  readonly listener: Vec3;
  /** 0..1 occlusion between the step and the listener. */
  readonly occlusion: number;
  readonly strideIndex: number;
}

/** Resolves one step to a concrete asset and playback values. Null when silent. */
export const stepPlayback = (options: StepOptions): StepPlayback | null => {
  const eventId = footstepEventId(options.surface);
  const definition = audioEventDefinition(eventId);
  if (definition === undefined || definition.variants.length === 0) return null;

  const distance = Math.hypot(
    options.position[0] - options.listener[0],
    options.position[1] - options.listener[1],
    options.position[2] - options.listener[2],
  );
  const attenuation = distanceGain(distance, { maxDistance: definition.maxDistance });
  if (attenuation <= 0) return null;

  // The pool holds walk takes, run takes and a stopping scrape side by side, and
  // the variant used to be picked from all of them by position hash: a walking
  // player could be served a running footfall. Partition first, then pick.
  const gait = options.noise >= RUN_NOISE ? "run" : "walk";
  const pool = variantsForGait(definition.variants, gait);
  const seed = stepSeed(options.position, options.strideIndex);
  const assetId = pool[variantIndex(seed, pool.length)] as AssetId;
  const jitter = ((seed % 200) / 100 - 1) * definition.pitchJitterCents;

  return {
    eventId,
    definition,
    assetId,
    gainDb: definition.gainDb + 20 * Math.log10(Math.max(0.05, options.noise)) + 20 * Math.log10(attenuation),
    pitchCents: jitter,
    cutoffHz: Math.min(occlusionCutoffHz(options.occlusion), 20000),
  };
};

export const stepGainWithOcclusion = (gainDb: number, occlusion: number): number => gainDb + 20 * Math.log10(occlusionGain(occlusion));
