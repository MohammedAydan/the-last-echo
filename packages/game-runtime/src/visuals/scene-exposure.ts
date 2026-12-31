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
 */
export const SCENE_EXPOSURE = 0.7;
