import { describe, expect, it } from "vitest";
import {
  DECOY_REPEAT_FACTOR,
  INVESTIGATE_THRESHOLD,
  ListenerDirector,
  PURSUE_THRESHOLD,
  type ThreatInputs,
} from "@echo/gameplay";

const inputs = (overrides: Partial<ThreatInputs> = {}): ThreatInputs => ({
  deltaSeconds: 1 / 60,
  playerPosition: [0, 0, 0],
  occlusion: 0,
  inSafeZone: false,
  scriptedEncounterEnabled: true,
  nowSeconds: 0,
  ...overrides,
});

const run = (director: ListenerDirector, seconds: number, overrides: Partial<ThreatInputs> = {}): void => {
  for (let frame = 0; frame < seconds * 60; frame += 1) director.update(inputs(overrides));
};

describe("Listener director", () => {
  it("starts dormant and silent", () => {
    const director = new ListenerDirector();
    expect(director.snapshot()).toMatchObject({ state: "dormant", awareness: 0, target: null });
  });

  it("does not close in before the first-encounter gate", () => {
    const director = new ListenerDirector();
    director.hear({ kind: "run", intensity: 1, position: [0, 0, 0], atSeconds: 1 });
    run(director, 0.2, { scriptedEncounterEnabled: false });
    expect(director.snapshot().state).toBe("listening");
    expect(director.snapshot().awareness).toBeLessThan(PURSUE_THRESHOLD);
  });

  it("moves from listening to investigating to pursuing as noise accumulates", () => {
    const director = new ListenerDirector();
    director.hear({ kind: "step", intensity: 0.5, position: [2, 0, 0], atSeconds: 1 });
    run(director, 0.1);
    expect(director.snapshot().awareness).toBeGreaterThan(0);
    expect(director.snapshot().state).toBe("listening");

    director.hear({ kind: "run", intensity: 1, position: [1, 0, 0], atSeconds: 2 });
    director.hear({ kind: "run", intensity: 1, position: [1, 0, 0], atSeconds: 2.2 });
    run(director, 0.1);
    expect(director.snapshot().awareness).toBeGreaterThanOrEqual(INVESTIGATE_THRESHOLD);

    director.hear({ kind: "voice", intensity: 1, position: [0, 0, 0], atSeconds: 3 });
    run(director, 0.1);
    expect(director.snapshot().awareness).toBeGreaterThanOrEqual(PURSUE_THRESHOLD);
    expect(director.snapshot().state).toBe("pursuing");
  });

  it("warns once before it commits to a pursuit", () => {
    const director = new ListenerDirector();
    director.hear({ kind: "voice", intensity: 1, position: [0, 0, 0], atSeconds: 1 });
    director.hear({ kind: "voice", intensity: 1, position: [0, 0, 0], atSeconds: 1.1 });
    const first = director.update(inputs());
    expect(first.state).toBe("pursuing");
    expect(first.warning).toBe(true);
    const second = director.update(inputs());
    expect(second.warning).toBe(false);
  });

  it("loses interest and goes dormant when nothing else happens", () => {
    const director = new ListenerDirector();
    director.hear({ kind: "step", intensity: 0.6, position: [1, 0, 0], atSeconds: 1 });
    run(director, 1);
    expect(director.snapshot().awareness).toBeGreaterThan(0);
    run(director, 40);
    expect(director.snapshot().state).toBe("dormant");
    expect(director.snapshot().target).toBeNull();
  });

  it("never pursues into a narrative safe zone", () => {
    const director = new ListenerDirector();
    director.hear({ kind: "voice", intensity: 1, position: [0, 0, 0], atSeconds: 1 });
    director.hear({ kind: "voice", intensity: 1, position: [0, 0, 0], atSeconds: 1.1 });
    run(director, 2, { inSafeZone: true });
    expect(["losing_interest", "dormant"]).toContain(director.snapshot().state);
    expect(director.snapshot().awareness).toBeLessThan(PURSUE_THRESHOLD);
    expect(director.snapshot().state).not.toBe("pursuing");
  });

  it("sends it to the recording, not the player, and weakens a repeated decoy", () => {
    const director = new ListenerDirector();
    director.hear({ kind: "recorder", intensity: 1, position: [10, 0, 0], decoy: true, atSeconds: 1 });
    expect(director.snapshot().target).toEqual([10, 0, 0]);
    const first = director.snapshot().awareness;

    const second = new ListenerDirector();
    second.hear({ kind: "recorder", intensity: 1, position: [10, 0, 0], decoy: true, atSeconds: 1 });
    second.hear({ kind: "recorder", intensity: 1, position: [10, 0, 0], decoy: true, atSeconds: 4 });
    expect(second.snapshot().awareness).toBeCloseTo(first + first * DECOY_REPEAT_FACTOR, 5);
  });

  it("decays faster when the player is hidden", () => {
    const open = new ListenerDirector();
    open.hear({ kind: "run", intensity: 1, position: [1, 0, 0], atSeconds: 1 });
    run(open, 2, { occlusion: 0 });

    const hidden = new ListenerDirector();
    hidden.hear({ kind: "run", intensity: 1, position: [1, 0, 0], atSeconds: 1 });
    run(hidden, 2, { occlusion: 1 });

    expect(hidden.snapshot().awareness).toBeLessThan(open.snapshot().awareness);
  });
});
