/**
 * The pyramids' shadow, baked into the far ground's vertex colours.
 *
 * The pyramids stand 804 to 911 m out and cast nothing: `castShadows = false` on
 * them because the level's shadow map reaches 32 m (`SUN_SHADOW_DISTANCE`), so a
 * caster flag would draw into a map with no pixels there. A 136 m pyramid under a
 * 19 degree sun throws a shadow 393 m long - `height / tan(elevation)` - and its
 * absence is the largest thing that makes the skyline read as a sticker rather
 * than as objects standing on the ground.
 *
 * The angles are not constants here. `buildScene` takes them from the sky the
 * level names (`skyTextures.sun`, sampled from the file's own disc) and falls
 * back to `SUN_ANGLES` only when no sky loaded, so the baked shadow and the
 * light are one sun. Measured on the level's previous sky, qwantani_sunrise: its
 * disc sits 1.93 degrees up, which made Khafre's shadow 4,048 m and the bake
 * worth 1.6x - not a shadow, a horizon. On the late-afternoon sky the level now
 * names, the disc is at 19.16 degrees and the bake is worth 6.5x.
 *
 * Two ways to get it back, and the cheap one is here:
 *
 * - Raise the shadow distance to a kilometre: the shadow pass then draws every
 *   caster inside it every frame. The level has 555 mesh instances and today only
 *   the camp's props are in the map, so that is the whole level in the shadow pass.
 * - A second directional light for the far geometry: one more shadow map and four
 *   more draws a frame.
 * - This: the shadow is static, the sun is static, and the far ground already has
 *   82,657 vertices at about 25 m spacing, so a few hundred of them fall inside a
 *   shadow 393 m long and 215 m wide. Baking the term into a vertex colour costs
 *   one attribute, no draw, no texture and no fetch, and it is computed once at
 *   build from the same sun angle the light is given - so it cannot drift from
 *   the light it is standing in for.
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

/**
 * Whether the ray from a point, along the sun, enters a pyramid at all.
 *
 * Solved rather than marched. The solid is a square frustum - four side planes
 * and a top - so the ray is inside it over one interval of `t`, and the six
 * half-space constraints are six linear inequalities in `t` that intersect into
 * that interval. Marching was the first version and it does not survive the
 * measured sun: the light is at 1.93 degrees (the sky file's own disc, sampled by
 * `sampleSun`), so Khafre's shadow is 4,048 m long - `height / tan(elevation)` -
 * and 4 m steps over it would be 1,012 tests per vertex for 82,657 vertices.
 *
 * The side planes lean: at height `y` the half-width is `half + k * y`, with `k`
 * negative because the top is smaller than the base. Substituting `y = dy + t*sy`
 * turns each of the four side constraints into a linear one in `t`.
 */
type Span = readonly [number, number];

/** Narrow a `t` span by `a * t <= b`; null when the half-space is missed. */
const clipTo = (span: Span, a: number, b: number): Span | null => {
  if (Math.abs(a) < 1e-9) return b >= 0 ? span : null;
  const limit = b / a;
  return a > 0 ? [span[0], Math.min(span[1], limit)] : [Math.max(span[0], limit), span[1]];
};

export const rayHitsPyramid = (
  dx: number,
  dy: number,
  dz: number,
  spec: PyramidSpec,
  sx: number,
  sy: number,
  sz: number,
): boolean => {
  if (sy <= 0) return false;
  const half = spec.base / 2;
  const k = (half * spec.peak - half) / spec.height;
  let span: Span | null = [0, Infinity];
  // 0 <= dy + t*sy <= height
  span = clipTo(span, -sy, dy);
  if (span === null) return false;
  span = clipTo(span, sy, spec.height - dy);
  if (span === null) return false;
  // |dx + t*sx| <= half + k*(dy + t*sy), and the same in z.
  span = clipTo(span, sx - k * sy, half - dx + k * dy);
  if (span === null) return false;
  span = clipTo(span, -sx - k * sy, half + dx + k * dy);
  if (span === null) return false;
  span = clipTo(span, sz - k * sy, half - dz + k * dy);
  if (span === null) return false;
  span = clipTo(span, -sz - k * sy, half + dz + k * dy);
  if (span === null) return false;
  return span[1] >= span[0];
};

/**
 * How much of the sun a point on the far ground loses to the pyramids: 1 lit, 0 in
 * full shadow.
 *
 * The sun is the direction *toward* the light, so the ray is the way the light
 * came. A point under a pyramid's own footprint is inside the solid at t = 0 and
 * is shadowed, which is correct: that ground is the base.
 */
export const shadowTermAt = (
  x: number,
  y: number,
  z: number,
  placements: readonly PyramidPlacement[],
  sun: readonly [number, number, number],
): number => {
  const [sx, sy, sz] = sun;
  if (sy <= 0) return 1;
  for (const { spec, x: px, y: py, z: pz } of placements) {
    if (rayHitsPyramid(x - px, y - py, z - pz, spec, sx, sy, sz)) return 0;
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
