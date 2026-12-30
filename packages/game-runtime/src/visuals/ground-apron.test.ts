import { describe, expect, it } from "vitest";
import { GROUND_KINDS, surfaceForGround } from "@echo/gameplay";
import { APRON_OPTIONS, apronWeight, distanceToCuts, groundKindForApron, wanderAt, type ApronCut } from "./ground-apron.js";

const cut: ApronCut = { x0: 0, x1: 20, z0: 0, z1: 10 };

describe("distanceToCuts", () => {
  it("is negative inside a cut and positive outside it", () => {
    expect(distanceToCuts([cut], 10, 5)).toBeLessThan(0);
    expect(distanceToCuts([cut], 10, 15)).toBeCloseTo(5, 6);
    expect(distanceToCuts([cut], -3, 5)).toBeCloseTo(3, 6);
  });

  it("measures to the corner, not to an axis", () => {
    // Three metres out in x and four in z is five from the corner.
    expect(distanceToCuts([cut], -3, 14)).toBeCloseTo(5, 6);
  });

  it("takes the nearest of several cuts", () => {
    const far: ApronCut = { x0: 100, x1: 110, z0: 100, z1: 110 };
    expect(distanceToCuts([cut, far], 10, 15)).toBeCloseTo(5, 6);
  });
});

describe("apronWeight", () => {
  const at = (x: number, z: number): number => apronWeight([cut], x, z);

  it("is gravel well inside the apron and sand well outside it", () => {
    // Two metres off the cut: inside the six metre apron and outside the wander.
    expect(at(10, 4)).toBeGreaterThan(0.99);
    // Twenty metres off it: open plateau.
    expect(at(10, 30)).toBeLessThan(0.01);
  });

  it("does not put a straight line where the offset was", () => {
    // Along the offset contour (z = 15, six metres off the cut) the weight must
    // move: a constant value there is the rectangle test wearing a smoothstep.
    const values: number[] = [];
    for (let x = -20; x <= 40; x += 0.5) values.push(at(x, 15));
    const spread = Math.max(...values) - Math.min(...values);
    expect(spread).toBeGreaterThan(0.3);
    // And it has to cross the middle in both directions along that line.
    expect(values.some((v) => v > 0.5) && values.some((v) => v < 0.5)).toBe(true);
  });

  it("stays in range and is smooth", () => {
    for (let x = -20; x <= 40; x += 0.25) {
      const value = at(x, 15);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
    }
    // No step bigger than the band over a quarter metre.
    for (let x = -20; x <= 39.5; x += 0.25) {
      expect(Math.abs(at(x + 0.25, 15) - at(x, 15))).toBeLessThan(0.5);
    }
  });

  it("wanders by about the stated amplitude, not by more", () => {
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    for (let x = -60; x <= 60; x += 0.5) {
      for (let z = -60; z <= 60; z += 0.5) {
        const w = wanderAt(x, z, APRON_OPTIONS.noiseMetres);
        min = Math.min(min, w);
        max = Math.max(max, w);
      }
    }
    expect(min).toBeGreaterThanOrEqual(-1);
    expect(max).toBeLessThanOrEqual(1);
    expect(max - min).toBeGreaterThan(1);
  });

  it("is deterministic", () => {
    expect(at(3.3, 17.2)).toBe(at(3.3, 17.2));
  });
});

describe("groundKindForApron", () => {
  it("answers in the vocabulary the footstep model actually speaks", () => {
    // This is the assertion that was missing for a whole branch. `groundKindAt`
    // answered "sand", `surfaceForGround` knows ripples, dust and gravel, and it
    // threw from inside the step - so the player travelled 19 cm in two seconds
    // and all 793 tests passed. A type annotation stops a new word; this stops
    // the mapping being wrong at run time, and both were needed.
    for (const weight of [0, 0.25, 0.49, 0.5, 0.75, 1]) {
      const kind = groundKindForApron(weight);
      expect(GROUND_KINDS).toContain(kind);
      expect(() => surfaceForGround(kind)).not.toThrow();
    }
  });

  it("is the sand take off the apron and the gravel take on it", () => {
    expect(surfaceForGround(groundKindForApron(0))).toBe("sand");
    expect(surfaceForGround(groundKindForApron(1))).toBe("gravel");
    expect(groundKindForApron(0.49)).not.toBe(groundKindForApron(0.5));
  });
});
