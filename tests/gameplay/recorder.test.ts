import { describe, expect, it } from "vitest";
import {
  ECHO_PUZZLES,
  PuzzleSession,
  Recorder,
  deriveFromClue,
  filterShape,
  normaliseAnswer,
  type CaptureSample,
  type RecorderClip,
  type RecorderNoise,
  type StoryEvent,
} from "@echo/gameplay";
import type { Vec3 } from "@echo/shared-contracts";

const position: Vec3 = [0, 1.8, 0];

const sample = (level: number, echoDelayMs: number | null = null): CaptureSample => ({
  level,
  low: level * 0.8,
  mid: level * 0.5,
  high: level * 0.2,
  echoDelayMs,
});

const build = (overrides: { captureSeconds?: number } = {}) => {
  let now = 0;
  const noises: RecorderNoise[] = [];
  const clips: RecorderClip[] = [];
  const story: StoryEvent[] = [];
  const recorder = new Recorder({
    clock: () => now,
    position: () => position,
    ...(overrides.captureSeconds === undefined ? {} : { captureSeconds: overrides.captureSeconds }),
    hooks: {
      onNoise: (noise) => noises.push(noise),
      onClip: (clip) => clips.push(clip),
      onStoryEvents: (events) => story.push(...events),
    },
  });
  return {
    recorder,
    noises,
    clips,
    story,
    advance: (seconds: number, level = 0.5, echo: number | null = null) => {
      now += seconds;
      recorder.tick(seconds, sample(level, echo));
    },
  };
};

const recordOne = (harness: ReturnType<typeof build>): RecorderClip => {
  harness.recorder.press();
  harness.advance(0.4);
  for (let index = 0; index < 8; index += 1) harness.advance(0.5, 0.6, 140);
  const clip = harness.recorder.selected();
  expect(clip).not.toBeNull();
  return clip as RecorderClip;
};

describe("recorder state machine", () => {
  it("arms, records and captures a clip with measured levels", () => {
    const harness = build();
    expect(harness.recorder.snapshot().state).toBe("idle");
    const clip = recordOne(harness);
    expect(harness.recorder.snapshot().state).toBe("captured");
    expect(clip.id).toBe("REC-001");
    expect(clip.peak).toBeGreaterThan(0.5);
    expect(clip.rms).toBeGreaterThan(0.4);
    expect(clip.echoDelayMs).toBe(140);
    expect(harness.clips).toHaveLength(1);
  });

  it("drops a take released too early", () => {
    const harness = build();
    harness.recorder.press();
    harness.advance(0.4);
    harness.advance(0.2, 0.4);
    harness.recorder.release();
    expect(harness.recorder.snapshot().clips).toHaveLength(0);
  });

  it("keeps only the newest clips when the card is full", () => {
    const harness = build();
    for (let take = 0; take < 6; take += 1) recordOne(harness);
    const snapshot = harness.recorder.snapshot();
    expect(snapshot.clips).toHaveLength(snapshot.capacity);
    expect(snapshot.clips.at(-1)?.id).toBe(`REC-00${snapshot.capacity}`.replace("REC-004", "REC-004"));
  });

  it("emits the first-encounter story event exactly once", () => {
    const harness = build();
    recordOne(harness);
    recordOne(harness);
    expect(harness.story).toEqual([{ type: "evidence_mahmoud.add", amount: 1 }]);
  });

  it("plays the selected clip as a decoy the threat hears at the clip's position", () => {
    const harness = build();
    recordOne(harness);
    const decoy: Vec3 = [6, 0, -4];
    const request = harness.recorder.play(decoy);
    expect(request).not.toBeNull();
    expect(request?.clipId).toBe("REC-001");
    const playback = harness.noises.find((noise) => noise.reason === "playback");
    expect(playback?.kind).toBe("voice");
    expect(playback?.decoy).toBe(true);
    expect(playback?.position).toEqual(decoy);
    expect(playback?.intensity).toBeGreaterThan(0.4);
  });

  it("refuses to play while recording", () => {
    const harness = build();
    harness.recorder.press();
    harness.advance(0.4);
    expect(harness.recorder.play([1, 0, 0])).toBeNull();
  });

  it("cycles the three filters", () => {
    const harness = build();
    expect(harness.recorder.snapshot().filter).toBe("mid");
    expect(harness.recorder.cycleFilter()).toBe("high");
    expect(harness.recorder.cycleFilter()).toBe("low");
    expect(filterShape("low").type).toBe("lowpass");
    expect(filterShape("high").frequency).toBeGreaterThan(filterShape("low").frequency);
  });

  it("scores two takes of the same room above two different rooms", () => {
    const harness = build();
    const first = recordOne(harness);
    harness.recorder.press();
    harness.advance(0.4);
    for (let index = 0; index < 8; index += 1) harness.advance(0.5, 0.6, 140);
    const same = harness.recorder.selected() as RecorderClip;
    harness.recorder.press();
    harness.advance(0.4);
    for (let index = 0; index < 8; index += 1) harness.advance(0.5, 0.05, 20);
    const different = harness.recorder.selected() as RecorderClip;
    expect(harness.recorder.compare(first, same)).toBeGreaterThan(harness.recorder.compare(first, different));
  });
});

describe("the three test puzzles", () => {
  it("gives every puzzle a text and a visual alternative", () => {
    expect(ECHO_PUZZLES).toHaveLength(3);
    for (const puzzle of ECHO_PUZZLES) {
      expect(puzzle.alternatives.some((alternative) => alternative.channel === "text")).toBe(true);
      expect(puzzle.alternatives.some((alternative) => alternative.channel === "visual")).toBe(true);
    }
  });

  it("makes the answer derivable from the non-audio clues", () => {
    for (const puzzle of ECHO_PUZZLES) {
      expect(deriveFromClue(puzzle), `${puzzle.id} cannot be solved without hearing`).toBe(true);
    }
  });

  it("accepts the right answer and rejects a wrong one", () => {
    const session = new PuzzleSession();
    expect(session.attempt("wall_calibration", "wall_c").solved).toBe(true);
    expect(session.isSolved("wall_calibration")).toBe(true);
    expect(session.attempt("three_vessels", "stone,clay,metal").solved).toBe(false);
    expect(session.attempt("three_vessels", " Metal, Clay , Stone ").solved).toBe(true);
    expect(session.attempt("decoy_gate", "place_recording_at_decoy").solved).toBe(true);
    expect(session.solved()).toHaveLength(3);
  });

  it("normalises answers so casing and spacing do not matter", () => {
    expect(normaliseAnswer(" Metal,  Clay ,Stone ")).toBe("metal,clay,stone");
  });
});
