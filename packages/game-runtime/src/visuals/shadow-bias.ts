/**
 * How far the shadow lookup moves its sample, from the geometry rather than a
 * remembered number.
 *
 * Kept in its own module with no imports so the arithmetic can be tested without
 * an engine: the failure this replaces was a constant that was right at one sun
 * and wrong at another, and a number that cannot be run in a test is a number
 * that gets edited by hand.
 */

/** The shadow map's square, in texels. */
export const SHADOW_MAP_SIZE = 2048;

/**
 * One shadow-map texel, in world metres.
 *
 * Measured, not assumed from `SUN_SHADOW_DISTANCE`: the map is 2048 across a view
 * 76.8 m wide at the shadow distance, so a texel is 3.75 cm. The two are
 * different questions - the distance is how far the map reaches, the extent is
 * how wide it is at that reach - and using the distance as the extent understates
 * the texel by 2.4x.
 */
export const SHADOW_TEXEL_METRES = 0.0375;

/**
 * The normal offset the shadow lookup needs at this sun, in metres.
 *
 * A shadow map stores depth on a grid, so a surface tilted away from the light
 * loses `texel * tan(angle from the normal)` of depth across one texel. The
 * sample point is moved along its own normal, which takes it
 * `offset * cos(angle)` deeper, so the offset that just covers the step is
 *
 *   offset = texel * tan(angle) / cos(angle)
 *
 * Derived rather than fixed because the offset is a function of the sun's
 * elevation and this light's elevation is whatever sky the level names: 0.05
 * covered 0.36 of a texel at the 19.16 degree sun the level now has, which is
 * acne over the whole ground, and the same 0.05 is generous at noon. A fixed
 * number in a scene with a moving sun is right by accident at one angle.
 */
export const SHADOW_NORMAL_OFFSET_MAX = 0.5;

export const shadowNormalOffsetFor = (elevationDeg: number): number => {
  const clamped = Math.max(1, Math.min(89, elevationDeg));
  const fromNormal = ((90 - clamped) * Math.PI) / 180;
  const required = (SHADOW_TEXEL_METRES * Math.tan(fromNormal)) / Math.cos(fromNormal);
  // Capped, because the requirement goes to infinity as the sun reaches the
  // horizon: at 1.93 degrees it is 123 m, and an offset that large detaches every
  // shadow from the object that casts it. Half a metre still clears a texel
  // down to about 16.5 degrees of elevation, which is below every sky this level can
  // name; past that the acne is back and the honest fix is the shadow distance,
  // not this number.
  return Math.min(required, SHADOW_NORMAL_OFFSET_MAX);
};
