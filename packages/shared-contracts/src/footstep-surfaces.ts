/**
 * The surfaces a foot can land on: what each one sounds like, how it moves, and
 * how loud it is.
 *
 * It lives in the contracts rather than in the gameplay or the audio package
 * because both read it and neither depends on the other: the controller asks
 * how long a step is, the audio system asks which take and at what level, and a
 * second copy of the table on one side is how the two come to disagree.
 *
 * Three kinds of number sit here and they are labelled, because they are not
 * the same kind of thing:
 *
 * - `measured.durationMs` is the median walk take as the registry records it,
 *   which `audio:refresh` measures off the file. A test holds the row to it.
 * - `measured.centroidHz` and `measured.attackMs` were measured once by
 *   decoding every take and running an FFT (2026-12-31, the run that also found
 *   the gravel takes too long for their surface). They describe the recordings.
 * - `strideScale` and `levelDb` are corrections: the first is chosen cadence,
 *   the second is a measured level difference turned into a gain. See each
 *   field.
 */
export type FootstepSurfaceName = "sand" | "gravel" | "stone" | "wood" | "metal" | "rubble";

export interface FootstepSurfaceRow {
  /** The catalog event the surface plays. */
  readonly eventId: string;
  /** What the shipped walk takes measure, medians over the surface's takes. */
  readonly measured: {
    readonly durationMs: number;
    readonly centroidHz: number;
    readonly attackMs: number;
    /** RMS of the median walk take, in dBFS, measured from the file. */
    readonly rmsDb: number;
  };
  /**
   * Cadence relative to the gait's stride. CHOSEN.
   *
   * The recordings set the direction and nothing else: dull and long-bodied
   * reads as sand, bright and crisp as gravel, shortest and sharpest as metal,
   * and the cadence follows. What is not a choice is that the cadence differs
   * at all - the stride used to be 0.78 m on every surface, so the takes said
   * sand and gravel while the body said the same thing in both places.
   */
  readonly strideScale: number;
  /**
   * Level correction in dB, applied on top of the event's own gain. MEASURED.
   *
   * Each surface's walk takes were decoded and their RMS taken: the spread was
   * 13.3 dB, wood at -20.8 dBFS effective against gravel at -34.1, which is the
   * player hearing a change of loudness where they should hear a change of
   * material. The offsets pull every surface to a common -31.5 dBFS, the
   * quietest level all six can reach without a take's peak passing -0.5 dBFS:
   * the takes are peak-normalised, so a surface can be pulled down freely and
   * only gravel had room to be lifted (+2.4, its peak sat at -2.6).
   *
   * The correction is here rather than in the files because the files are
   * recordings and the balance is a mix decision: a re-recorded take inherits
   * the row and lands in the same place.
   */
  readonly levelDb: number;
}

export const FOOTSTEP_SURFACES: Readonly<Record<FootstepSurfaceName, FootstepSurfaceRow>> = {
  sand: { eventId: "audio.step.sand", measured: { durationMs: 299, centroidHz: 2544, attackMs: 60, rmsDb: -20.4 }, strideScale: 1.08, levelDb: -5.1 },
  gravel: { eventId: "audio.step.gravel", measured: { durationMs: 249, centroidHz: 4708, attackMs: 87, rmsDb: -28.1 }, strideScale: 0.95, levelDb: 2.4 },
  stone: { eventId: "audio.step.stone", measured: { durationMs: 257, centroidHz: 4957, attackMs: 3.9, rmsDb: -20.6 }, strideScale: 0.97, levelDb: -6.9 },
  wood: { eventId: "audio.step.wood", measured: { durationMs: 281, centroidHz: 2565, attackMs: 9.3, rmsDb: -16.8 }, strideScale: 1.02, levelDb: -10.7 },
  metal: { eventId: "audio.step.metal", measured: { durationMs: 176, centroidHz: 2592, attackMs: 1.6, rmsDb: -22.4 }, strideScale: 0.93, levelDb: -4.1 },
  rubble: { eventId: "audio.step.rubble", measured: { durationMs: 290, centroidHz: 2390, attackMs: 22.8, rmsDb: -19.0 }, strideScale: 1.05, levelDb: -2.5 },
};

/**
 * The speed at which the run takes take over, in metres per second.
 *
 * Derived, not typed: the audio system switches gait at RUN_NOISE against a
 * noise of speed / 4.4, so 0.75 of that is 3.3 m/s. A walk is 2.6 and a jog is
 * 4.4, so the switch sits between them with room on both sides - the failure it
 * prevents is a walking player being served a running footfall.
 */
export const RUN_TAKE_SPEED = 0.75 * 4.4;

/** The row for a surface, or a throw: a surface with no row has no sound. */
export const footstepSurfaceRow = (surface: string): FootstepSurfaceRow => {
  const row = FOOTSTEP_SURFACES[surface as FootstepSurfaceName];
  if (row === undefined) throw new Error(`no footstep surface row for "${surface}"`);
  return row;
};
