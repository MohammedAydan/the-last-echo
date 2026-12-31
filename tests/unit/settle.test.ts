import { describe, expect, it } from "vitest";
import { isSettled } from "../../tools/capture/src/settle.js";

const read = (activeState: string | null, progress: number | null) => ({ activeState, progress });

describe("rig-shot settle rule", () => {
  it("accepts the asked-for state once it is past the transition and still moving", () => {
    expect(isSettled(read("Walk_Loop", 0.30), read("Walk_Loop", 0.42), { match: "Walk" })).toBe(true);
  });

  it("rejects a graph that is in the right state but has not moved past the transition", () => {
    // The T-pose frame: state correct, progress 0.08, blend still running.
    expect(isSettled(read("Idle_Loop", 0.04), read("Idle_Loop", 0.08), { match: "Idle" })).toBe(false);
  });

  it("rejects a graph stopped on zero even when the state is right", () => {
    expect(isSettled(read("Idle_Loop", 0), read("Idle_Loop", 0), { match: "Idle" })).toBe(false);
  });

  it("rejects a graph that is advancing but in the wrong state", () => {
    expect(isSettled(read("Walk_Loop", 0.4), read("Walk_Loop", 0.5), { match: "Idle" })).toBe(false);
  });

  it("rejects a progress that went backwards", () => {
    expect(isSettled(read("Idle_Loop", 0.6), read("Idle_Loop", 0.2), { match: "Idle" })).toBe(false);
  });

  it("treats a missing state or progress as not settled", () => {
    expect(isSettled(read(null, 0.5), read(null, 0.6), { match: "Idle" })).toBe(false);
    expect(isSettled(read("Idle_Loop", null), read("Idle_Loop", null), { match: "Idle" })).toBe(false);
  });
});
