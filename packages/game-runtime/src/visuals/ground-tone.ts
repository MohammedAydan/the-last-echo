/**
 * The ground's colour variation at the scale of tens of metres, as data.
 *
 * Kept out of `site.ts` so it can be measured: whether a field is two-sided,
 * whether its hue moves, and what it does under the camp are all questions with
 * numeric answers, and a function that imports the engine cannot be asked them
 * in a test.
 */
import { fbm } from "@echo/terrain";

export const MACRO_SPAN = 40;

/**
 * How much of the ground's albedo is spent on headroom for the macro tone.
 *
 * A vertex colour is saturated to 1.0 in the shader (`dAlbedo *= saturate(...)`),
 * so a tone above 1 cannot brighten anything: the only way to have variation in
 * both directions is to lower the surface and use the range below it. 0.93 keeps
 * the mean where the old one-sided tone put it - the old field ran 1.0 down to
 * 0.82, a mean of about 0.91 - while leaving 7% of headroom above the mean for a
 * pale blowout.
 */
export const MACRO_BASE = 0.91;

export interface MacroTone {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

/**
 * Colour variation at the scale of tens of metres.
 *
 * The ground tile is 1.2 m, so past about 150 m one tile is smaller than one
 * pixel and the minification averages the whole thing to a single value: the
 * field beyond the camp reads as one flat brown. A variation that is 40 m
 * across survives that averaging, because it is far larger than a pixel at any
 * distance the player can stand.
 *
 * Three things the one-sided version got wrong, all of them visible on a long
 * walk and none of them visible in a frame at the camp:
 *
 * - It could only darken. A 40 m field that runs one way reads as blotchy
 *   shading on a uniform surface, not as different sand. Real variation at that
 *   scale is two-sided: a paler blowout against a redder drift.
 * - It was luminance only. The vertex colour has three channels and the old
 *   code spent all three on the same number (0.995 and 0.988 of it, a 1.2% hue
 *   shift, which is nothing). Sand varies in hue at this scale: iron-stained
 *   ground goes red, a swept hollow goes pale grey.
 * - It knew nothing about the camp. The one inhabited place in the level had the
 *   same open-desert sand under it as the ground a kilometre away.
 */
export const groundMacroTone = (x: number, z: number, camp: readonly [number, number]): MacroTone => {
  const away = Math.hypot(x - camp[0], z - camp[1]);
  const fade = Math.min(1, Math.max(0, (away - 6) / 20));
  const u = x / MACRO_SPAN / 8;
  const v = z / MACRO_SPAN / 8;
  const broad = fbm(u, v, 4, 3, 91.7);
  const fine = fbm(u, v, 12, 2, 33.1);
  const tone = broad * 0.75 + fine * 0.25;
  // Two-sided, around the base: 0.86 (a dark drift) to 1.0 (a pale blowout).
  // 0.84 to 0.98, mean 0.91: two-sided, and never above the clamp.
  const luminance = MACRO_BASE + 0.07 * (tone * 2 - 1) * fade;
  // Warm where the ground is bare and iron-stained, cool where it has been
  // swept clean. The swing is a few percent: sand is sand, and a stronger cast
  // reads as a different material rather than as the same one in different
  // light.
  const warm = (tone - 0.5) * 2;
  let r = luminance * (1 + 0.045 * warm);
  let g = luminance * (1 - 0.005 * warm);
  let b = luminance * (1 - 0.075 * warm);

  // The camp: trodden ground around the fire and the tents. Ash and charcoal
  // darken it, feet and sweeping compact it toward the fire, and the edge is
  // eased over six metres so the zone has no visible rim.
  const campCore = Math.max(0, Math.min(1, (14 - away) / 6));
  if (campCore > 0) {
    const trodden = campCore * campCore * (3 - 2 * campCore);
    const ash = fbm(x / 3.1, z / 3.1, 6, 3, 17.3);
    const darkening = 1 - 0.16 * trodden - 0.08 * trodden * ash;
    r *= darkening * (1 + 0.05 * trodden);
    g *= darkening;
    b *= darkening * (1 - 0.07 * trodden);
  }
  return { r: Math.min(1, r), g: Math.min(1, g), b: Math.min(1, b) };
};

/** The tone as one number, for a caller that has no vertex colours to spend. */
export const groundMacro = (x: number, z: number, camp: readonly [number, number]): number => {
  const tone = groundMacroTone(x, z, camp);
  return (tone.r + tone.g + tone.b) / 3;
};

