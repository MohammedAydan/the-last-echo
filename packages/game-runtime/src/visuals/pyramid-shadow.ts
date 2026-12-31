/**
 * The pyramids' shadow, baked into the far ground's vertex colours.
 *
 * The pyramids stand 804 to 911 m out and cast nothing: `castShadows = false` on
 * them because the level's shadow map reaches 32 m (`SUN_SHADOW_DISTANCE`), so a
 * caster flag would draw into a map with no pixels there. A 136 m pyramid under a
 * 22 degree sun throws a shadow 337 m long - `height / tan(elevation)` - and its
 * absence is the largest thing that makes the skyline read as a sticker rather
 * than as objects standing on the ground.
 *
 * Two ways to get it back, and the cheap one is here:
 *
 * - Raise the shadow distance to a kilometre: the shadow pass then draws every
 *   caster inside it every frame. The level has 555 mesh instances and today only
 *   the camp's props are in the map, so that is the whole level in the shadow pass.
 * - A second directional light for the far geometry: one more shadow map and four
 *   more draws a frame.
 * - This: the shadow is static, the sun is static, and the far ground already has
 *   82,657 vertices at about 25 m spacing, so 9 by 13 of them fall inside Khafre's
 *   shadow. Baking the term into a vertex colour costs one attribute, no draw, no
 *   texture and no fetch, and it is computed once at build from the same sun angle
 *   the light is given - so it cannot drift from the light it is standing in for.
 *
 * What it cannot do is separate the sun from the sky: a vertex colour multiplies
 * the whole diffuse, so the shadow is a single number rather than the sun's share
 * alone. That number is derived below from the two terms it stands for, and it is
 * the one knob if the baked shadow reads too heavy or too light.
 */
import { PYRAMIDS, fromSpawn, type PyramidSpec } from "./skyline.js";

export interface PyramidPlacement {
  readonly spec: PyramidSpec;
  /** World metres of the centre of the base. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** Where the three stand, on whatever the ground is at their feet. */
export const pyramidPlacements = (ground: (x: number, z: number) => number): PyramidPlacement[] =>
  PYRAMIDS.map((spec) => {
    const [x, z] = fromSpawn(spec.bearing, spec.distance);
    return { spec, x, y: ground(x, z), z };
  });

/** Whether a point in a pyramid's own frame is inside it, at that height. */
const insidePyramid = (dx: number, dy: number, dz: number, spec: PyramidSpec): boolean => {
  if (dy < 0 || dy > spec.height) return false;
  const half = (spec.base / 2) * (1 - (1 - spec.peak) * (dy / spec.height));
  return Math.abs(dx) <= half && Math.abs(dz) <= half;
};

/**
 * How much of the sun a point on the far ground loses to the pyramids: 1 lit, 0 in
 * full shadow.
 *
 * Marched along the sun rather than solved: the shadowed solid is a truncated
 * square pyramid and the ray is a line, so a march of 4 m steps finds every
 * crossing of a 230 m wide face with a metre to spare, and a point only has to be
 * tested against the pyramids whose footprint it is anywhere near.
 */
export const shadowTermAt = (
  x: number,
  y: number,
  z: number,
  placements: readonly PyramidPlacement[],
  sun: readonly [number, number, number],
  stepMetres = 4,
): number => {
  const [sx, sy, sz] = sun;
  if (sy <= 0) return 1;
  for (const { spec, x: px, y: py, z: pz } of placements) {
    const dx = x - px;
    const dz = z - pz;
    // The shadow reaches height / tan(elevation) along the sun's own bearing, and
    // the base is the widest the solid gets: anything outside both is lit.
    const reach = spec.height / sy + spec.base;
    if (Math.abs(dx) > reach || Math.abs(dz) > reach) continue;
    const limit = spec.height / sy;
    for (let t = stepMetres; t <= limit + spec.base; t += stepMetres) {
      const cx = dx + sx * t;
      const cy = y - py + sy * t;
      const cz = dz + sz * t;
      if (cy > spec.height) break;
      if (insidePyramid(cx, cy, cz, spec)) return 0;
    }
  }
  return 1;
};

/**
 * The multiplier a shadowed vertex takes, from the two terms it stands for.
 *
 * The ground is lit by `sun * sin(elevation)` plus the ambient, and a shadow
 * removes the first and keeps the second, so the ratio is
 * `ambient / (sun * sin(elevation) + ambient)`. With the level's own numbers - the
 * sun at 3.0 and the ambient at 0.18 - that is 0.138 at a 22 degree sun: a shadow
 * that keeps about a seventh of the light, which is what a hard desert shadow
 * looks like. The sky's own fill is not in the denominator, so this is the darkest
 * the shadow can be; it is the one number to raise if a frame reads it too heavy.
 */
export const shadowLevelFor = (elevationDeg: number, sunIntensity: number, ambient = 0.18): number => {
  const sun = sunIntensity * Math.sin((Math.max(0, elevationDeg) * Math.PI) / 180);
  return ambient / (sun + ambient);
};
