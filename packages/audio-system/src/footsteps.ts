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
 * What the ground under the foot does to the step, and how much of it.
 *
 * A surface name says what the ground is made of. This is the other half: what
 * it did under this foot. Wind ripples on the plateau are a metre-wide wave field
 * about 1.45 cm high, so one foot lands on a crest and the next in a trough, and
 * the two are the same sand and a different step.
 *
 * The reference is that amplitude: a foot that lands GROUND_DROP_REFERENCE_M
 * below the last one is a foot that went into a trough, and the scale is CHOSEN
 * from it. A step into loose sand gives a little: it is louder and duller, and a
 * step onto a crest is drier and brighter. Both are small by design - this is a
 * texture on the surface, not a second surface.
 */
export const GROUND_DROP_REFERENCE_M = 0.015;
export const GROUND_DROP_GAIN_DB = 1.5;
export const GROUND_DROP_PITCH_CENTS = 30;

export interface GroundTone {
  readonly gainDb: number;
  readonly pitchCents: number;
}

/** No ground under the foot, or a flat one: the step is the take and nothing else. */
export const NO_GROUND_TONE: GroundTone = { gainDb: 0, pitchCents: 0 };

/**
 * The step's tone from the ground it landed on.
 *
 * A drop is negative when the foot landed below the last one, and that is the
 * foot that went into the trough: it is the louder, duller one. The value is
 * clamped at one reference either way, so a slope the player walks down is not
 * heard as an ever-deeper hole - it is the wave field this is for, not the
 * terrain's relief.
 */
export const groundToneFor = (ground: { readonly dropM: number } | undefined): GroundTone => {
  if (ground === undefined || !Number.isFinite(ground.dropM)) return NO_GROUND_TONE;
  const normalized = Math.max(-1, Math.min(1, ground.dropM / GROUND_DROP_REFERENCE_M));
  return {
    gainDb: Number((-normalized * GROUND_DROP_GAIN_DB).toFixed(3)),
    pitchCents: Number((-normalized * GROUND_DROP_PITCH_CENTS).toFixed(1)),
  };
};

/**
 * The level every footstep take is brought to, in dBFS.
 *
 * A footstep is a short transient and the takes come from six libraries: before
 * any correction the spread was 13.3 dB between surfaces and 9 dB inside one.
 * -31.5 is the quietest level all of them can reach without a take's peak
 * passing the ceiling below, because the takes are peak-normalised and most have
 * almost no headroom left to be lifted into.
 *
 * It is the reference the rest of the mix is budgeted against: the wind bed is
 * held six dB under it, so this number and the bed's level cannot drift apart.
 */
export const FOOTSTEP_TARGET_DBFS = -31.5;

/** A take's peak may not pass this, which is what limits how far one can be lifted. */
export const FOOTSTEP_PEAK_CEILING_DBFS = -0.5;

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
  /**
   * The second surface's take, when the foot landed across a boundary.
   *
   * The two gains are an equal-power pair, so the step keeps its loudness as it
   * moves from one surface to the other instead of dipping in the middle the
   * way a linear crossfade of two uncorrelated noises would.
   */
  readonly blend?: {
    readonly eventId: AudioEventId;
    readonly definition: AudioEventDefinition;
    readonly assetId: AssetId;
    readonly gainDb: number;
    readonly pitchCents: number;
  };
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
  /**
   * The other surface under the foot, and how much of the step belongs to it.
   *
   * The ground weight is a field, so a foot that lands across a boundary is
   * partly on each surface. Weight 0 is all primary; 1 is all secondary.
   */
  readonly blend?: { readonly surface: SurfaceType; readonly weight: number };
  /**
   * The level correction for a take, in dB, as the registry measured it.
   *
   * The takes come from six libraries and their own levels span 9 dB inside one
   * surface, so the correction is per take rather than per surface. It is read
   * from the registry rather than typed: a replaced file carries a new number
   * the next time the registry is refreshed.
   */
  readonly takeGainDb?: (assetId: string) => number;
}

export interface FootstepChoice {
  readonly eventId: AudioEventId;
  readonly assetId: AssetId;
  readonly gait: "walk" | "run";
  readonly poolSize: number;
  readonly seed: number;
}

/**
 * Which take a step gets, and why.
 *
 * The choice is a hash of where the foot landed and which step of the walk it
 * is, not of the frame: the same step at the same place picks the same take, so
 * a footfall does not flicker between recordings while the player stands still
 * against a wall. It is partitioned by gait first, because a pool holds walk,
 * run and stopping takes side by side and a walking player used to be served a
 * running footfall.
 *
 * Exported so the table of surfaces can be tested against the selector rather
 * than against a second copy of the rule.
 */
export const chooseFootstepTake = (options: {
  readonly surface: SurfaceType;
  readonly noise: number;
  readonly position: Vec3;
  readonly strideIndex: number;
  readonly seedOffset?: number;
}): FootstepChoice | null => {
  const eventId = footstepEventId(options.surface);
  const definition = audioEventDefinition(eventId);
  if (definition === undefined || definition.variants.length === 0) return null;
  const gait = options.noise >= RUN_NOISE ? "run" : "walk";
  const pool = variantsForGait(definition.variants, gait);
  const seed = stepSeed(options.position, options.strideIndex) + (options.seedOffset ?? 0);
  return {
    eventId,
    assetId: pool[variantIndex(seed, pool.length)] as AssetId,
    gait,
    poolSize: pool.length,
    seed,
  };
};

/** One surface's take for this step, scaled by its share of the crossfade. */
const resolveTake = (
  options: StepOptions,
  surface: SurfaceType,
  share: number,
  seedOffset: number,
): { eventId: AudioEventId; definition: AudioEventDefinition; assetId: AssetId; gainDb: number; pitchCents: number } | null => {
  const eventId = footstepEventId(surface);
  const definition = audioEventDefinition(eventId);
  if (definition === undefined || definition.variants.length === 0) return null;

  const distance = Math.hypot(
    options.position[0] - options.listener[0],
    options.position[1] - options.listener[1],
    options.position[2] - options.listener[2],
  );
  const attenuation = distanceGain(distance, { maxDistance: definition.maxDistance });
  if (attenuation <= 0) return null;

  const choice = chooseFootstepTake({
    surface,
    noise: options.noise,
    position: options.position,
    strideIndex: options.strideIndex,
    seedOffset,
  });
  if (choice === null) return null;
  const jitter = ((choice.seed % 200) / 100 - 1) * definition.pitchJitterCents;

  return {
    eventId,
    definition,
    assetId: choice.assetId,
    gainDb:
      definition.gainDb +
      (options.takeGainDb?.(choice.assetId) ?? 0) +
      20 * Math.log10(Math.max(0.05, options.noise)) +
      20 * Math.log10(attenuation) +
      20 * Math.log10(Math.max(0.001, share)),
    pitchCents: jitter,
  };
};

/** Resolves one step to a concrete asset and playback values. Null when silent. */
export const stepPlayback = (options: StepOptions): StepPlayback | null => {
  const cutoffHz = Math.min(occlusionCutoffHz(options.occlusion), 20000);
  const blend = options.blend;
  if (blend === undefined) {
    const only = resolveTake(options, options.surface, 1, 0);
    return only === null ? null : { ...only, cutoffHz };
  }

  const weight = Math.min(1, Math.max(0, blend.weight));
  // A foot wholly on one side is that surface's step, not a crossfade at zero:
  // a share of 0.001 is silence with extra steps.
  if (weight <= 0) {
    const only = resolveTake(options, options.surface, 1, 0);
    return only === null ? null : { ...only, cutoffHz };
  }
  if (weight >= 1) {
    const only = resolveTake(options, blend.surface, 1, 0x9e3779b1);
    return only === null ? null : { ...only, cutoffHz };
  }

  // Equal power: the pair sums to a constant loudness as the weight moves.
  const theta = (weight * Math.PI) / 2;
  const primary = resolveTake(options, options.surface, Math.cos(theta), 0);
  if (primary === null) return null;
  const secondary = resolveTake(options, blend.surface, Math.sin(theta), 0x9e3779b1);
  if (secondary === null) return { ...primary, cutoffHz };
  return { ...primary, cutoffHz, blend: secondary };
};

export const stepGainWithOcclusion = (gainDb: number, occlusion: number): number => gainDb + 20 * Math.log10(occlusionGain(occlusion));
