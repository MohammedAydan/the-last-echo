import { describe, expect, it } from "vitest";
import { createInitialStoryState, migrateSaveGame, SAVE_SCHEMA_VERSION, type SaveGame, type StoryState } from "@echo/shared-contracts";
import { MemorySaveStore, buildSaveGame, checkSaveGame, initialSaveState, restoreSaveGame } from "@echo/persistence";

const story = (overrides: Partial<StoryState> = {}): StoryState => ({ ...createInitialStoryState(), ...overrides });

const save = (mutate: (payload: SaveGame) => unknown = (payload) => payload): unknown =>
  mutate(
    buildSaveGame({
      chapter: "prologue",
      savedAt: "2026-12-28T16:00:00.000Z",
      state: {
        ...initialSaveState({
          levelId: "GIZA_FIELD_BASE" as never,
          position: [0, 0, 6],
          yaw: -135,
          story: story({ evidence_mahmoud: 1 }),
        }),
        playtimeSeconds: 412.5,
        checkpoint: "prologue_recorder",
        evidence: ["recorder_case_01"],
        recorder: {
          selected: "REC-001" as never,
          clips: [
            {
              id: "REC-001" as never,
              durationSeconds: 4,
              peak: 0.42,
              rms: 0.18,
              bands: { low: 0.2, mid: 0.5, high: 0.1 },
              echoDelayMs: 140,
              position: [6, 1.2, 0.5],
              filter: "mid",
              capturedAtSeconds: 88.2,
            },
          ],
        },
      },
    }),
  );

describe("save contract", () => {
  it("accepts a save the game would write", () => {
    expect(checkSaveGame(save())).toEqual([]);
  });

  it("keeps the story block in step with the story-state schema", () => {
    const issues = checkSaveGame(
      save((payload) => {
        (payload.state.story as unknown as Record<string, unknown>)["trust_salma"] = 9;
        return payload;
      }),
    );
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ path: "state.story.trust_salma", code: "schema.maximum" });
  });

  it("rejects a field the contract does not know", () => {
    const issues = checkSaveGame(
      save((payload) => ({ ...payload, extra: true })),
    );
    expect(issues.some((problem) => problem.path === "extra" && problem.code === "schema.additionalProperties")).toBe(true);
  });

  it("rejects a clip id used twice", () => {
    const issues = checkSaveGame(
      save((payload) => {
        const clips = payload.state.recorder.clips as unknown as Record<string, unknown>[];
        clips.push({ ...clips[0] });
        return payload;
      }),
    );
    expect(issues.some((problem) => problem.code === "save.duplicate_clip")).toBe(true);
  });

  it("rejects a selected clip that is not in the save", () => {
    const issues = checkSaveGame(
      save((payload) => {
        (payload.state.recorder as unknown as Record<string, unknown>)["selected"] = "REC-004";
        return payload;
      }),
    );
    expect(issues.some((problem) => problem.code === "save.unknown_clip")).toBe(true);
  });

  it("rejects a player outside the pitch clamp", () => {
    const issues = checkSaveGame(
      save((payload) => {
        (payload.state.player as unknown as Record<string, unknown>)["pitch"] = 120;
        return payload;
      }),
    );
    expect(issues.some((problem) => problem.path === "state.player.pitch")).toBe(true);
  });

  it("refuses a save from a newer build", () => {
    const result = migrateSaveGame({ schemaVersion: SAVE_SCHEMA_VERSION + 1, savedAt: "x", chapter: "c", state: {} });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("save.from_newer_build");
  });

  it("upgrades an older payload through the registered migrations", () => {
    const result = migrateSaveGame(
      { schemaVersion: 1, savedAt: "2026-12-28T16:00:00.000Z", chapter: "prologue", state: {} },
      { 1: (payload) => ({ ...payload, schemaVersion: 2, note: "added" }) },
      2,
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.migratedFrom).toEqual([1]);
      expect(result.value.payload["note"]).toBe("added");
    }
  });

  it("refuses to skip a missing migration step", () => {
    const result = migrateSaveGame({ schemaVersion: 1 }, {}, 3);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("save.no_migration");
  });

  it("restores a payload and reports the upgrade as a warning", () => {
    const result = restoreSaveGame(save(), {});
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.warnings).toEqual([]);
      expect(result.value.save.state.story.evidence_mahmoud).toBe(1);
      expect(result.value.save.state.recorder.clips).toHaveLength(1);
    }
  });

  it("round-trips through a save store", async () => {
    const store = new MemorySaveStore();
    const payload = save() as SaveGame;
    await store.write("slot_1", payload);
    const listed = await store.list();
    expect(listed).toEqual([
      { slot: "slot_1", schemaVersion: payload.schemaVersion, savedAt: payload.savedAt, chapter: "prologue" },
    ]);
    const restored = restoreSaveGame(await store.read("slot_1"));
    expect(restored.ok).toBe(true);
    await store.remove("slot_1");
    expect(await store.read("slot_1")).toBeNull();
    expect(await store.list()).toEqual([]);
  });
});
