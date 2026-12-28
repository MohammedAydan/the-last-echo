/**
 * The recorder: the game's core mechanic (story bible 5.1), as a pure state
 * machine. It owns no DOM, no audio graph and no threat knowledge: it captures,
 * measures, keeps a small clip list, and emits noise events. The runtime feeds
 * it levels from the live microphone path and plays what it returns.
 *
 * States: idle → arming → recording → captured → (playing → captured).
 */
import type { RecordingId, StoryEvent, Vec3 } from "@echo/shared-contracts";

export type RecorderState = "idle" | "arming" | "recording" | "captured" | "playing";
export type RecorderFilter = "low" | "mid" | "high";

export const RECORDER_FILTERS: readonly RecorderFilter[] = ["low", "mid", "high"];
export const DEFAULT_CAPTURE_SECONDS = 4;
export const DEFAULT_ARM_SECONDS = 0.35;
export const DEFAULT_MAX_CLIPS = 4;
/** A take shorter than this is a fumble, not a recording. */
export const MINIMUM_CLIP_SECONDS = 0.5;

/** One frame of what the microphone hears. */
export interface CaptureSample {
  /** Peak level of this frame, 0..1. */
  readonly level: number;
  readonly low: number;
  readonly mid: number;
  readonly high: number;
  /** Measured delay of the room's reflection, when the space has one. */
  readonly echoDelayMs: number | null;
}

export interface ClipBands {
  readonly low: number;
  readonly mid: number;
  readonly high: number;
}

export interface RecorderClip {
  readonly id: RecordingId;
  readonly durationSeconds: number;
  readonly peak: number;
  readonly rms: number;
  readonly bands: ClipBands;
  readonly echoDelayMs: number | null;
  readonly position: Vec3;
  readonly filter: RecorderFilter;
  readonly capturedAtSeconds: number;
}

export type RecorderNoiseKind = "recorder" | "voice";

/** What the threat system hears. Kinds match the Listener director exactly. */
export interface RecorderNoise {
  readonly kind: RecorderNoiseKind;
  readonly intensity: number;
  readonly position: Vec3;
  readonly decoy: boolean;
  readonly reason: "record_start" | "record_stop" | "playback";
}

export interface RecorderCue {
  readonly event: "audio.recorder.arm" | "audio.recorder.click" | "audio.recorder.filter" | "audio.recorder.play";
}

export interface PlaybackRequest {
  readonly clipId: RecordingId;
  readonly position: Vec3;
  readonly filter: RecorderFilter;
  readonly durationSeconds: number;
}

export interface RecorderHooks {
  readonly onClip?: (clip: RecorderClip) => void;
  readonly onNoise?: (noise: RecorderNoise) => void;
  readonly onCue?: (cue: RecorderCue) => void;
  readonly onState?: (state: RecorderState) => void;
  /** Narrative events, for the story store to apply through its one write path. */
  readonly onStoryEvents?: (events: readonly StoryEvent[]) => void;
}

export interface RecorderOptions {
  readonly clock: () => number;
  readonly position: () => Vec3;
  readonly hooks?: RecorderHooks;
  readonly captureSeconds?: number;
  readonly armSeconds?: number;
  readonly maxClips?: number;
}

export interface RecorderSnapshot {
  readonly state: RecorderState;
  readonly filter: RecorderFilter;
  readonly recordingProgress: number;
  readonly level: number;
  readonly clips: readonly RecorderClip[];
  readonly selected: RecordingId | null;
  readonly capacity: number;
  readonly echoDelayMs: number | null;
}

const pad = (value: number): string => value.toString().padStart(3, "0");

export class Recorder {
  private readonly options: RecorderOptions;
  private state: RecorderState = "idle";
  private filter: RecorderFilter = "mid";
  private clips: RecorderClip[] = [];
  private selectedIndex: number | null = null;
  private armRemaining = 0;
  private recordedSeconds = 0;
  private peak = 0;
  private squareSum = 0;
  private samples = 0;
  private bands: ClipBands = { low: 0, mid: 0, high: 0 };
  private echoDelayMs: number | null = null;
  private level = 0;
  private playRemaining = 0;
  private captureStartSeconds = 0;
  private hasRecorded = false;

  constructor(options: RecorderOptions) {
    this.options = options;
  }

  private get captureSeconds(): number {
    return this.options.captureSeconds ?? DEFAULT_CAPTURE_SECONDS;
  }

  private get armSeconds(): number {
    return this.options.armSeconds ?? DEFAULT_ARM_SECONDS;
  }

  private get maxClips(): number {
    return this.options.maxClips ?? DEFAULT_MAX_CLIPS;
  }

  private setState(next: RecorderState): void {
    if (this.state === next) return;
    this.state = next;
    this.options.hooks?.onState?.(next);
  }

  /**
   * Arm the recorder, or stop a take that is already running: one key, toggle.
   * The press is a real noise the world can hear.
   */
  press(): void {
    if (this.state === "recording") {
      this.release();
      return;
    }
    if (this.state === "arming") return;
    if (this.state === "playing") return;
    if (this.clips.length >= this.maxClips) {
      // Full: drop the oldest clip rather than refusing, so the mechanic never stalls.
      this.clips.shift();
      if (this.selectedIndex !== null) this.selectedIndex = Math.max(0, this.selectedIndex - 1);
    }
    this.armRemaining = this.armSeconds;
    this.recordedSeconds = 0;
    this.peak = 0;
    this.squareSum = 0;
    this.samples = 0;
    this.bands = { low: 0, mid: 0, high: 0 };
    this.echoDelayMs = null;
    this.setState("arming");
    this.options.hooks?.onCue?.({ event: "audio.recorder.arm" });
    this.options.hooks?.onNoise?.({
      kind: "recorder",
      intensity: 0.12,
      position: this.options.position(),
      decoy: false,
      reason: "record_start",
    });
  }

  /** Released early: keep the take if it is long enough, otherwise drop it. */
  release(): void {
    if (this.state === "arming") {
      this.setState("idle");
      return;
    }
    if (this.state === "recording" && this.recordedSeconds >= MINIMUM_CLIP_SECONDS) this.finish();
  }

  /** One frame. `deltaSeconds` is the frame time, `sample` what the mic heard. */
  tick(deltaSeconds: number, sample: CaptureSample | null): void {
    if (this.state === "arming") {
      this.armRemaining -= deltaSeconds;
      if (this.armRemaining <= 0) {
        this.captureStartSeconds = this.options.clock();
        this.setState("recording");
        this.options.hooks?.onCue?.({ event: "audio.recorder.click" });
      }
      return;
    }

    if (this.state === "recording") {
      this.recordedSeconds += deltaSeconds;
      if (sample !== null) {
        this.level = sample.level;
        this.peak = Math.max(this.peak, sample.level);
        this.squareSum += sample.level * sample.level;
        this.samples += 1;
        this.bands = {
          low: Math.max(this.bands.low, sample.low),
          mid: Math.max(this.bands.mid, sample.mid),
          high: Math.max(this.bands.high, sample.high),
        };
        if (sample.echoDelayMs !== null) this.echoDelayMs = sample.echoDelayMs;
      }
      if (this.recordedSeconds >= this.captureSeconds) this.finish();
      return;
    }

    if (this.state === "playing") {
      this.playRemaining -= deltaSeconds;
      if (this.playRemaining <= 0) this.setState("captured");
    }
  }

  private finish(): void {
    const rms = Math.sqrt(this.squareSum / Math.max(1, this.samples));
    const clip: RecorderClip = {
      id: `REC-${pad(this.clips.length + 1)}` as RecordingId,
      durationSeconds: Number(this.recordedSeconds.toFixed(2)),
      peak: Number(this.peak.toFixed(4)),
      rms: Number(rms.toFixed(4)),
      bands: { low: Number(this.bands.low.toFixed(4)), mid: Number(this.bands.mid.toFixed(4)), high: Number(this.bands.high.toFixed(4)) },
      echoDelayMs: this.echoDelayMs,
      position: this.options.position(),
      filter: this.filter,
      capturedAtSeconds: Number(this.captureStartSeconds.toFixed(2)),
    };
    this.clips.push(clip);
    this.selectedIndex = this.clips.length - 1;
    this.recordedSeconds = 0;
    this.level = 0;
    this.setState("captured");
    this.options.hooks?.onClip?.(clip);
    this.options.hooks?.onNoise?.({
      kind: "recorder",
      intensity: 0.1,
      position: clip.position,
      decoy: false,
      reason: "record_stop",
    });

    // The first recording is the moment the game becomes dangerous: the
    // Listener's first-encounter gate opens on evidence_mahmoud >= 1.
    if (!this.hasRecorded) {
      this.hasRecorded = true;
      this.options.hooks?.onStoryEvents?.([{ type: "evidence_mahmoud.add", amount: 1 }]);
    }
  }

  cycleFilter(): RecorderFilter {
    const index = RECORDER_FILTERS.indexOf(this.filter);
    this.filter = RECORDER_FILTERS[(index + 1) % RECORDER_FILTERS.length] as RecorderFilter;
    this.options.hooks?.onCue?.({ event: "audio.recorder.filter" });
    return this.filter;
  }

  select(index: number): RecorderClip | null {
    const clip = this.clips[index];
    if (clip === undefined) return null;
    this.selectedIndex = index;
    return clip;
  }

  /**
   * Puts clips back from a save. Only the save loader calls this: recording
   * still goes through press/release, so a restored clip cannot be re-derived
   * and the ids stay what the save said.
   */
  restore(clips: readonly RecorderClip[], selected: string | null): void {
    this.clips = [...clips];
    this.selectedIndex = selected === null ? null : this.clips.findIndex((clip) => clip.id === selected);
    if (this.selectedIndex !== null && this.selectedIndex < 0) this.selectedIndex = null;
    this.setState("idle");
  }

  selected(): RecorderClip | null {
    if (this.selectedIndex === null) return null;
    return this.clips[this.selectedIndex] ?? null;
  }

  /**
   * Play the selected clip at a world position. This is the decoy: the threat
   * hears a voice at the recording's position, not at the player's.
   */
  play(position: Vec3): PlaybackRequest | null {
    const clip = this.selected();
    if (clip === null) return null;
    if (this.state === "arming" || this.state === "recording") return null;
    this.playRemaining = clip.durationSeconds;
    this.setState("playing");
    this.options.hooks?.onCue?.({ event: "audio.recorder.play" });
    this.options.hooks?.onNoise?.({
      kind: "voice",
      intensity: Math.min(1, 0.45 + clip.peak * 0.55),
      position,
      decoy: true,
      reason: "playback",
    });
    return { clipId: clip.id, position, filter: this.filter, durationSeconds: clip.durationSeconds };
  }

  /** 0..1 similarity between two takes, from their band balance and reflection. */
  compare(reference: RecorderClip, candidate: RecorderClip | null = this.selected()): number {
    if (candidate === null) return 0;
    const bandDistance =
      (Math.abs(reference.bands.low - candidate.bands.low) +
        Math.abs(reference.bands.mid - candidate.bands.mid) +
        Math.abs(reference.bands.high - candidate.bands.high)) /
      3;
    const delayDistance =
      reference.echoDelayMs === null || candidate.echoDelayMs === null
        ? 0.25
        : Math.min(1, Math.abs(reference.echoDelayMs - candidate.echoDelayMs) / 200);
    return Math.max(0, Math.min(1, 1 - bandDistance * 2 - delayDistance * 0.5));
  }

  snapshot(): RecorderSnapshot {
    return {
      state: this.state,
      filter: this.filter,
      recordingProgress: this.state === "recording" ? Math.min(1, this.recordedSeconds / this.captureSeconds) : 0,
      level: this.level,
      clips: [...this.clips],
      selected: this.selected()?.id ?? null,
      capacity: this.maxClips,
      echoDelayMs: this.echoDelayMs,
    };
  }
}

/** Playback filter shapes: three bands the player can actually hear apart. */
export const filterShape = (filter: RecorderFilter): { type: BiquadFilterType; frequency: number; q: number } => {
  switch (filter) {
    case "low":
      return { type: "lowpass", frequency: 700, q: 0.7 };
    case "high":
      return { type: "highpass", frequency: 2600, q: 0.7 };
    case "mid":
    default:
      return { type: "bandpass", frequency: 1400, q: 1.1 };
  }
};
