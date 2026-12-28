/**
 * Distance attenuation, as a pure function.
 *
 * The Web Audio panner would attenuate on its own, but the game needs the same
 * number in three places: the audio graph, the recorder's analysis readout, and
 * the tests. One function, used by all three, so "the far wall sounds far" is a
 * claim a test can check instead of a claim about a node the test cannot hear.
 */
export const REFERENCE_DISTANCE_M = 1.5;
export const DEFAULT_MAX_DISTANCE_M = 40;
export const DEFAULT_ROLLOFF = 1.6;

export interface RolloffOptions {
  readonly referenceDistance?: number;
  readonly maxDistance?: number;
  readonly rolloff?: number;
}

const clamp01 = (value: number): number => (value < 0 ? 0 : value > 1 ? 1 : value);

/** Inverse-distance gain: 1 at the reference distance, 0 at maxDistance. */
export const distanceGain = (distanceMetres: number, options: RolloffOptions = {}): number => {
  const reference = options.referenceDistance ?? REFERENCE_DISTANCE_M;
  const max = options.maxDistance ?? DEFAULT_MAX_DISTANCE_M;
  const rolloff = options.rolloff ?? DEFAULT_ROLLOFF;
  if (!Number.isFinite(distanceMetres)) return 0;
  if (distanceMetres <= reference) return 1;
  if (distanceMetres >= max) return 0;
  return clamp01(reference / (reference + rolloff * (distanceMetres - reference)));
};

/** Air absorption: distance alone dulls the top end before the sound is gone. */
export const airCutoffHz = (distanceMetres: number, reference = REFERENCE_DISTANCE_M): number => {
  if (distanceMetres <= reference) return 20000;
  const octaves = Math.log2(distanceMetres / reference);
  return Math.max(1200, 20000 / Math.pow(1.45, octaves));
};

export const dbToGain = (db: number): number => Math.pow(10, db / 20);
export const gainToDb = (gain: number): number => (gain <= 0 ? -Infinity : 20 * Math.log10(gain));

/** Combined gain for one play: distance, occlusion and the catalog's own level. */
export const playbackGain = (options: {
  readonly distanceMetres: number;
  readonly occlusion: number;
  readonly gainDb: number;
  readonly rolloff?: RolloffOptions;
  readonly occlusionGain?: (amount: number) => number;
}): number => {
  const distance = distanceGain(options.distanceMetres, options.rolloff ?? {});
  const occluded = options.occlusionGain === undefined ? 1 - options.occlusion * 0.58 : options.occlusionGain(options.occlusion);
  return clamp01(distance * occluded) * dbToGain(options.gainDb);
};
