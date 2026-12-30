/**
 * The reserved-slot invariant, tested where it lives.
 *
 * The seeded marks and the walking ring share one print buffer, and the rule is
 * that the ring can never reach a seeded slot: a week-old drag mark must not
 * vanish because somebody walked over it. The renderer path that uses this
 * needs a graphics device and a frame loop to exercise, and neither exists in a
 * unit test, so the policy is a small pure module and this is the harness the
 * layer never had.
 *
 * The last test is the one that matters: a simulated buffer, seeded, walked over
 * three times round the ring, with the seeded region required to come out
 * byte-identical.
 */
import { describe, expect, it } from "vitest";
import { createPrintSlots } from "../../packages/game-runtime/src/visuals/print-slots.js";

const PRINT_VERTS = 24;
const PRINT_CAPACITY = 64;

describe("print slots", () => {
  it("keeps the ring inside its own region however far it wraps", () => {
    const slots = createPrintSlots(270, PRINT_CAPACITY);
    const [liveStart, liveEnd] = slots.liveRegion;
    expect(liveStart).toBe(270);
    expect(liveEnd).toBe(270 + PRINT_CAPACITY);
    for (let step = 0; step < PRINT_CAPACITY * 3 + 7; step += 1) {
      const slot = slots.next();
      expect(slot).toBeGreaterThanOrEqual(liveStart);
      expect(slot).toBeLessThan(liveEnd);
    }
  });

  it("never returns a seeded slot, at any seed count", () => {
    for (const seedCount of [0, 1, 63, 64, 270, 512]) {
      const slots = createPrintSlots(seedCount, PRINT_CAPACITY);
      for (let step = 0; step < PRINT_CAPACITY * 2; step += 1) {
        expect(slots.next()).toBeGreaterThanOrEqual(seedCount);
      }
    }
  });

  it("visits every live slot once per cycle, in order", () => {
    const slots = createPrintSlots(10, 4);
    const seen = [slots.next(), slots.next(), slots.next(), slots.next()];
    expect(seen).toEqual([10, 11, 12, 13]);
    expect(slots.next()).toBe(10);
  });

  it("leaves the seeded region byte-identical after three laps of walking", () => {
    const slots = createPrintSlots(270, PRINT_CAPACITY);
    // One float per vertex channel: four components, alpha in the fourth.
    const colours = new Float32Array(slots.total * PRINT_VERTS * 4);
    const [seedStart, seedEnd] = slots.seededRegion;
    const [liveStart, liveEnd] = slots.liveRegion;
    for (let slot = seedStart; slot < seedEnd; slot += 1) {
      for (let vertex = 0; vertex < PRINT_VERTS; vertex += 1) {
        colours[(slot * PRINT_VERTS + vertex) * 4 + 3] = 0.1 + ((slot * 7 + vertex) % 100) / 1000;
      }
    }
    const before = colours.slice(seedStart * PRINT_VERTS * 4, seedEnd * PRINT_VERTS * 4);

    // Three full laps, writing the way the layer writes: the returned slot's
    // vertices, and nothing else.
    for (let step = 0; step < PRINT_CAPACITY * 3; step += 1) {
      const slot = slots.next();
      for (let vertex = 0; vertex < PRINT_VERTS; vertex += 1) {
        colours[(slot * PRINT_VERTS + vertex) * 4 + 3] = 0.9;
      }
    }

    const after = colours.slice(seedStart * PRINT_VERTS * 4, seedEnd * PRINT_VERTS * 4);
    expect(Array.from(after)).toEqual(Array.from(before));
    // And the ring did write: every live slot is at full alpha, so the test is
    // not passing because nothing happened.
    for (let slot = liveStart; slot < liveEnd; slot += 1) {
      expect(colours[(slot * PRINT_VERTS) * 4 + 3]).toBeCloseTo(0.9, 6);
    }
  });

  it("gives a layer with no seeds the whole buffer", () => {
    const slots = createPrintSlots(0, PRINT_CAPACITY);
    expect(slots.seededRegion).toEqual([0, 0]);
    expect(slots.liveRegion).toEqual([0, PRINT_CAPACITY]);
    expect(slots.next()).toBe(0);
  });
});
