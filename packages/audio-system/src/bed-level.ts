/**
 * What a bed is worth, measured, and the line it may not cross.
 *
 * A bed is several recordings started at different times, so its level is not
 * the level of any one of them: uncorrelated sources add in power, and a layer
 * that runs a second offset voice contributes twice. This file turns the levels
 * of the files into the one number that matters - what the bed measures where
 * the player hears it, after the zone weight and the bus gain - so the mix can
 * be held to a line instead of to an opinion.
 *
 * The line is the footstep. A bed at the level of a footstep is a bed that eats
 * it: the step stops being what tells you your own foot landed.
 */
import { gainToDb } from "./attenuation.js";
import { OFFSET_BED_GAIN_DB, offsetVoicesFor } from "./walk-beds.js";

/**
 * How far under a footstep every bed has to sit, in dB.
 *
 * Six dB is a little over half the loudness, which is the point where a step is
 * clearly the thing you are listening to rather than one voice in a wash.
 */
export const BED_STEP_MARGIN_DB = 6;

/** Room for rounding in the measured correction, so it cannot eat the margin. */
export const BED_HEADROOM_DB = 0.5;

/**
 * The loudest a bed may measure, given the level a footstep sits at.
 *
 * Both are measured at the same place - the master bus, after the bus gains and
 * the zone weight - because a margin between two numbers taken at different
 * points in the graph is a number about the graph, not about what is heard.
 */
export const bedCeilingDbfs = (footstepLevelDbfs: number): number =>
  footstepLevelDbfs - BED_STEP_MARGIN_DB - BED_HEADROOM_DB;

/**
 * Uncorrelated sources add in power, not in amplitude.
 *
 * Recordings started at different times have no fixed phase relationship, so
 * their sum is the power sum. This is the only honest way to know what a bed is
 * worth from the levels of its layers.
 */
export const powerSumDb = (levelsDb: readonly number[]): number => {
  const total = levelsDb.reduce((sum, level) => sum + Math.pow(10, level / 10), 0);
  return 10 * Math.log10(total || 1e-24);
};

/** One layer of a bed, with the numbers that decide how loud it is. */
export interface BedLayerLevel {
  readonly eventId: string;
  /** RMS of the shipped file the layer plays, measured from the file. */
  readonly rmsDb: number;
  /** The profile's own trim for this layer. */
  readonly layerGainDb: number;
  /** The measured correction written into the registry for that asset. */
  readonly assetGainDb?: number;
}

export interface BedLevelOptions {
  readonly trimDb: number;
  /** The zone's own weight factor, applied before the bus. */
  readonly weightGain: number;
  /** The ambience bus gain of the preset the budget is held to. */
  readonly busGain: number;
}

/**
 * What a profile's bed measures at the master bus, from its layers' files.
 *
 * A layer that runs two offset voices contributes both copies: the second one is
 * half a loop later and OFFSET_BED_GAIN_DB down, and leaving it out of the sum
 * would understate the bed by exactly the amount that matters here.
 */
export const bedLevelDb = (layers: readonly BedLayerLevel[], options: BedLevelOptions): number => {
  const levels: number[] = [];
  for (const layer of layers) {
    const base = layer.rmsDb + layer.layerGainDb + (layer.assetGainDb ?? 0);
    const voices = offsetVoicesFor(layer.eventId);
    for (let voice = 0; voice < voices; voice += 1) {
      levels.push(base + (voice === 0 ? 0 : OFFSET_BED_GAIN_DB));
    }
  }
  if (levels.length === 0) return Number.NEGATIVE_INFINITY;
  return powerSumDb(levels) + options.trimDb + gainToDb(options.weightGain) + gainToDb(options.busGain);
};
