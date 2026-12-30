import { describe, expect, it } from "vitest";
import { createRelief } from "@echo/terrain";
import { ROCK_SLAB_METRES, createRockMask } from "./rock-mask.js";

const bounds = { x: 800, z: 120 };
const cuts = [
  { x0: 3, x1: 21, z0: 1, z1: 13 },
  { x0: -8, x1: 3, z0: 6.8, z1: 10.2 },
];
const relief = createRelief({ bounds, cuts });
const mask = createRockMask({ bounds, relief });

describe("where the limestone is bare", () => {
  it("covers a third of the plateau by the point rule, which is what the field supports", () => {
    // The number this change was chosen on was 42.1 percent, read off the far
    // mesh at its own vertex spacing. The field the clipmap draws is finer and
    // its measured figure is 33.5. The band is wide because the exact figure
    // moves with the noise seed; the point of the test is that the threshold
    // was not set by eye, not that it lands on a particular decimal.
    console.log(`rock covers ${(mask.coverage * 100).toFixed(1)} percent of the plateau by the point rule`);
    expect(mask.coverage).toBeGreaterThan(0.25);
    expect(mask.coverage).toBeLessThan(0.45);
  });

  it("decides a ground slab without scattering single slabs through the sand", () => {
    // The ground is drawn one surface per 16 m slab, so this is the rule that
    // reaches pixels. Deciding at the slab centre instead leaves isolated slabs
    // of rock standing in sand - measured at 12 of 399 - which reads as noise.
    const size = 16;
    const cols: number[] = [];
    for (let x = -bounds.x / 2; x < bounds.x / 2; x += size) cols.push(x);
    const rows: number[] = [];
    for (let z = -bounds.z / 2; z < bounds.z / 2; z += size) rows.push(z);
    const grid = rows.map((z) =>
      cols.map((x) => {
        const cx = x + size / 2;
        const cz = z + size / 2;
        for (const cut of cuts) if (cx > cut.x0 && cx < cut.x1 && cz > cut.z0 && cz < cut.z1) return null;
        return mask.fractionAt(cx, cz, ROCK_SLAB_METRES) >= 0.5 ? 1 : 0;
      }),
    );
    let isolated = 0;
    let rock = 0;
    for (let j = 0; j < grid.length; j += 1) {
      for (let i = 0; i < cols.length; i += 1) {
        if (grid[j]?.[i] !== 1) continue;
        rock += 1;
        const around = [grid[j - 1]?.[i], grid[j + 1]?.[i], grid[j]?.[i - 1], grid[j]?.[i + 1]];
        if (!around.some((v) => v === 1)) isolated += 1;
      }
    }
    console.log(`slab rule: ${rock} rock slabs of ${grid.flat().filter((v) => v !== null).length}, ${isolated} isolated`);
    expect(isolated).toBe(0);
  });

  it("is rock along the rim, which is the cliff a player sees as the horizon", () => {
    // Judged the way the ground is drawn, over a slab, not at a point.
    expect(mask.fractionAt(0, 58, ROCK_SLAB_METRES)).toBe(1);
    expect(mask.fractionAt(398, 0, ROCK_SLAB_METRES)).toBe(1);
    expect(mask.fractionAt(0, -58, ROCK_SLAB_METRES)).toBe(1);
    // And the slab rule does not hand the flat middle to rock: the slab the camp
    // stands on is 9 percent rock, well under the half it would need.
    expect(mask.fractionAt(0, 0, ROCK_SLAB_METRES)).toBeLessThan(0.5);
  });

  it("leaves the flat middle to the sand", () => {
    // The camp's own ground is the flattest part of the plateau, and it is where
    // the sand is deepest. A rock there would be a rock in the middle of a
    // clearing, not a plateau.
    let rockAtCamp = 0;
    let samples = 0;
    for (let x = -29; x <= 29; x += 1) {
      for (let z = -19; z <= 19; z += 1) {
        if (mask.at(x, z)) rockAtCamp += 1;
        samples += 1;
      }
    }
    console.log(`rock inside the camp's own 58 x 38 m: ${((rockAtCamp / samples) * 100).toFixed(1)} percent`);
    expect(rockAtCamp / samples).toBeLessThan(0.5);
  });

  it("follows the ground rather than a fixed picture", () => {
    // A flat plateau has no rise to expose, so a mask on one is almost all rim.
    const flat = createRockMask({ bounds, relief: () => 0 });
    console.log(`on a flat field: ${(flat.coverage * 100).toFixed(1)} percent, against ${(mask.coverage * 100).toFixed(1)} on the real relief`);
    expect(flat.coverage).toBeLessThan(mask.coverage);
  });
});
