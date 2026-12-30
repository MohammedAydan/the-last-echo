/**
 * Quarry benches: the terraces a worked limestone edge is left in.
 *
 * A quarry is not a slope and it is not a cliff. It is a stack of level treads
 * separated by near-vertical risers, cut where the stone was taken off in
 * courses, and the treads are wide enough to walk and to stand a barrow on. That
 * shape is what makes a worked edge readable at twenty metres, and it is the
 * shape this level has none of: its relief is fractal noise of about five metres
 * wavelength and 82 cm total depth, measured correlation 0.30 at 5 m and nothing
 * at 20 m, so the ground has no landform for a rock surface to be exposed on.
 *
 * The bench is described by the numbers a quarry face is described by - riser,
 * tread, and which way it steps down - and the run is placed by a rectangle. It
 * is a field, applied by `createRelief`, so the ground, the props and the rock
 * mask all read one surface and a bench cannot drift from the terrain around it.
 */

/** A stack of treads inside a rectangle, stepping down in one direction. */
export interface BenchRun {
  /** Where the run is, in world metres. */
  readonly x0: number;
  readonly x1: number;
  readonly z0: number;
  readonly z1: number;
  /** Which way the ground steps down. */
  readonly down: "+x" | "-x" | "+z" | "-z";
  /** Height of the highest tread, at the run's high edge. */
  readonly top: number;
  /** Metres per riser: 0.8 to 2.5 in a worked quarry. */
  readonly riser: number;
  /** Metres per tread: 3 to 6 in a worked quarry, enough to walk and to work. */
  readonly tread: number;
  /** How many treads before the run stops stepping. */
  readonly count: number;
}

/** The height a run puts the ground at, or `null` where the run does not reach. */
export const benchHeight = (run: BenchRun, x: number, z: number): number | null => {
  if (x < run.x0 || x > run.x1 || z < run.z0 || z > run.z1) return null;
  const along =
    run.down === "+x" ? x - run.x0 : run.down === "-x" ? run.x1 - x : run.down === "+z" ? z - run.z0 : run.z1 - z;
  const step = Math.min(run.count, Math.floor(along / run.tread));
  return run.top - run.riser * step;
};

/** The height the benches put the ground at, or `null` where none of them reach. */
export const createBenches =
  (runs: readonly BenchRun[]) =>
  (x: number, z: number): number | null => {
    for (const run of runs) {
      const height = benchHeight(run, x, z);
      if (height !== null) return height;
    }
    return null;
  };

/** How many risers a run has, for a report rather than for the field. */
export const benchRisers = (run: BenchRun): number => run.count;
