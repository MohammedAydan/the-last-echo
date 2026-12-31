/**
 * What each library scan's albedo actually is, and the trim that puts it right.
 *
 * Kept out of `scene.ts` so the numbers can be tested: the failure this replaces
 * was not a wrong trim, it was five trims each tuned against the frame its own
 * surface was judged in. A table that can be measured, and a rule that derives
 * every trim from one anchor, is the difference between a family of surfaces and
 * five surfaces that happen to live in the same file.
 */

/**
 * Mean linear luminance of each library scan's albedo, measured at 128 pixels
 * with the same 0.2126/0.7152/0.0722 weights the frame statistics use.
 *
 * Measured, not estimated: `node` over the GLBs in `assets/runtime/materials`,
 * taking each material's base colour texture and averaging it after decoding to
 * linear. Re-measure them if a scan is replaced; a trim derived from a stale
 * luminance is a new exposure bug wearing the old one's clothes.
 */
export const SCAN_LUMINANCE = {
  ground: 0.355,
  cut: 0.197,
  floor: 0.114,
  stone: 0.403
} as const;

/**
 * Where dry sand sits, in linear albedo, after its own trim.
 *
 * This is the anchor: every other surface is derived from it, which is what
 * makes the family consistent instead of each surface being individually
 * plausible and collectively wrong.
 *
 * It is the ground scan's own measured luminance, so the ground's trim is 1.0 and
 * the sand reaches the frame at the albedo the map actually has. It used to be
 * 0.206, and that number came from nowhere in the material: the map measures
 * 0.355 (SCAN_LUMINANCE.ground), dry sand is 0.35-0.45 linear in the world, and
 * 0.206 is closer to wet clay. The anchor was a decision about how the level's
 * exposure should feel, written down as if it were a measurement of the sand, so
 * the sand rendered 0.58x of what its own texture said and read burnt brown in
 * every frame. An anchor has to be a material number; if the exposure wants the
 * desert darker, that is the exposure's dial, not the sand's albedo.
 */
export const SAND_ALBEDO = SCAN_LUMINANCE.ground;

/**
 * The trim that puts a scan at `relative` times the sand's albedo.
 *
 * A trim is a reflectance correction, never an exposure: it moves one surface
 * relative to the others, and the exposure moves all of them together.
 */
export const trimFor = (slot: keyof typeof SCAN_LUMINANCE, relative: number): number =>
  (SAND_ALBEDO * relative) / SCAN_LUMINANCE[slot];

