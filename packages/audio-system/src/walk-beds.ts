/**
 * Walk beds: the continuous sound of moving over a surface.
 *
 * A footstep one-shot marks a footfall; a walk bed is what is under you the
 * whole time you move, and it is what separates a living scene from a dead one.
 * The bed only plays while the player is actually stepping: it fades in on the
 * first footfall of a surface and fades out once the steps stop, so standing
 * still is silent.
 */
import type { AudioEventId, SurfaceType } from "@echo/shared-contracts";

/** Surfaces with a recorded walk loop. A surface with no loop simply has no bed. */
export const WALK_BEDS: Readonly<Partial<Record<SurfaceType, AudioEventId>>> = {
  // Sand and stone are most of the level, and leaving them out is why footsteps
  // read as clicks in a vacuum rather than as walking.
  sand: "audio.surface.sand_walk" as AudioEventId,
  stone: "audio.surface.stone_walk" as AudioEventId,
  rubble: "audio.surface.rubble_walk" as AudioEventId,
  debris: "audio.surface.debris_walk" as AudioEventId,
  gravel: "audio.surface.gravel_walk" as AudioEventId,
  wood: "audio.surface.wood_metal_walk" as AudioEventId,
  metal: "audio.surface.wood_metal_walk" as AudioEventId,
};

/** How long the bed takes to come up, and how long it holds after the last step. */
export const WALK_BED_FADE_SECONDS = 0.35;
export const WALK_BED_HOLD_SECONDS = 0.7;

export const walkBedFor = (surface: SurfaceType): AudioEventId | undefined => WALK_BEDS[surface];

/**
 * Long beds that get a second voice half a loop later.
 *
 * A 23-29 s loop is audible as a repeat for anyone who stands still for a
 * minute. A second copy of the same bed, started at the halfway point and 6 dB
 * down, turns that repeat into a texture without adding a file.
 */
export const OFFSET_BED_EVENTS: ReadonlySet<string> = new Set([
  "audio.ambience.wind_open",
  "audio.ambience.wind_strong",
  "audio.ambience.sand_wind",
]);

/** How far down the second copy sits, in dB. */
export const OFFSET_BED_GAIN_DB = -6;

export const offsetVoicesFor = (eventId: string): number => (OFFSET_BED_EVENTS.has(eventId) ? 2 : 1);

/**
 * Where a decoded loop actually starts and ends.
 *
 * A codec adds padding: Opus in WebM carries a pre-skip and end padding, and a
 * Vorbis or WAV file may carry a few milliseconds of room before the first
 * transient. Looping the decoded buffer as-is wraps silence into audio, which a
 * player hears as a click once per loop. This finds the audio inside the buffer
 * so the loop can wrap audio into audio.
 *
 * Only the edges are considered, and only up to a cap, so a recording that is
 * genuinely quiet at the start keeps its room tone.
 */
export interface LoopTrim {
  /** First sample that carries audio. */
  readonly start: number;
  /** One past the last sample that carries audio. */
  readonly end: number;
  readonly total: number;
  readonly trimmedStartSamples: number;
  readonly trimmedEndSamples: number;
}

export interface LoopTrimOptions {
  /** Below this, a sample counts as silence. -54 dBFS is under any real room tone. */
  readonly silenceDbfs?: number;
  /** Never trim more than this from either edge, in seconds. */
  readonly maxTrimSeconds?: number;
  /** Never remove more than this fraction of the file, so a bad measurement cannot delete it. */
  readonly maxTrimFraction?: number;
  /** The buffer's rate, for the seconds cap. */
  readonly sampleRate?: number;
}

export const DEFAULT_LOOP_TRIM = {
  silenceDbfs: -54,
  maxTrimSeconds: 0.2,
  maxTrimFraction: 0.1,
  sampleRate: 48000,
} as const;

/** Returns the range of samples that carries audio, clamped by the options. */
export const loopTrimRange = (samples: Float32Array, options: LoopTrimOptions = {}): LoopTrim => {
  const silenceDbfs = options.silenceDbfs ?? DEFAULT_LOOP_TRIM.silenceDbfs;
  const maxTrimSeconds = options.maxTrimSeconds ?? DEFAULT_LOOP_TRIM.maxTrimSeconds;
  const maxTrimFraction = options.maxTrimFraction ?? DEFAULT_LOOP_TRIM.maxTrimFraction;
  const sampleRate = options.sampleRate ?? DEFAULT_LOOP_TRIM.sampleRate;
  const threshold = Math.pow(10, silenceDbfs / 20);
  const total = samples.length;
  const untouched: LoopTrim = { start: 0, end: total, total, trimmedStartSamples: 0, trimmedEndSamples: 0 };
  if (total === 0) return untouched;

  let first = -1;
  for (let index = 0; index < total; index += 1) {
    if (Math.abs(samples[index] as number) > threshold) {
      first = index;
      break;
    }
  }
  let last = -1;
  for (let index = total - 1; index >= 0; index -= 1) {
    if (Math.abs(samples[index] as number) > threshold) {
      last = index;
      break;
    }
  }
  // A buffer that is silent throughout is left alone: trimming it would leave nothing.
  if (first < 0 || last < 0) return untouched;

  const cap = Math.max(0, Math.min(Math.floor(maxTrimSeconds * sampleRate), Math.floor(total * maxTrimFraction)));
  const start = Math.min(first, cap);
  const end = Math.max(last + 1, total - cap);
  return { start, end, total, trimmedStartSamples: start, trimmedEndSamples: total - end };
};

/** True when the trim would remove anything at all. */
export const trimIsWorthwhile = (trim: LoopTrim): boolean => trim.start > 0 || trim.end < trim.total;

/**
 * Folds the end of a loop into its head.
 *
 * Trimming padding is not enough on its own: a recording whose first and last
 * samples are both audio still jumps at the wrap, because the file ends where the
 * take ended and starts where it started. Folding the last `fadeSamples` into the
 * head makes the wrap continue the waveform instead of cutting it: the sample
 * after the new end is the one that followed the new start.
 *
 * The result is shorter than the input by the fade, which is the cost of a loop
 * that does not click.
 */
export const DEFAULT_LOOP_FADE_SECONDS = 1;

export const loopFadeSamples = (length: number, sampleRate: number, fadeSeconds = DEFAULT_LOOP_FADE_SECONDS): number =>
  Math.max(0, Math.min(Math.floor(fadeSeconds * sampleRate), Math.floor(length * 0.1)));

export const crossfadeLoopSamples = (samples: Float32Array, fadeSamples: number): Float32Array => {
  const fade = Math.min(fadeSamples, Math.floor(samples.length * 0.1));
  if (fade <= 0) return samples;
  const length = samples.length - fade;
  const out = new Float32Array(length);
  for (let index = 0; index < length; index += 1) {
    if (index < fade) {
      const head = index / fade;
      out[index] = (samples[index] as number) * head + (samples[length + index] as number) * (1 - head);
    } else {
      out[index] = samples[index] as number;
    }
  }
  return out;
};
