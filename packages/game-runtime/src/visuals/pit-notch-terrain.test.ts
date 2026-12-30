import { describe, expect, it } from "vitest";
import { PIT_STAIR_NOTCH, createRelief } from "@echo/terrain";
import { STEP_HEIGHT } from "@echo/gameplay";

const bounds = { x: 800, z: 120 };
const cuts = [
  { x0: 3, x1: 21, z0: 1, z1: 13 },
  { x0: -8, x1: 3, z0: 6.8, z1: 10.2 },
];
const relief = createRelief({ bounds, cuts, notch: PIT_STAIR_NOTCH });
const Z = 4.6;

describe("the way down into the pit", () => {
  it("is a fall of 1.28 m at the stair head, not a walk", () => {
    const plateau = relief(1.35, Z);
    const head = relief(1.45, Z);
    console.log(`plateau ${plateau.toFixed(3)}, stair head ${head.toFixed(3)}, drop ${(plateau - head).toFixed(3)}`);
    expect(plateau).toBeGreaterThan(-0.1);
    expect(head).toBeCloseTo(-PIT_STAIR_NOTCH.drop, 2);
  });

  it("takes every riser under STEP_HEIGHT, so it is walked and not jumped", () => {
    // Sampled at the resolution the clipmap draws (0.15 m), which is finer than
    // the 0.2667 m tread, so no step can hide between two samples.
    const rises: number[] = [];
    // From the stair head down: the entry itself is a fall and is measured by the
    // first test, not counted as a riser.
    let previous = relief(PIT_STAIR_NOTCH.x0 + 0.001, Z);
    for (let x = PIT_STAIR_NOTCH.x0; x <= PIT_STAIR_NOTCH.x1; x += 0.05) {
      const height = relief(x, Z);
      const rise = previous - height;
      if (rise > 0.01) rises.push(rise);
      previous = height;
    }
    const worst = Math.max(...rises);
    console.log(`${rises.length} risers, worst ${worst.toFixed(3)} m against STEP_HEIGHT ${STEP_HEIGHT}`);
    expect(worst).toBeLessThan(STEP_HEIGHT);
    expect(rises.length).toBe(6);
  });

  it("lands on the pit floor at the pit's own west wall", () => {
    const atWall = relief(3.1, Z);
    console.log(`at the wall x ${PIT_STAIR_NOTCH.x1}: ${atWall.toFixed(3)} against the pit floor -2.8`);
    expect(atWall).toBeCloseTo(-2.8, 2);
  });

  it("leaves the plateau either side of the trench alone", () => {
    // The trench is 1.40 m wide in z, from 3.90 to 5.30, and the ground outside
    // it is the ground it was: a notch that bled sideways would be a bowl.
    expect(relief(2.0, 3.5)).toBeGreaterThan(-0.2);
    expect(relief(2.0, 5.7)).toBeGreaterThan(-0.2);
    expect(relief(1.0, Z)).toBeGreaterThan(-0.2);
  });

  it("has open sky over the flight, which is the headroom the controller needs", () => {
    // Nothing is above the trench: the plateau stops at x0 and the ground inside
    // it is the flight itself. The check is that the terrain one capsule width to
    // either side of the centre line is the trench floor, not a wall standing in
    // the 1.40 m opening.
    for (let x = 1.5; x < 2.95; x += 0.1) {
      const centre = relief(x, Z);
      const left = relief(x, Z - 0.35);
      const right = relief(x, Z + 0.35);
      expect(Math.abs(left - centre)).toBeLessThan(0.05);
      expect(Math.abs(right - centre)).toBeLessThan(0.05);
    }
  });
});
