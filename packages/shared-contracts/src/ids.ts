/**
 * Stable identifiers. Every ID that crosses a module boundary is branded so a
 * level ID can never be passed where an asset ID is expected.
 *
 * Naming rules come from AGENTS.md ("Use stable IDs for levels, assets,
 * interactables, audio events, and story flags") and the naming table in
 * docs/STORY_BIBLE.md section 11.
 */
import { err, issue, ok, type ContractIssue, type Result } from "./result.js";

declare const brand: unique symbol;
type Brand<T, B extends string> = T & { readonly [brand]: B };

export type LevelId = Brand<string, "LevelId">;
export type EntityId = Brand<string, "EntityId">;
export type AssetId = Brand<string, "AssetId">;
export type InteractionId = Brand<string, "InteractionId">;
export type StoryTriggerId = Brand<string, "StoryTriggerId">;
export type DialogueId = Brand<string, "DialogueId">;
export type LineId = Brand<string, "LineId">;
export type AudioEventId = Brand<string, "AudioEventId">;
export type AudioZoneId = Brand<string, "AudioZoneId">;
export type RecordingId = Brand<string, "RecordingId">;

export interface IdDefinition<T extends string> {
  readonly kind: string;
  readonly pattern: RegExp;
  readonly example: string;
  /** Human-readable rule, reused in error messages and documentation. */
  readonly rule: string;
  readonly brand: (value: string) => T;
}

const define = <T extends string>(
  kind: string,
  pattern: RegExp,
  example: string,
  rule: string,
  cast: (value: string) => T,
): IdDefinition<T> => ({ kind, pattern, example, rule, brand: cast });

export const LevelIdDef = define<LevelId>(
  "LevelId",
  /^[A-Z][A-Z0-9_]{2,47}$/,
  "GIZA_FIELD_BASE",
  "UPPER_SNAKE_CASE, 3-48 characters, starting with a letter (docs/STORY_BIBLE.md 11.1)",
  (v) => v as LevelId,
);

export const EntityIdDef = define<EntityId>(
  "EntityId",
  /^[a-z][a-z0-9_]{1,47}$/,
  "generator_01",
  "lower_snake_case, 2-48 characters, starting with a letter, unique inside one level",
  (v) => v as EntityId,
);

// "sky" is an equirectangular HDR image used for image-based lighting.
const ASSET_NAMESPACES = ["prop", "env", "char", "mat", "audio", "ui", "vfx", "anim", "sky"] as const;
export type AssetNamespace = (typeof ASSET_NAMESPACES)[number];

export const AssetIdDef = define<AssetId>(
  "AssetId",
  /^(?:prop|env|char|mat|audio|ui|vfx|anim|sky)(?:\.[a-z][a-z0-9_]*){2,4}$/,
  "prop.generator.small",
  `namespace.segment.segment using one of: ${ASSET_NAMESPACES.join(", ")} (2 to 4 segments)`,
  (v) => v as AssetId,
);

export const InteractionIdDef = define<InteractionId>(
  "InteractionId",
  /^[a-z][a-z0-9_]{1,47}$/,
  "inspect_recorder_case",
  "lower_snake_case, 2-48 characters",
  (v) => v as InteractionId,
);

export const StoryTriggerIdDef = define<StoryTriggerId>(
  "StoryTriggerId",
  /^[a-z][a-z0-9_]{1,47}$/,
  "giza_arrival",
  "lower_snake_case, 2-48 characters, registered in narrative trigger data",
  (v) => v as StoryTriggerId,
);

export const DialogueIdDef = define<DialogueId>(
  "DialogueId",
  /^DLG_[A-Z0-9_]{2,45}$/,
  "DLG_PROLOGUE_RECORDER",
  "DLG_ followed by UPPER_SNAKE_CASE",
  (v) => v as DialogueId,
);

export const LineIdDef = define<LineId>(
  "LineId",
  /^[a-z][a-z0-9_]*_[0-9]{3}$/,
  "prologue_001",
  "lower_snake_case stem plus a three-digit index, unique inside one dialogue document",
  (v) => v as LineId,
);

export const AudioEventIdDef = define<AudioEventId>(
  "AudioEventId",
  /^audio\.[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){1,3}$/,
  "audio.step.sand",
  "audio.<bus>.<name>[.<variant>]",
  (v) => v as AudioEventId,
);

export const AudioZoneIdDef = define<AudioZoneId>(
  "AudioZoneId",
  /^[a-z][a-z0-9_]{1,47}$/,
  "wind_open",
  "lower_snake_case, 2-48 characters, unique inside one level",
  (v) => v as AudioZoneId,
);

export const RecordingIdDef = define<RecordingId>(
  "RecordingId",
  /^REC-[0-9]{3}$/,
  "REC-000",
  "REC- plus a three-digit index (docs/STORY_BIBLE.md 10.6)",
  (v) => v as RecordingId,
);

export const parseId = <T extends string>(def: IdDefinition<T>, raw: unknown, path: string): Result<T, ContractIssue> => {
  if (typeof raw !== "string") {
    return err(issue(path, "id.not_a_string", `${def.kind} must be a string, received ${typeof raw}`));
  }
  if (!def.pattern.test(raw)) {
    return err(issue(path, "id.invalid_format", `${def.kind} "${raw}" does not match the rule: ${def.rule}`));
  }
  return ok(def.brand(raw));
};

/** Type guard for callers that already hold a string and only need a boolean. */
export const isLevelId = (value: string): value is LevelId => LevelIdDef.pattern.test(value);
export const isAssetId = (value: string): value is AssetId => AssetIdDef.pattern.test(value);
export const isEntityId = (value: string): value is EntityId => EntityIdDef.pattern.test(value);

/**
 * Canonical recording IDs from the story bible (section 10.6). These are story
 * data, not engine data: the dialogue and audio manifests reference them.
 */
export const RECORDING_IDS = [
  "REC-000", "REC-001", "REC-002", "REC-003", "REC-004", "REC-005",
  "REC-006", "REC-007", "REC-008", "REC-009", "REC-010", "REC-011",
  "REC-012", "REC-013", "REC-014", "REC-015", "REC-016", "REC-017",
] as const;

export const isRecordingId = (value: string): value is RecordingId =>
  (RECORDING_IDS as readonly string[]).includes(value);
