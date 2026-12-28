/**
 * Save and load, wired to the live runtimes.
 *
 * One capture path reads the player, the story store and the interaction log;
 * one apply path puts them back. The store is a host concern: the desktop build
 * writes through Rust, the browser build through localStorage, and the capture
 * tools through memory. Nothing here knows which one it got.
 */
import {
  buildSaveGame,
  restoreSaveGame,
  type SaveStore,
  type RestoredSave,
} from "@echo/persistence";
import type {
  ContractIssue,
  LevelId,
  RecordingId,
  SaveGame,
  SaveState,
  SavedClip,
  StoryState,
} from "@echo/shared-contracts";
import type { PlayerRuntime } from "./player-runtime.js";

export interface SaveRuntimeOptions {
  readonly levelId: LevelId;
  readonly chapter: string;
  readonly player: PlayerRuntime | null;
  readonly story: () => StoryState;
  readonly restoreStory: (state: StoryState) => void;
  /** Interaction ids that already ran, in order. */
  readonly evidence: () => readonly string[];
  /** Recorder clips, when this build has a recorder. */
  readonly recorder?:
    | {
        readonly capture: () => { clips: readonly SavedClip[]; selected: RecordingId | null };
        readonly restore: (clips: readonly SavedClip[], selected: RecordingId | null) => void;
      }
    | undefined;
  /** Milliseconds since boot; the caller owns the clock so tests can drive it. */
  readonly playtimeSeconds: () => number;
  readonly store: SaveStore;
  /** Slot an autosave writes to. */
  readonly autosaveSlot?: string;
}

export interface SaveRuntime {
  /** Writes the current state to a slot and returns what was written. */
  save(slot: string): Promise<SaveGame>;
  /** Reads a slot, validates it, applies it. A bad save changes nothing. */
  load(slot: string): Promise<RestoredSave>;
  list(): Promise<readonly { slot: string; savedAt: string; chapter: string }[]>;
  /** Called after each story event; throttled by the caller's event rate. */
  autosave(): Promise<SaveGame | null>;
  /** The payload a save would write right now, without writing it. */
  capture(): SaveGame;
  lastSavedAt(): string | null;
}

const degrees = (radians: number): number => (radians * 180) / Math.PI;

export const createSaveRuntime = (options: SaveRuntimeOptions): SaveRuntime => {
  const autosaveSlot = options.autosaveSlot ?? "auto";
  let lastSavedAt: string | null = null;

  const captureState = (): SaveState => {
    const player = options.player?.snapshot();
    return {
      levelId: options.levelId,
      playtimeSeconds: options.playtimeSeconds(),
      player: {
        position: player === undefined ? [0, 0, 0] : player.position,
        // The controller keeps radians; the save and the level data are degrees,
        // so a saved view reads the same as spawn.rotationY in a level file.
        yaw: player === undefined ? 0 : degrees(player.yaw),
        pitch: player === undefined ? 0 : degrees(player.pitch),
        stance: player === undefined ? "stand" : player.stance,
      },
      story: options.story(),
      recorder: options.recorder === undefined ? { clips: [], selected: null } : options.recorder.capture(),
      evidence: [...options.evidence()],
      checkpoint: null,
    };
  };

  const capture = (): SaveGame =>
    buildSaveGame({ chapter: options.chapter, state: captureState() });

  const apply = (save: SaveGame): void => {
    options.restoreStory(save.state.story);
    if (options.player !== null) {
      const { position, yaw, pitch } = save.state.player;
      options.player.setView(position, yaw, pitch);
    }
    options.recorder?.restore(save.state.recorder.clips, save.state.recorder.selected);
  };

  const save = async (slot: string): Promise<SaveGame> => {
    const payload = capture();
    await options.store.write(slot, payload);
    lastSavedAt = payload.savedAt;
    return payload;
  };

  const load = async (slot: string): Promise<RestoredSave> => {
    const raw = await options.store.read(slot);
    if (raw === null) {
      const problem: ContractIssue = {
        path: "slot",
        code: "save.empty_slot",
        message: `slot "${slot}" holds no save`,
      };
      throw new SaveLoadError(`slot "${slot}" holds no save`, [problem]);
    }
    const restored = restoreSaveGame(raw);
    if (!restored.ok) {
      throw new SaveLoadError(`slot "${slot}" failed the save contract`, restored.error);
    }
    // A save from another level is not this level's state. Loading it here would
    // drop the player at coordinates that mean nothing, so it is refused until a
    // level transition can take over.
    if (restored.value.save.state.levelId !== options.levelId) {
      const problem: ContractIssue = {
        path: "state.levelId",
        code: "save.wrong_level",
        message: `save is for level "${restored.value.save.state.levelId}", this session is "${options.levelId}"`,
      };
      throw new SaveLoadError(`slot "${slot}" belongs to another level`, [problem]);
    }
    apply(restored.value.save);
    return restored.value;
  };

  const autosave = async (): Promise<SaveGame | null> => {
    try {
      return await save(autosaveSlot);
    } catch {
      // An autosave that cannot be written must never break the frame it ran on.
      return null;
    }
  };

  return {
    save,
    load,
    list: async () =>
      (await options.store.list()).map((info) => ({
        slot: info.slot,
        savedAt: info.savedAt,
        chapter: info.chapter,
      })),
    autosave,
    capture,
    lastSavedAt: () => lastSavedAt,
  };
};

export class SaveLoadError extends Error {
  constructor(
    message: string,
    readonly issues: readonly ContractIssue[],
  ) {
    super(message);
    this.name = "SaveLoadError";
  }
}
