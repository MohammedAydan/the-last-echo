/**
 * Near/far switching for a row of props, with hysteresis.
 *
 * A row of sandbags is long and thin, which is the worst case for a distance
 * test: the switch happens where the row is a couple of pixels tall, so the eye
 * sees the pop and the silhouette is the thing that has to hold. The switch
 * distance is therefore not a round number picked by feel.
 *
 * At 1600x900 with a 68 degree vertical field of view, the projection scale is
 *
 *   (900 / 2) / tan(34 degrees) / distance = 667 / distance  pixels per metre
 *
 * so a far variant whose silhouette deviates from the near mesh by `deviation`
 * metres shows an error of `667 x deviation / distance` pixels. Swapping is
 * allowed once that is within the budget, which gives
 *
 *   distance = 667 x deviation / budget
 *
 * and with a one-pixel budget that is simply `667 x deviation`, the law the
 * far-proxy study derived. A deviation of zero therefore gives a distance of
 * zero: two meshes of the same shape are never visibly different, so there is
 * nothing to wait for. That is the honest reading, and it is why a merged
 * variant that is not also simplified is a batching change rather than a level
 * of detail.
 *
 * Hysteresis is separate from the distance and deliberately asymmetric: out at
 * d, back at 0.85 d. One threshold makes a row flicker whenever the camera
 * drifts a centimetre, which is worse than the pop the switch exists to hide.
 */

/** Projection scale at 1600x900 and 68 degrees: pixels per metre, times distance. */
export const PIXELS_PER_METRE = 667;

/** The largest silhouette error a swap may introduce, in pixels. */
export const MAX_ERROR_PIXELS = 1;

/** Where the near variant comes back: this fraction of the out distance. */
export const HYSTERESIS = 0.85;

/**
 * The distance in metres at which a far variant that deviates from the near
 * mesh by `deviationMetres` is within `MAX_ERROR_PIXELS` of silhouette error.
 */
export const switchDistance = (deviationMetres: number): number => {
  if (!Number.isFinite(deviationMetres) || deviationMetres <= 0) return 0;
  return (PIXELS_PER_METRE * deviationMetres) / MAX_ERROR_PIXELS;
};

/**
 * Which variant to draw at `distance`, given which one is drawn now.
 *
 * `distance` is the camera's distance to the row's nearest point, so a row
 * stretching towards the camera stays near while any part of it is close.
 */
export const useFarVariant = (distance: number, out: number, currentlyFar: boolean): boolean => {
  if (out <= 0) return true;
  if (currentlyFar) return distance > out * HYSTERESIS;
  return distance > out;
};
