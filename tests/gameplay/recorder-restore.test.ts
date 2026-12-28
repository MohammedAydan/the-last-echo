import { describe, expect, it } from "vitest";
import { Recorder, type RecorderClip } from "@echo/gameplay";

/**
 * A save carries recorded clips; restore has to put them back without
 * re-deriving them, and has to survive a selection that no longer exists.
 */
const clip = (id: string, capturedAtSeconds = 1): RecorderClip => ({
  id: id as never,
  durationSeconds: 4,
  peak: 0.3,
  rms: 0.1,
  bands: { low: 0.2, mid: 0.3, high: 0.1 },
  echoDelayMs: 120,
  position: [0, 1, 0],
  filter: "mid",
  capturedAtSeconds,
});

const recorder = (): Recorder => new Recorder({ clock: () => 0 });

describe("recorder restore", () => {
  it("puts clips and the selection back", () => {
    const machine = recorder();
    machine.restore([clip("REC-001"), clip("REC-002", 5)], "REC-002");
    const snapshot = machine.snapshot();
    expect(snapshot.clips.map((entry) => entry.id)).toEqual(["REC-001", "REC-002"]);
    expect(snapshot.selected).toBe("REC-002");
    expect(snapshot.state).toBe("idle");
  });

  it("drops a selection that is not in the saved clips", () => {
    const machine = recorder();
    machine.restore([clip("REC-001")], "REC-009");
    expect(machine.snapshot().selected).toBeNull();
  });

  it("restores an empty save without inventing clips", () => {
    const machine = recorder();
    machine.restore([], null);
    expect(machine.snapshot().clips).toEqual([]);
    expect(machine.snapshot().selected).toBeNull();
  });
});
