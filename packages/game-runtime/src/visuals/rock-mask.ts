/**
 * Where the plateau's limestone is bare, and where the sand still covers it.
 *
 * The Giza plateau is not a sand sheet. It is exposed limestone with a thin
 * cover of sand and debris in the hollows, cut by quarries, and its edge is a
 * rock cliff. The level drew none of that: `surfaceAt` returned the sand set
 * everywhere except within six metres of a cut, so the walking surface was
 * 100 percent sand over a field whose relief is 82 cm deep across 800 m and
 * whose steepest slope is 18 degrees. Rock has to be exposed by shape, and there
 * was no shape to expose it.
 *
 * So the mask is derived from the ground rather than painted on it:
 *
 *   - **steep ground sheds its cover.** Above about five degrees the sand is
 *     thin enough that the rock shows through, and above ten it is bare.
 *   - **high ground sheds it too.** More than a quarter of a metre above the
 *     sheet, what is left is a crest and crests are rock.
 *   - **the rim is a cliff.** Within ten metres of the world edge the plateau is
 *     its own exposed face, which is what a person standing on it sees as the
 *     horizon.
 *
 * Derived, not authored, and that is the point: when the relief gains quarry
 * benches, the mask follows them with no second edit, because it is a function
 * of the same field the benches are cut into. A mask written as a texture would
 * have to be redrawn every time the ground moved, and would be wrong in the gap
 * between the two.
 *
 * The numbers are measured against the field it is applied to, by
 * `rock-mask.test.ts`, and they are smaller than the ones this rule was chosen
 * on: that estimate was read off the shipped far mesh, whose vertices are metres
 * apart, and this reads the field the clipmap actually draws, whose correlation
 * length is about three metres. Measured here: 33.5 percent of the plateau by the
 * point rule, 28.1 percent when a slab is decided by the share of its area.
 *
 * The honest consequence: on this relief the rule finds rock along the rim and
 * little else, because the plateau has no landform for it to find. The relief is
 * fractal noise of about five metres wavelength and 82 cm total depth - measured
 * correlation 0.30 at 5 m, 0.13 at 10 m, nothing at 20 m - so its steep cells are
 * filaments a metre wide, and rock patch sizes come out at a median of 1 square
 * metre. Rock has to be exposed by shape, and this ground has no shape until the
 * quarry benches are cut into it. The mask is derived from the field precisely so
 * that it follows them when they are.
 */
import { createRelief, type Bounds, type Cut } from "@echo/terrain";

export interface RockMaskOptions {
  readonly bounds: Bounds;
  /** The plateau's own relief, cuts included. The mask reads its gradient. */
  readonly relief: (x: number, z: number) => number;
  /** Metres from the world edge that are bare rock whatever the slope. */
  readonly rimMetres?: number;
  /** Degrees of slope above which the sand has shed. */
  readonly slopeDegrees?: number;
  /** Metres above the surrounding sheet that count as a crest. */
  readonly liftMetres?: number;
  /** Metres per sample of the grid the mask is baked on. */
  readonly step?: number;
}

export interface RockMask {
  /** True where the limestone is bare. Nearest-sample, on the baked grid. */
  readonly at: (x: number, z: number) => boolean;
  /** The fraction of the plateau the mask marks as rock, for the report. */
  readonly coverage: number;
  /**
   * The fraction of a square window that the rule marks as rock.
   *
   * The ground is drawn one surface per slab of `DEFAULT_GROUND_GRID.size`
   * (16 m), so a rule applied point by point scatters single slabs of rock
   * through the sand: measured on this relief, centre-point sampling gives 154
   * rock slabs of 399 with 12 of them isolated, which reads as noise rather than
   * as ground. Deciding a slab by the share of its area the rule covers gives
   * coherent regions and no isolated slab at all.
   */
  readonly fractionAt: (x: number, z: number, windowMetres: number) => number;
}

export const ROCK_RIM_METRES = 10;
export const ROCK_SLOPE_DEGREES = 5;
export const ROCK_LIFT_METRES = 0.25;
/** The window a slab is judged over: one slab of the ground grid. */
export const ROCK_SLAB_METRES = 16;

/**
 * Bakes the mask once, on a grid, rather than asking the relief four times per
 * clipmap cell.
 *
 * The clipmap rebuilds whenever the viewer crosses a cell boundary, which at the
 * innermost level is every 0.15 m of walking; four extra relief evaluations per
 * cell at that rate is a cost the frame pays and the mask does not need to. The
 * ground does not move between frames, so the mask is built with the scene.
 */
export const createRockMask = (options: RockMaskOptions): RockMask => {
  const { bounds, relief } = options;
  const rimMetres = options.rimMetres ?? ROCK_RIM_METRES;
  const slopeDegrees = options.slopeDegrees ?? ROCK_SLOPE_DEGREES;
  const liftMetres = options.liftMetres ?? ROCK_LIFT_METRES;
  const step = options.step ?? 1;
  const halfX = bounds.x / 2;
  const halfZ = bounds.z / 2;
  const columns = Math.max(2, Math.round(bounds.x / step));
  const rows = Math.max(2, Math.round(bounds.z / step));
  const tan = Math.tan((slopeDegrees * Math.PI) / 180);
  const cells = new Uint8Array(columns * rows);
  let rock = 0;
  for (let j = 0; j < rows; j += 1) {
    const z = -halfZ + (j + 0.5) * (bounds.z / rows);
    for (let i = 0; i < columns; i += 1) {
      const x = -halfX + (i + 0.5) * (bounds.x / columns);
      const edge = Math.min(halfX - Math.abs(x), halfZ - Math.abs(z));
      if (edge < rimMetres) {
        cells[j * columns + i] = 1;
        rock += 1;
        continue;
      }
      const h = relief(x, z);
      const dx = (relief(x + step, z) - relief(x - step, z)) / (2 * step);
      const dz = (relief(x, z + step) - relief(x, z - step)) / (2 * step);
      if (Math.hypot(dx, dz) > tan || h > liftMetres) {
        cells[j * columns + i] = 1;
        rock += 1;
      }
    }
  }
  const coverage = rock / cells.length;
  const cellX = bounds.x / columns;
  const cellZ = bounds.z / rows;
  // One integral image, so a window mean is four lookups instead of one per
  // cell in the window.
  const stride = columns + 1;
  const sums = new Float64Array(stride * (rows + 1));
  for (let j = 0; j < rows; j += 1) {
    let row = 0;
    for (let i = 0; i < columns; i += 1) {
      row += cells[j * columns + i] as number;
      sums[(j + 1) * stride + (i + 1)] = (sums[j * stride + (i + 1)] as number) + row;
    }
  }
  const at = (x: number, z: number): boolean => {
    const i = Math.min(columns - 1, Math.max(0, Math.floor(((x + halfX) / bounds.x) * columns)));
    const j = Math.min(rows - 1, Math.max(0, Math.floor(((z + halfZ) / bounds.z) * rows)));
    return cells[j * columns + i] === 1;
  };
  const fractionAt = (x: number, z: number, windowMetres: number): number => {
    const half = windowMetres / 2;
    const i0 = Math.max(0, Math.floor((x - half + halfX) / cellX));
    const i1 = Math.min(columns, Math.ceil((x + half + halfX) / cellX));
    const j0 = Math.max(0, Math.floor((z - half + halfZ) / cellZ));
    const j1 = Math.min(rows, Math.ceil((z + half + halfZ) / cellZ));
    if (i1 <= i0 || j1 <= j0) return 0;
    const sum =
      (sums[j1 * stride + i1] as number) -
      (sums[j0 * stride + i1] as number) -
      (sums[j1 * stride + i0] as number) +
      (sums[j0 * stride + i0] as number);
    return sum / ((i1 - i0) * (j1 - j0));
  };
  return { at, fractionAt, coverage };
};

/** Exported so a test can bake a mask against a relief it made itself. */
export const reliefFor = (bounds: Bounds, cuts: readonly Cut[]): ((x: number, z: number) => number) =>
  createRelief({ bounds, cuts });
