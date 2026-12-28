/**
 * Dialogue data shape (plan section 6.7). Dialogue is data, not code: the
 * narrative runtime reads these documents and the story bible owns their text.
 *
 * "original" is a human performance; "echo" is an Archive copy. The bible
 * (section 10.6) requires both takes to exist as separate assets, so the source
 * is part of the contract rather than a naming convention.
 */
import type { AssetId, DialogueId, LevelId, LineId, RecordingId } from "./ids.js";

export const DIALOGUE_SCHEMA_VERSION = 1 as const;

export const SPEAKER_IDS = [
  "adam",
  "salma",
  "hala",
  "ziad",
  "fareed",
  "mahmoud",
  "mona",
  "archive_copy",
  "station_announcement",
] as const;

export type SpeakerId = (typeof SPEAKER_IDS)[number];

export const EMOTIONS = ["neutral", "tense", "afraid", "sad", "angry", "dry_humor", "urgent", "hushed"] as const;
export type Emotion = (typeof EMOTIONS)[number];

export type LineSource = "original" | "echo";

export type ConditionOperator = "eq" | "gte" | "lte";

/** A single story-flag test. Deliberately not an expression language. */
export interface FlagCondition {
  readonly flag: string;
  readonly op: ConditionOperator;
  readonly value: number | boolean | string;
}

export interface DialogueLine {
  readonly lineId: LineId;
  readonly speakerId: SpeakerId;
  readonly source: LineSource;
  readonly subtitleAr: string;
  readonly subtitleEn?: string;
  /** Runtime audio asset, required once voice production starts. */
  readonly voiceAssetId?: AssetId;
  /** Planned duration in milliseconds; used for subtitle timing before audio exists. */
  readonly durationMs?: number;
  readonly interruptible: boolean;
  readonly emotion: Emotion;
  readonly conditions?: readonly FlagCondition[];
}

export interface DialogueDocument {
  readonly schemaVersion: typeof DIALOGUE_SCHEMA_VERSION;
  readonly dialogueId: DialogueId;
  /** Level this document plays in. */
  readonly levelId: LevelId;
  /** Story recording this dialogue belongs to, when it is a recording. */
  readonly recordingId?: RecordingId;
  readonly lines: readonly DialogueLine[];
}
