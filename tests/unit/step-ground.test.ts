/**
 * The step carries the ground it landed on, not the name of the ground.
 *
 * A surface name says what the ground is made of. Wind ripples are a wave field
 * about 1.45 cm high, so on the plateau one foot lands on a crest and the next in
 * a trough - the same sand, a different step. This measures the drop from the
 * collision world's own height at the foot and holds the sound to it.
 */
import { describe, expect, it } from "vitest";
import {
  CollisionWorld,
  IDLE_INPUT,
  PlayerController,
  type FootstepEvent,
  type PlayerInput,
} from "@echo/gameplay";
import {
  GROUND_DROP_GAIN_DB,
  GROUND_DROP_PITCH_CENTS,
  GROUND_DROP_REFERENCE_M,
  NO_GROUND_TONE,
  groundToneFor,
} from "@echo/audio-system";

const input = (overrides: Partial<PlayerInput> = {}): PlayerInput => ({ ...IDLE_INPUT, ...overrides });

/** A ripple train: 0.72 m crest to crest, 1.45 cm high, like the plateau's. */
const RIPPLE_WAVELENGTH = 0.72;
const RIPPLE_AMPLITUDE = 0.0145;

const rippleHeight = (x: number): number =>
  Math.sin((x / RIPPLE_WAVELENGTH) * Math.PI * 2) * RIPPLE_AMPLITUDE;

/** Walk a straight line over a ground height field and collect the steps. */
const walkOver = (height: (x: number, z: number) => number, seconds: number): FootstepEvent[] => {
  const world = new CollisionWorld([], height, () => "sand");
  const controller = new PlayerController({ world, spawn: [0, 0, 0], yaw: 0 });
  const steps: FootstepEvent[] = [];
  for (let frame = 0; frame < seconds * 60; frame += 1) {
    const step = controller.update(1 / 60, input({ forward: 1 }));
    if (step !== null) steps.push(step);
  }
  return steps;
};

describe("the ground under the foot", () => {
  it("reports a drop that alternates on rippled sand", () => {
    const steps = walkOver((x) => rippleHeight(x), 4);
    // The first step has no previous foot to compare with: a walk that starts on
    // a crest is not a step that fell.
    expect(steps[0]?.ground).toBeUndefined();
    const drops = steps
      .slice(1)
      .map((step) => step.ground?.dropM ?? 0)
      .filter((drop) => Math.abs(drop) > 1e-9);
    expect(drops.length).toBeGreaterThan(4);
    // A wave field: the sign flips from foot to foot, which is the whole point -
    // a slope would keep one sign and a flat floor would have no drop at all.
    let flips = 0;
    for (let index = 1; index < drops.length; index += 1) {
      if (Math.sign(drops[index] as number) !== Math.sign(drops[index - 1] as number)) flips += 1;
    }
    expect(flips / (drops.length - 1)).toBeGreaterThan(0.5);
  });

  it("reports no drop on a flat floor", () => {
    const steps = walkOver(() => 0, 3);
    expect(steps.length).toBeGreaterThan(2);
    for (const step of steps.slice(1)) {
      expect(Math.abs(step.ground?.dropM ?? 0)).toBeLessThan(1e-6);
    }
  });

  it("carries the drop over the stride as a slope", () => {
    const steps = walkOver((x) => rippleHeight(x), 4);
    for (const step of steps.slice(1)) {
      const ground = step.ground;
      if (ground === undefined) continue;
      expect(Math.abs(ground.slopeRad)).toBeLessThan(0.2);
      // The slope is the drop over the distance the foot travelled, so the two
      // cannot disagree in sign.
      if (Math.abs(ground.dropM) > 1e-6) expect(Math.sign(ground.slopeRad)).toBe(Math.sign(ground.dropM));
    }
  });
});

describe("the tone the ground adds", () => {
  it("is nothing when there is no ground to report or the ground is flat", () => {
    expect(groundToneFor(undefined)).toEqual(NO_GROUND_TONE);
    expect(groundToneFor({ dropM: 0 })).toEqual(NO_GROUND_TONE);
    expect(groundToneFor({ dropM: Number.NaN })).toEqual(NO_GROUND_TONE);
  });

  it("makes the foot that went into a trough the louder, duller one", () => {
    const trough = groundToneFor({ dropM: -GROUND_DROP_REFERENCE_M });
    const crest = groundToneFor({ dropM: GROUND_DROP_REFERENCE_M });
    expect(trough.gainDb).toBeCloseTo(GROUND_DROP_GAIN_DB, 6);
    expect(trough.pitchCents).toBeCloseTo(GROUND_DROP_PITCH_CENTS, 6);
    expect(crest.gainDb).toBeCloseTo(-GROUND_DROP_GAIN_DB, 6);
    expect(crest.pitchCents).toBeCloseTo(-GROUND_DROP_PITCH_CENTS, 6);
  });

  it("clamps at one reference, so a hill is not heard as a hole", () => {
    const steep = groundToneFor({ dropM: -5 });
    expect(steep.gainDb).toBeCloseTo(GROUND_DROP_GAIN_DB, 6);
    expect(steep.pitchCents).toBeCloseTo(GROUND_DROP_PITCH_CENTS, 6);
  });

  it("rises with the drop, with no flat spot in the middle", () => {
    const drops = [-0.02, -0.0145, -0.01, 0, 0.01, 0.0145, 0.02];
    const gains = drops.map((dropM) => groundToneFor({ dropM }).gainDb);
    for (let index = 1; index < gains.length; index += 1) {
      expect(gains[index] as number).toBeLessThan(gains[index - 1] as number);
    }
  });
});
