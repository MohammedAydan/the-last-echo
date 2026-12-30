/**
 * Cloth whose UVs are coarser than the swatch it was scanned from.
 *
 * The table is data, and it has to behave like data: one asset can carry two
 * materials with different UV densities, and both have to be reachable. It used
 * to be read with `find`, which returns the FIRST row for an asset, so
 * `prop.tent.bell` only ever reached its canvas row and the lining row was dead -
 * and moving the lining above the canvas would have made the canvas dead instead,
 * silently, with no error either way. `clothScalesFor` returns every matching row
 * and the caller applies each one.
 *
 * The reachability test lives in `cloth-scale.test.ts`. It is a reachability test
 * rather than a numbers test on purpose: every number in this table is right, so a
 * numbers test would pass on a table whose rows could never be applied.
 */

/** The swatch the hessian canvas scan was cut from, in metres. */
export const CLOTH_SWATCH_METRES = 0.269;

export interface ClothScale {
  /** The asset the cloth belongs to, as the level manifest names it. */
  readonly asset: string;
  /** The material name prefix the loader gives the pieces of that asset. */
  readonly material: string;
  /** Real surface one repeat of the scan covers on that mesh, in metres. */
  readonly metresPerTile: number;
  /**
   * A chroma correction for this material alone, applied to its albedo.
   *
   * Optional and per row, because it is a statement about one scan: the tent
   * canvas reads pale grey under a warm low sun and a tone curve that compresses
   * chroma, and the fix is chroma at constant luminance. It is not a property of
   * cloth in general, and applying it to the lining because the lining shares an
   * asset would be a second, unmeasured change to a surface nobody has looked at.
   */
  readonly tint?: readonly [number, number, number];
}

export const CLOTH_UV_SCALE: readonly ClothScale[] = [
  // 0.541 / 0.269 = 2.0. One repeat covers half a metre of tent, twice the swatch,
  // so the yarns render at 2.2 x 3.1 mm instead of 1.1 x 1.6.
  //
  // The tint: the scan averages sRGB (0.550, 0.474, 0.351), a hue of 37 degrees at
  // a saturation of 0.36, and in the composed frame the tent renders at (0.532,
  // 0.463, 0.371) - essentially its albedo, with no specular wash to blame. Under
  // a warm low sun and a tone curve that compresses chroma, a 0.36 saturation
  // lands at 0.30 and reads neutral. Blue down 20% and red up 8% takes the albedo
  // to (0.594, 0.474, 0.281): saturation 0.53, hue 35 degrees, luminance 0.205
  // against the scan's 0.1995. The same mid-value cloth, no longer grey.
  { asset: "prop.tent.bell", material: "mat.fabric.canvas_01", metresPerTile: 0.541, tint: [1.08, 1.0, 0.8] },
  // 1.125 / 0.269 = 4.2, the worst surface in the level and the one a player
  // stands inside: the lining's UVs are five times coarser than the swatch.
  // No tint: nobody has measured the lining's chroma, and it is a different scan.
  { asset: "prop.tent.bell", material: "mat.fabric.canvas_lining", metresPerTile: 1.125 },
];

/** Every row that applies to one asset. All of them, in table order. */
export const clothScalesFor = (asset: string, rows: readonly ClothScale[] = CLOTH_UV_SCALE): readonly ClothScale[] =>
  rows.filter((row) => row.asset === asset);

/**
 * The rows a material name cannot reach, because another row for the same asset
 * matches a prefix of it first.
 *
 * Empty is the only healthy answer. A `find` lookup hides this; a `filter`
 * lookup makes it harmless, but a row shadowed by a broader sibling still means
 * the table is describing two materials with one name and should be split.
 */
export const clothRowsShadowed = (rows: readonly ClothScale[] = CLOTH_UV_SCALE): readonly string[] =>
  rows
    .filter((row) =>
      rows.some(
        (other) =>
          other !== row &&
          other.asset === row.asset &&
          other.material.length < row.material.length &&
          row.material.startsWith(other.material),
      ),
    )
    .map((row) => `${row.asset}/${row.material}`);
