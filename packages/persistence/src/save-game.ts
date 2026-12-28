/**
 * The save contract in one place: build a payload from live state, upgrade an
 * old payload, validate what came off disk, and hand back something the game can
 * apply. Nothing here touches the DOM or the host, so a unit test can round-trip
 * a save without a browser.
 */
import {
  SAVE_SCHEMA_VERSION,
  createSaveGame,
  err,
  issue,
  isSlotId,
  migrateSaveGame,
  ok,
  type ContractIssue,
  type Result,
  type SaveGame,
  type SaveInput,
  type SaveMigration,
  type SaveState,
  type StoryState,
} from "@echo/shared-contracts";
import { validateAgainstSchema } from "@echo/level-loader";

export interface RestoredSave {
  readonly save: SaveGame;
  /** Old versions that were upgraded on the way in, oldest first. */
  readonly migratedFrom: readonly number[];
  /** Problems that did not stop the load, such as an upgraded payload. */
  readonly warnings: readonly ContractIssue[];
}

/**
 * Validates a payload against the schema, then against the rules a schema
 * cannot state: the story block against story-state.schema.json, unique clip
 * ids, and a selected clip that actually exists.
 */
export const checkSaveGame = (raw: unknown): readonly ContractIssue[] => {
  const problems: ContractIssue[] = [...validateAgainstSchema("saveGame", raw)];
  if (problems.length > 0) return problems;

  const save = raw as SaveGame;
  const storyIssues = validateAgainstSchema("storyState", save.state.story);
  for (const problem of storyIssues) {
    problems.push(issue(`state.story${problem.path === "" ? "" : `.${problem.path}`}`, problem.code, problem.message));
  }

  const clipIds = new Set<string>();
  save.state.recorder.clips.forEach((clip, index) => {
    if (clipIds.has(clip.id)) {
      problems.push(issue(`state.recorder.clips[${index}].id`, "save.duplicate_clip", `clip id "${clip.id}" appears twice`));
    }
    clipIds.add(clip.id);
  });

  const selected = save.state.recorder.selected;
  if (selected !== null && !clipIds.has(selected)) {
    problems.push(
      issue("state.recorder.selected", "save.unknown_clip", `selected clip "${selected}" is not in the save`),
    );
  }

  return problems;
};

/** Upgrades, then validates. A newer payload is refused before anything is read. */
export const restoreSaveGame = (
  raw: unknown,
  migrations?: Readonly<Record<number, SaveMigration>>,
): Result<RestoredSave, readonly ContractIssue[]> => {
  const migrated = migrateSaveGame(raw, migrations);
  if (!migrated.ok) return err([migrated.error]);

  const problems = checkSaveGame(migrated.value.payload);
  if (problems.length > 0) return err(problems);

  const save = migrated.value.payload as unknown as SaveGame;
  const warnings: ContractIssue[] = [];
  if (migrated.value.migratedFrom.length > 0) {
    warnings.push(
      issue(
        "schemaVersion",
        "save.migrated",
        `upgraded from version ${migrated.value.migratedFrom.join(", ")} to ${SAVE_SCHEMA_VERSION}`,
      ),
    );
  }
  return ok({ save, migratedFrom: migrated.value.migratedFrom, warnings });
};

/** Builds the payload the game writes. Keeps the version out of call sites. */
export const buildSaveGame = (input: SaveInput): SaveGame => createSaveGame(input);

/** A state block with the values a fresh run starts from. */
export const initialSaveState = (input: {
  readonly levelId: SaveState["levelId"];
  readonly position: SaveState["player"]["position"];
  readonly yaw: number;
  readonly story: StoryState;
}): SaveState => ({
  levelId: input.levelId,
  playtimeSeconds: 0,
  player: { position: input.position, yaw: input.yaw, pitch: 0, stance: "stand" },
  story: input.story,
  recorder: { clips: [], selected: null },
  evidence: [],
  checkpoint: null,
});

/** A slot id is a file name on the host side, so it follows the identifier rule. */
export const assertSlotId = (slot: string): Result<string, ContractIssue> =>
  isSlotId(slot) ? ok(slot) : err(issue("slot", "save.bad_slot", `slot "${slot}" must be lower_snake_case, 1-32 characters`));
