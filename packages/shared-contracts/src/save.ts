/**
 * The save payload (production plan section 6.6).
 *
 * Two rules drive this file:
 *  - a save is versioned, and an unknown version is refused rather than guessed;
 *  - only meaningful state is saved. Positions of loose props, rocks and
 *    physics debris are rebuilt from the level file, not stored.
 *
 * The envelope (`schemaVersion`, `savedAt`, `chapter`, `state`) is the same JSON
 * the Rust host writes in crates/native-core, so the browser build and the
 * desktop build read the same slots.
 */
import type { ContractIssue, Result } from "./result.js";
import { err, issue, ok } from "./result.js";
import type { LevelId, RecordingId } from "./ids.js";
import type { StoryState } from "./story-flags.js";

/** Bumped only when an existing field changes meaning or disappears. */
export const SAVE_SCHEMA_VERSION = 1;

export type Vec3Tuple = readonly [number, number, number];

export type RecorderFilterId = "low" | "mid" | "high";

export interface SavedClip {
  readonly id: RecordingId;
  readonly durationSeconds: number;
  readonly peak: number;
  readonly rms: number;
  readonly bands: { readonly low: number; readonly mid: number; readonly high: number };
  readonly echoDelayMs: number | null;
  readonly position: Vec3Tuple;
  readonly filter: RecorderFilterId;
  readonly capturedAtSeconds: number;
}

export interface SavedPlayer {
  readonly position: Vec3Tuple;
  /** Degrees, not radians: the same unit as spawn.rotationY in a level file. */
  readonly yaw: number;
  readonly pitch: number;
  readonly stance: "stand" | "crouch";
}

export interface SavedRecorder {
  readonly clips: readonly SavedClip[];
  readonly selected: RecordingId | null;
}

export interface SaveState {
  readonly levelId: LevelId;
  readonly playtimeSeconds: number;
  readonly player: SavedPlayer;
  readonly story: StoryState;
  readonly recorder: SavedRecorder;
  /** Entity ids whose evidence the player already logged. */
  readonly evidence: readonly string[];
  /** Last safe point reached, or null before the first one. */
  readonly checkpoint: string | null;
}

export interface SaveGame {
  readonly schemaVersion: number;
  readonly savedAt: string;
  readonly chapter: string;
  readonly state: SaveState;
}

/** What the game hands in when it saves; the envelope fields are added here. */
export interface SaveInput {
  readonly chapter: string;
  readonly state: SaveState;
  readonly savedAt?: string;
}

export const createSaveGame = (input: SaveInput): SaveGame => ({
  schemaVersion: SAVE_SCHEMA_VERSION,
  savedAt: input.savedAt ?? new Date().toISOString(),
  chapter: input.chapter,
  state: input.state,
});

export type SaveMigration = (payload: Record<string, unknown>) => Record<string, unknown>;

/**
 * One entry per old version, each turning version n into version n+1. Empty
 * today: version 1 is the first shipped shape. The mechanism exists so the
 * first real migration is a data change, not a redesign.
 */
export const SAVE_MIGRATIONS: Readonly<Record<number, SaveMigration>> = {};

export interface MigrationOutcome {
  readonly payload: Record<string, unknown>;
  /** Versions actually upgraded, oldest first. */
  readonly migratedFrom: readonly number[];
}

/**
 * Upgrades a raw payload to the current version. A payload from a newer build is
 * refused: writing it back would silently drop fields this build cannot see.
 */
export const migrateSaveGame = (
  raw: unknown,
  migrations: Readonly<Record<number, SaveMigration>> = SAVE_MIGRATIONS,
  targetVersion: number = SAVE_SCHEMA_VERSION,
): Result<MigrationOutcome, ContractIssue> => {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return err(issue("", "save.not_an_object", "a save payload must be a JSON object"));
  }
  const payload = { ...(raw as Record<string, unknown>) };
  const version = payload["schemaVersion"];
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) {
    return err(issue("schemaVersion", "save.bad_version", "schemaVersion must be a positive integer"));
  }
  if (version > targetVersion) {
    return err(
      issue(
        "schemaVersion",
        "save.from_newer_build",
        `save is version ${version}; this build reads up to ${targetVersion}`,
      ),
    );
  }

  const migratedFrom: number[] = [];
  let current = version;
  while (current < targetVersion) {
    const migration = migrations[current];
    if (migration === undefined) {
      return err(
        issue("schemaVersion", "save.no_migration", `no migration registered from version ${current}`),
      );
    }
    const next = migration(payload);
    const nextVersion = next["schemaVersion"];
    if (nextVersion !== current + 1) {
      return err(
        issue(
          "schemaVersion",
          "save.broken_migration",
          `migration from ${current} produced version ${String(nextVersion)}`,
        ),
      );
    }
    Object.keys(payload).forEach((key) => delete payload[key]);
    Object.assign(payload, next);
    migratedFrom.push(current);
    current += 1;
  }

  return ok({ payload, migratedFrom });
};

/** A slot id is a file name on the host side, so it follows the identifier rule. */
export const SLOT_PATTERN = /^[a-z][a-z0-9_]{0,31}$/;

export const isSlotId = (value: string): boolean => SLOT_PATTERN.test(value);
