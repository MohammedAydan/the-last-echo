/**
 * Audio bus layout (plan section 6.8). Voice, ambience, SFX and music are
 * separate buses so the dynamic-range presets can rebalance them independently.
 * The bus list is part of the audio contract, so it lives in shared-contracts.
 */
import { AUDIO_BUSES, type AudioBus } from "@echo/shared-contracts";

export { AUDIO_BUSES, type AudioBus };

export const DYNAMIC_RANGE_PRESETS = ["headphones", "speakers", "night"] as const;
export type DynamicRangePreset = (typeof DYNAMIC_RANGE_PRESETS)[number];

export interface BusGain {
  readonly bus: AudioBus;
  /** Linear gain, 0..1. */
  readonly gain: number;
}

export interface MixProfile {
  readonly preset: DynamicRangePreset;
  readonly gains: readonly BusGain[];
  /** Ceiling for the master limiter, in dBFS (negative). */
  readonly limiterCeilingDb: number;
}

/** Conservative defaults; the audio agent replaces them after a real mix pass. */
export const DEFAULT_MIX_PROFILES: Readonly<Record<DynamicRangePreset, MixProfile>> = {
  headphones: {
    preset: "headphones",
    gains: [
      { bus: "voice", gain: 1 },
      { bus: "ambience", gain: 0.8 },
      { bus: "sfx", gain: 0.9 },
      { bus: "music", gain: 0.7 },
    ],
    limiterCeilingDb: -1,
  },
  speakers: {
    preset: "speakers",
    gains: [
      { bus: "voice", gain: 1 },
      { bus: "ambience", gain: 0.7 },
      { bus: "sfx", gain: 0.85 },
      { bus: "music", gain: 0.6 },
    ],
    limiterCeilingDb: -1,
  },
  night: {
    preset: "night",
    gains: [
      { bus: "voice", gain: 1 },
      { bus: "ambience", gain: 0.5 },
      { bus: "sfx", gain: 0.6 },
      { bus: "music", gain: 0.4 },
    ],
    limiterCeilingDb: -3,
  },
};
