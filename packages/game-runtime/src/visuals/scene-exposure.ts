/**
 * The scene's exposure: one number for the whole frame, applied before the ACES
 * curve, and the anchor every surface's trim was tuned against.
 *
 * It lives in its own module because two different places have to agree on it:
 * the scene applies it, and the bundle check asserts that a captured frame was
 * rendered with it. It was a constant inside `scene.ts` and the assignment sat
 * inside the post stack's block, so on a software rasteriser - which is every
 * capture the CI takes - the scene kept the engine default of 1.0 and every
 * frame was 43% brighter than the game. Nothing caught it, because nothing
 * outside the renderer knew what the number was supposed to be.
 *
 * The number is derived, not dialled in. It is computed once, here, and never
 * from a frame - the frame is what it is measured on, so it cannot also be an
 * input, or a bright frame would darken itself and the images could never be
 * compared.
 *
 * The anchor is the sunlit sand, because it is the largest surface in every
 * viewpoint and the one the material trims were tuned against. Its radiance:
 *
 *   sand albedo                        0.355                 (measured off the map)
 *   sun, straight down its own vector  0.373                 (sunIntensity 1.9 x 0.196)
 *   the same sun as the sky writes it  0.353                 (clamp 12 x fill 0.504 x skyboxIntensity 0.2, x cos 22 deg)
 *   fill                               0.028                 (hemisphere ambient, x cos 22 deg)
 *
 *   lit sand = 0.355 x (0.373 + 0.353 + 0.028) = 0.268 linear
 *
 * The target is not middle grey. Middle grey describes a grey card under the
 * same light; desert sand in morning sun is a bright surface, and in a real
 * photograph of it the sunlit sand sits at 180-200 of 255. Take 190:
 *
 *   190/255 = 0.745 sRGB = 0.515 linear, and ACES needs 0.373 in to reach it
 *   0.373 / 0.268 = 1.39, so 1.4
 *
 * What that predicts, in 8-bit output (measured, from this curve, not from a
 * frame - the frame is the check):
 *
 *   sunlit sand 190   sky zenith 130   horizon sunward 147
 *   sand in shade 145  horizon antisunward 110   sun disc 243
 *
 * Nothing clips: the curve reaches 255 at linear 6.378 and the brightest thing
 * in the scene is the clamped sun disc at 1.21 x 1.4 = 1.69.
 *
 * The sky reads darker than the ground at this exposure (130 against 190), and
 * that is not something exposure can fix, because it scales both. The drawn
 * sky's brightness is `skyboxIntensity` in `site.ts`; at 0.2 the sky is dim
 * relative to the sand, and closing the gap by exposure alone would have to
 * blow the ground out first.
 */
export const SCENE_EXPOSURE = 1.4;
