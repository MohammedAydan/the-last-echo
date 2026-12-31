import { describe, expect, it } from "vitest";
import { PIT_STAIR_NOTCH, createRelief } from "./relief.js";
import { EDGE_RISER, EDGE_TREAD, createEdgeRidge } from "./ridge.js";

const bounds = { x: 800, z: 120 };
const cuts = [
  { x0: 3, x1: 21, z0: 1, z1: 13 },
  { x0: -8, x1: 3, z0: 6.8, z1: 10.2 },
];
const ridge = createEdgeRidge(bounds);
const relief = createRelief({ bounds, cuts, notch: PIT_STAIR_NOTCH });
const ground = (x: number, z: number): number => relief(x, z) + ridge(x, z);

describe("the worked edge", () => {
  it("is zero at the boundary, so the far ground still meets the plateau", () => {
    expect(Math.abs(ridge(0, bounds.z / 2 - 0.001))).toBeLessThan(0.02);
    expect(Math.abs(ridge(bounds.x / 2 - 0.001, 0))).toBeLessThan(0.02);
  });

  it("is zero inside 34 m, so nothing in the pocket is moved", () => {
    let worst = 0;
    for (let x = -29; x <= 29; x += 0.5) {
      for (let z = -19; z <= 19; z += 0.5) worst = Math.max(worst, Math.abs(ridge(x, z)));
    }
    console.log(`largest ridge height inside the pocket: ${worst.toFixed(4)} m`);
    expect(worst).toBe(0);
  });

  it("climbs one 1.2 m course per 4.5 m tread", () => {
    // Measured as the face's mean climb rather than as the position of its edges:
    // the edge between two courses is filleted now, and the tread boundaries
    // wander by design, so a search for the edges finds the wander and not the
    // courses. The climb per metre is what the courses are.
    const from = 42, to = 24;             // inside the face, clear of the rim and the crest
    const climb = ridge(0, from) - ridge(0, to);
    const perMetre = climb / (from - to);
    console.log(`face climb ${climb.toFixed(3)} m over ${from - to} m: ${perMetre.toFixed(4)} m per metre, expected ${(EDGE_RISER / EDGE_TREAD).toFixed(4)}`);
    expect(perMetre).toBeGreaterThan(0.15);
    expect(perMetre).toBeLessThan(0.3);
    // Whole courses: the face is a number of risers deep, not a fraction of one.
    const courses = climb / EDGE_RISER;
    expect(Math.abs(courses - Math.round(courses))).toBeLessThan(0.05);
    // Not asserted as monotone: the crest caps the benches and the tread
    // boundaries wander, so the face dips by up to two centimetres where the cap
    // takes over. What has to hold is that it has no step in it - the test below.
  });

  it("has no step in it, so two cells sample the same surface", () => {
    // The invariant the boundary fix rests on: no 2 cm sample climbs more than a
    // fifth of a riser. A staircase fails this at every course edge.
    let worst = 0;
    let previous = ridge(0, 60);
    for (let z = 60; z > 18; z -= 0.02) {
      const height = ridge(0, z);
      worst = Math.max(worst, Math.abs(height - previous));
      previous = height;
    }
    expect(worst).toBeLessThan(EDGE_RISER / 5);
  });

  it("keeps a crest for the skyline to sit on", () => {
    // The crest is the whole skyline from the eye at the spawn. The benches are
    // cut under it and must not lower it.
    let low = 1e9;
    let high = -1e9;
    for (let x = -390; x <= 390; x += 1) {
      const crest = ridge(x, 60 - 10);
      low = Math.min(low, crest);
      high = Math.max(high, crest);
    }
    console.log(`crest at 10 m inside, along 780 m of edge: ${low.toFixed(2)} to ${high.toFixed(2)} m`);
    expect(low).toBeGreaterThanOrEqual(2 * EDGE_RISER - 0.01);
    expect(high).toBeLessThanOrEqual(3 * EDGE_RISER + 0.01);
    expect(high - low).toBeGreaterThanOrEqual(EDGE_RISER - 0.01);
  });

  it("puts steps in the ground the player looks at, not just in a profile", () => {
    // From the eye at the spawn, the skyline against the sky and the number of
    // times it steps. A smooth bank gives a smooth line; a benched face gives a
    // line that steps.
    const ex = -2.5;
    const ez = -7;
    const eye = ground(ex, ez) + 1.7;
    const elevation: number[] = [];
    for (let a = 0; a < 360; a += 0.5) {
      const rad = (a * Math.PI) / 180;
      const dx = Math.cos(rad);
      const dz = Math.sin(rad);
      let best = -90;
      for (let d = 1; d <= 300; d += 0.5) {
        const x = ex + dx * d;
        const z = ez + dz * d;
        if (Math.abs(x) > bounds.x / 2 || Math.abs(z) > bounds.z / 2) break;
        const e = (Math.atan2(ground(x, z) - eye, d) * 180) / Math.PI;
        if (e > best) best = e;
      }
      elevation.push(best);
    }
    const low = Math.min(...elevation);
    const high = Math.max(...elevation);
    let steps = 0;
    for (let i = 1; i < elevation.length; i += 1) if (Math.abs(elevation[i]! - elevation[i - 1]!) > 0.05) steps += 1;
    console.log(`skyline from the spawn: ${low.toFixed(2)} to ${high.toFixed(2)} deg, range ${(high - low).toFixed(2)}, ${steps} steps over 0.05 deg`);
    expect(high - low).toBeGreaterThan(2.5);
    expect(steps).toBeGreaterThan(20);
  });
});
