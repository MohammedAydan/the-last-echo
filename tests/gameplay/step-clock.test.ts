/**
 * One clock for the footfall.
 *
 * The step, the eye and the sound used to be three readers of two clocks: the
 * footstep fired from the stride accumulator, the head bob from
 * `sin(travelled * frequency)` with a frequency that rose with speed, and the
 * sound from whichever of those it was handed. At a walk the bob came round
 * every 2.36 m while a foot planted every 0.78 m, so the eye and the sound
 * agreed only by luck and drifted apart the moment the player changed pace.
 *
 * These tests hold the accumulator as the only source: every footfall is at the
 * bottom of the bob, the bob peaks between footfalls, and the phase at the
 * plant does not depend on how fast the player is going.
 */
import { describe, expect, it } from "vitest";
import { CollisionWorld, HEAD_BOB_AMPLITUDE, IDLE_INPUT, PlayerController, type PlayerInput } from "@echo/gameplay";

const ground = (): CollisionWorld => new CollisionWorld([]);

const input = (overrides: Partial<PlayerInput> = {}): PlayerInput => ({ ...IDLE_INPUT, ...overrides });

/** Walk or jog in a straight line, collecting the bob at every footfall. */
const walk = (jog: boolean, frames: number) => {
  const controller = new PlayerController({ world: ground(), spawn: [0, 0, 0], yaw: 0 });
  const atPlant: number[] = [];
  let lowest = Number.POSITIVE_INFINITY;
  let highest = Number.NEGATIVE_INFINITY;
  for (let frame = 0; frame < frames; frame += 1) {
    const step = controller.update(1 / 60, input({ forward: 1, jog }));
    const bob = controller.headBob();
    if (step !== null) atPlant.push(bob);
    if (frame > 30) {
      lowest = Math.min(lowest, bob);
      highest = Math.max(highest, bob);
    }
  }
  return { controller, atPlant, lowest, highest };
};

/**
 * How far past the bottom a plant can read, in units of the amplitude.
 *
 * The step fires on the frame the accumulator crosses the stride, so by the
 * time anything reads the eye the foot planted up to one frame of travel ago:
 * at 4.4 m/s and 60 Hz that is 0.073 m of a 1.05 m jog stride, a phase of 0.07,
 * which puts the eye at 0.91 of the way down rather than all the way. That is
 * the frame's granularity, not a second clock, and the bound says so.
 */
const PLANT_TOLERANCE = 0.88;

describe("the step's clock", () => {
  it("puts every footfall at the bottom of the bob", () => {
    const { atPlant } = walk(false, 600);
    expect(atPlant.length).toBeGreaterThan(8);
    for (const bob of atPlant) {
      expect(bob).toBeLessThanOrEqual(-HEAD_BOB_AMPLITUDE.stand * PLANT_TOLERANCE);
      expect(bob).toBeGreaterThanOrEqual(-HEAD_BOB_AMPLITUDE.stand);
    }
  });

  it("lifts the eye between footfalls", () => {
    const { lowest, highest } = walk(false, 600);
    expect(lowest).toBeCloseTo(-HEAD_BOB_AMPLITUDE.stand, 3);
    expect(highest).toBeCloseTo(HEAD_BOB_AMPLITUDE.stand, 3);
  });

  it("plants at the same phase whether walking or jogging", () => {
    const walking = walk(false, 600);
    const jogging = walk(true, 600);
    // A different cadence: more plants per second when jogging.
    expect(jogging.atPlant.length).toBeGreaterThan(walking.atPlant.length);
    // The same phase at the plant, because the phase is not a function of speed.
    for (const bob of jogging.atPlant) {
      expect(bob).toBeLessThanOrEqual(-HEAD_BOB_AMPLITUDE.stand * PLANT_TOLERANCE);
      expect(bob).toBeGreaterThanOrEqual(-HEAD_BOB_AMPLITUDE.stand);
    }
  });

  it("crouches lower and steps shorter", () => {
    const controller = new PlayerController({ world: ground(), spawn: [0, 0, 0], yaw: 0 });
    let plants = 0;
    let deepest = 0;
    for (let frame = 0; frame < 600; frame += 1) {
      const step = controller.update(1 / 60, input({ forward: 1, crouch: true }));
      if (step !== null) {
        plants += 1;
        deepest = Math.min(deepest, controller.headBob());
      }
    }
    expect(plants).toBeGreaterThan(3);
    expect(deepest).toBeCloseTo(-HEAD_BOB_AMPLITUDE.crouch, 6);
  });
});
