/**
 * A memo for a height field that does not move.
 *
 * `createRelief` is the whole chain: two warp fbm calls, the 96-frequency field
 * at four octaves, three landform octaves, then whatever a caller adds on top.
 * That is about fourteen value-noise evaluations, each four hashes, each a
 * `Math.sin`. The clipmap asks for it once per vertex, and the finest level has
 * 17,408 of them, so one rebuild measured 40 ms with 30 of it in this call.
 *
 * The ground is static, so the answer at a place never changes. Every clipmap
 * level's vertices sit on a multiple of the finest cell - the cells are
 * 0.15 x 2^k and each level's snap is a multiple of its own cell - so one memo
 * keyed on the 0.15 m grid serves every level. When the viewer crosses one cell
 * the new grid shares all but one column and one row with the old one, so the
 * second rebuild of a level is almost all hits: walking costs the new edge, not
 * the whole level.
 *
 * The map is capped rather than unbounded. Clearing it costs one cold rebuild,
 * which is what every rebuild costs without it.
 */
export const HEIGHT_QUANTUM = 0.15;
const LIMIT = 400_000;
const HALF = 524_288;

export interface HeightCache {
  readonly at: (x: number, z: number) => number;
  /** How many answers are held, for a report rather than for the render. */
  readonly size: () => number;
}

export const createHeightCache = (height: (x: number, z: number) => number): HeightCache => {
  const cells = new Map<number, number>();
  return {
    at: (x: number, z: number): number => {
      const key = (Math.round(x / HEIGHT_QUANTUM) + HALF) * 1_048_576 + (Math.round(z / HEIGHT_QUANTUM) + HALF);
      const hit = cells.get(key);
      if (hit !== undefined) return hit;
      const value = height(x, z);
      if (cells.size >= LIMIT) cells.clear();
      cells.set(key, value);
      return value;
    },
    size: () => cells.size,
  };
};
