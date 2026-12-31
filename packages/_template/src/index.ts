/**
 * The template library. Its one problem is proving the package shape works; a
 * real library replaces this with the smallest API that solves its own problem.
 *
 * The conventions this file demonstrates, which every library keeps:
 * - named exports only, no default export;
 * - every exported value typed, and no `any` across the boundary;
 * - `.js` specifiers on relative imports, because the packages are ESM;
 * - a decision about the awkward input, written down, rather than left to NaN.
 */

/**
 * Clamps a number into [0, 1].
 *
 * NaN maps to 0 rather than propagating: a clamp exists to keep a value inside a
 * range, and a NaN that escapes into a transform poisons the whole scene with
 * invisible geometry. A caller that needs to know about a bad input validates it
 * first, which is `@echo/validate`'s job and not this one's.
 */
export const clamp01 = (value: number): number => {
  if (Number.isNaN(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
};
