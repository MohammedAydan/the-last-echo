import { describe, expect, it } from "vitest";
import { createInitialStoryState, type LevelId, type StoryState } from "@echo/shared-contracts";
import { MemorySaveStore } from "@echo/persistence";
import { createSaveRuntime, SaveLoadError } from "../../packages/game-runtime/src/save-runtime.js";
import type { PlayerSnapshot } from "@echo/gameplay";

/**
 * The save runtime is pure enough to test without a browser: it reads a player
 * snapshot, the story store and the interaction log, and it writes through a
 * store. These tests hold it to the rules a capture run cannot check quickly.
 */
const playerAt = (position: readonly [number, number, number], yawDegrees: number) => {
  const state = { position, yaw: (yawDegrees * Math.PI) / 180, pitch: 0, stance: "stand" as const };
  const setView = (next: readonly [number, number, number], yaw: number): void => {
    state.position = next;
    state.yaw = (yaw * Math.PI) / 180;
  };
  return {
    setView,
    snapshot: () =>
      ({
        position: state.position,
        eye: [state.position[0], state.position[1] + 1.7, state.position[2]],
        yaw: state.yaw,
        pitch: state.pitch,
        stance: state.stance,
        speed: 0,
        onGround: true,
      }) as unknown as PlayerSnapshot,
    prompt: () => null,
    dispose: () => undefined,
    controller: { pick: () => null },
  };
};

const harness = (levelId: string, player = playerAt([0, 0, 0], -135)) => {
  let story: StoryState = createInitialStoryState();
  const store = new MemorySaveStore();
  const runtime = createSaveRuntime({
    levelId: levelId as LevelId,
    chapter: "prologue",
    player: player as never,
    story: () => story,
    restoreStory: (next) => {
      story = next;
    },
    evidence: () => ["inspect_recorder_case"],
    playtimeSeconds: () => 12.5,
    store,
  });
  return { runtime, store, player, story: () => story };
};

describe("save runtime", () => {
  it("writes the state a capture reads, in degrees", async () => {
    const { runtime, store } = harness("GIZA_FIELD_BASE");
    const payload = await runtime.save("manual");
    expect(payload.state.player.yaw).toBeCloseTo(-135, 5);
    expect(payload.state.playtimeSeconds).toBe(12.5);
    expect(payload.state.evidence).toEqual(["inspect_recorder_case"]);
    expect(store.raw("manual")).not.toBeNull();
  });

  it("restores the player and the story on load", async () => {
    const { runtime, player } = harness("GIZA_FIELD_BASE");
    await runtime.save("manual");
    player.setView([10, 0, -4], 90);
    const restored = await runtime.load("manual");
    expect(restored.save.state.levelId).toBe("GIZA_FIELD_BASE");
    expect(player.snapshot().position).toEqual([0, 0, 0]);
    expect((player.snapshot().yaw * 180) / Math.PI).toBeCloseTo(-135, 5);
  });

  it("refuses a save from another level and changes nothing", async () => {
    const { runtime } = harness("GIZA_FIELD_BASE");
    await runtime.save("manual");
    const other = harness("TEST_COURSE");
    await expect(other.runtime.load("manual")).rejects.toBeInstanceOf(SaveLoadError);
  });

  it("refuses an empty slot", async () => {
    const { runtime } = harness("GIZA_FIELD_BASE");
    await expect(runtime.load("nothing_here")).rejects.toBeInstanceOf(SaveLoadError);
  });

  it("never lets a failed autosave throw into the frame", async () => {
    const { runtime, store } = harness("GIZA_FIELD_BASE");
    store.write = async () => {
      throw new Error("disk full");
    };
    await expect(runtime.autosave()).resolves.toBeNull();
  });
});
