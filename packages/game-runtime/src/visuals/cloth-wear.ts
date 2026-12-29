/**
 * What a cloth surface has been through, as a per-vertex tint.
 *
 * At ten metres a 1 mm thread is under a pixel, so the weave cannot carry a
 * canopy: what tells the eye it is canvas is that the cloth is not one flat
 * value. This is where that variation comes from, and every term has a cause
 * that can be argued with rather than a noise field that can only be admired:
 *
 * 1. Dust settles on what faces up, so the roof's top is dusty and its shaded
 *    face is not.
 * 2. Water and wind run down the fall line, so the streaks follow the folds
 *    instead of crossing them, and they gather where the cloth flattens at the
 *    hem.
 * 3. Hands and ropes touch the hem and the tie points, and nowhere else.
 * 4. The sun bleaches what it faces and leaves the underside its own colour.
 * 5. A crease is darker because it occludes: with no cast shadows in the build,
 *    occlusion is the only thing that makes a fold read as a fold.
 *
 * The sun is read from `site.ts` and nowhere else. The light is being re-derived
 * while the shadow path is fixed, so a bleach term with its own copy of the sun
 * would become silently wrong the moment that lands.
 */
import type { Point } from "./mesh.js";
import { sunDirection } from "./site.js";

const clamp01 = (value: number): number => (value < 0 ? 0 : value > 1 ? 1 : value);

/** Everything the wear function needs, all of it from the surface itself. */
export interface ClothPoint {
  readonly normal: Point;
  /** Metres to the nearest free edge: the hem. */
  readonly hemDistance: number;
  /** Metres to the nearest point the cloth is tied at. */
  readonly tieDistance: number;
  /** Metres this point hangs below the ridge or the tie line. */
  readonly ridgeDrop: number;
  /** Metres of drop per metre along the fall line. */
  readonly slope: number;
  /** 0 where the surface faces open sky, 1 in the bottom of a crease. */
  readonly occlusion: number;
}

/**
 * How deep a point sits in a hollow, from the Laplacian of the height field.
 *
 * A fold in a roof is a hollow, and a hollow has a positive Laplacian. This is
 * the cheapest honest occlusion there is: it needs the surface function the
 * builder already has and nothing else.
 */
export const creaseOcclusion = (
  surface: (x: number, z: number) => number,
  x: number,
  z: number,
  epsilon = 0.06,
): number => {
  const centre = surface(x, z);
  const laplacian =
    (surface(x + epsilon, z) + surface(x - epsilon, z) + surface(x, z + epsilon) + surface(x, z - epsilon) - 4 * centre) /
    (epsilon * epsilon);
  return clamp01(laplacian * 0.35);
};

/** Steepness of the fall line: metres of drop per metre travelled. */
export const fallLine = (surface: (x: number, z: number) => number, x: number, z: number, epsilon = 0.06): number => {
  const dx = (surface(x + epsilon, z) - surface(x - epsilon, z)) / (2 * epsilon);
  const dz = (surface(x, z + epsilon) - surface(x, z - epsilon)) / (2 * epsilon);
  return Math.hypot(dx, dz);
};

/** The tint multiplier for one cloth vertex. Three components, around 1. */
export const clothWear = (
  point: ClothPoint,
  sun: readonly [number, number, number] = sunDirection(),
): [number, number, number] => {
  const [nx, ny, nz] = point.normal;

  // 1. Dust settles on what faces up.
  const dust = clamp01(ny);

  // 2. Wash runs down the fall line and gathers where the cloth flattens at the
  //    hem. Steep, high and near the hem is where a stain is.
  const wash = clamp01(point.ridgeDrop / 0.6) * clamp01(point.slope / 0.5) * (1 - clamp01(point.hemDistance / 0.5));

  // 3. Hands and rope: the hem, and the ties.
  const handling = clamp01(1 - point.hemDistance / 0.15) * 0.6 + clamp01(1 - point.tieDistance / 0.3) * 0.4;

  // 4. The sun bleaches what it faces.
  const sunFacing = clamp01(nx * sun[0] + ny * sun[1] + nz * sun[2]);

  // 5. A crease occludes.
  const crease = clamp01(point.occlusion);

  const shade = (1 - 0.1 * wash) * (1 - 0.12 * handling) * (1 + 0.12 * sunFacing) * (1 - 0.3 * crease);

  // Dust is pale, slightly warm and slightly desaturated: it lifts the albedo
  // and takes the blue out of it rather than greying it.
  const dustMix = dust * 0.6;
  const r = shade * (1 - dustMix) + shade * 1.07 * dustMix;
  const g = shade * (1 - dustMix) + shade * 1.035 * dustMix;
  const b = shade * (1 - dustMix) + shade * 0.95 * dustMix;
  const limit = (value: number): number => (value < 0.45 ? 0.45 : value > 1.3 ? 1.3 : value);
  return [limit(r), limit(g), limit(b)];
};
