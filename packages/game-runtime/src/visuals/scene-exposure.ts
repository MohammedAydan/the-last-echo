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
 * viewpoint and it is the one the material trims in `site.ts` were tuned
 * against. Its radiance comes from the numbers recorded in `buildLighting`:
 *
 *   sand albedo                        0.30 / 0.26 / 0.19   (`site.ts`)
 *   sun, straight down its own vector  0.373                 (sunIntensity 1.9 x 0.196)
 *   the same sun as the sky writes it  0.353                 (atlas clamp 12 x fill 0.504 x skyboxIntensity 0.2, x cos 22 deg)
 *   fill                               0.028                 (hemisphere ambient, x cos 22 deg)
 *
 *   lit sand = albedo x (0.373 + 0.353 + 0.028)
 *            = 0.226 / 0.196 / 0.143 linear
 *            = 0.199 luminance (Rec. 709)
 *
 * Expose that at 18% - the usual middle grey a photographic meter puts a lit
 * surface on - and the exposure is the linear input ACES needs for 0.18,
 * which is 0.13, over 0.199:
 *
 *   0.13 / 0.199 = 0.655
 *
 * 0.7 is that number to one significant figure. It is kept rather than
 * tightened to 0.655 because every comparison frame measured so far was taken
 * against it; the 6% between them is about two 8-bit levels, and a reference
 * that moves by two levels costs more in lost comparability than it buys.
 *
 * What this number does not fix: the drawn sky is dimmer than the lit sand in
 * scene units (cosine-weighted mean 0.110 against 0.199, so 0.49 : 1), and a
 * real dawn sky is brighter than sunlit sand, not darker. No exposure can fix
 * that, because it scales both. That is a lighting balance question, and the
 * sky's side of it is `skyboxIntensity`.
 */
export const SCENE_EXPOSURE = 0.7;
