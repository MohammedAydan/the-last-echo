/**
 * Cloth whose UVs are coarser than the swatch it was scanned from.
 *
 * `metresPerTile` is measured off the GLB: the area of the panels that bind the
 * material divided by the area of their UV islands, so it is how much real
 * surface one repeat of the scan covers on that mesh. The multiplier applied at
 * load is the ratio of that to {@link CLOTH_SWATCH_METRES} and nothing else, so
 * the next person can re-measure the asset instead of trusting a constant.
 *
 * It is per asset and per material, never per material alone. The same
 * `mat.fabric.canvas_01` sits on the sandbags at a UV density the cloth agent
 * measured separately and tuned to 0.4, so a tiling change on the material
 * itself would fix the tent and break every bag in the level: a value applied to
 * the group when it belonged to the piece.
 */

/** The swatch the hessian canvas scan was cut from, in metres. A scan is a
 * photograph of a piece of cloth of a known size, and that size is what makes
 * its thread count a physical fact rather than a look. */
export const CLOTH_SWATCH_METRES = 0.269;

export interface ClothUvScale {
  readonly asset: string;
  readonly material: string;
  readonly metresPerTile: number;
}

export const CLOTH_UV_SCALE: readonly ClothUvScale[] = [
  // 0.541 / 0.269 = 2.0. One repeat covers half a metre of tent, twice the swatch,
  // so the yarns render at 2.2 x 3.1 mm instead of 1.1 x 1.6.
  { asset: "prop.tent.bell", material: "mat.fabric.canvas_01", metresPerTile: 0.541 },
  // 1.125 / 0.269 = 4.2, the worst surface in the level and the one a player
  // stands inside: the lining's UVs are five times coarser than the swatch.
  { asset: "prop.tent.bell", material: "mat.fabric.canvas_lining", metresPerTile: 1.125 },
  // The safari carries the same two materials and the same coarseness - its
  // canvas at 1.228 m per repeat and its lining at 1.251 - and had no row at
  // all. It has no instances in the field base today, so nothing renders it
  // wrong; a table that fixes one tent and not the other is how the next person
  // inherits the surprise. Measured the same way as the bell's, over every
  // primitive that binds the material.
  { asset: "prop.tent.safari", material: "mat.fabric.canvas_01", metresPerTile: 1.228 },
  { asset: "prop.tent.safari", material: "mat.fabric.canvas_lining", metresPerTile: 1.251 }
];

/**
 * Every scale that applies to one material of one asset, as multipliers on the
 * material's tiling.
 *
 * This returns an array, not the first match. It used to be a `find` on the
 * asset followed by a prefix match on the material, which can only ever serve
 * one row per asset: the bell's lining row sat behind the bell's canvas row and
 * was never reached, so the lining rendered at 1.125 m per repeat while the
 * canvas rendered at 0.269. A table is not applied because it is written; it is
 * applied because the lookup can reach every row, and `cloth-scale.test.ts`
 * pins that rather than the numbers.
 *
 * The material match is a prefix because the loader appends a suffix to some
 * material variants.
 */
export const clothUvScalesFor = (asset: string, material: string): number[] =>
  CLOTH_UV_SCALE.filter((entry) => entry.asset === asset && material.startsWith(entry.material)).map(
    (entry) => entry.metresPerTile / CLOTH_SWATCH_METRES
  );
