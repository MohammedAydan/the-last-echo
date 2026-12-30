import { describe, expect, it } from "vitest";
import { PIT_STAIR_NOTCH, PLATEAU_BENCHES, createRelief } from "@echo/terrain";
import { STEP_HEIGHT } from "@echo/gameplay";
import { ROCK_SLAB_METRES, createRockMask } from "./rock-mask.js";

const bounds = { x: 800, z: 120 };
const cuts = [
  { x0: 3, x1: 21, z0: 1, z1: 13 },
  { x0: -8, x1: 3, z0: 6.8, z1: 10.2 },
];
const plain = createRelief({ bounds, cuts });
const benched = createRelief({ bounds, cuts, notch: PIT_STAIR_NOTCH, benches: PLATEAU_BENCHES });

describe("the worked edge", () => {
  it("leaves the pocket the player walks in exactly as it was", () => {
    // 58 by 38 m around the camp, which is where the props are. A bench that
    // reached inside it would wall off what is behind it: a 1.2 m riser is 3.4
    // times STEP_HEIGHT.
    let worst = 0;
    let worstAt: [number, number] = [0, 0];
    // Strictly inside: the bench run begins at the pocket's own edge, z 19, so
    // the edge itself is where the first tread starts and is not part of the
    // pocket.
    for (let x = -28.9; x < 29; x += 0.5) {
      for (let z = -18.9; z < 19; z += 0.5) {
        if (x > 0.9 && x < 3.5 && z > 3.4 && z < 5.8) continue; // the stair notch
        const difference = Math.abs(benched(x, z) - plain(x, z));
        if (difference > worst) {
          worst = difference;
          worstAt = [x, z];
        }
      }
    }
    console.log(`largest change inside the pocket: ${worst.toFixed(4)} m at ${worstAt.join(", ")}`);
    expect(worst).toBeLessThan(1e-9);
  });

  it("steps down three times, by 1.2 m over 4.5 m treads, outwards", () => {
    const heights = [19.1, 23.4, 23.6, 27.9, 28.1, 40].map((z) => benched(0, z));
    console.log(`treads going out: ${heights.map((h) => h.toFixed(2)).join(", ")}`);
    expect(heights[0]).toBeCloseTo(0, 2);
    expect(heights[1]).toBeCloseTo(0, 2);
    expect(heights[2]).toBeCloseTo(-1.2, 2);
    expect(heights[4]).toBeCloseTo(-2.4, 2);
    expect(heights[5]).toBeCloseTo(-3.6, 2);
    expect(Math.abs(heights[2]! - heights[1]!)).toBeLessThan(STEP_HEIGHT * 4);
  });

  it("comes back to zero at the rim, so the far ground still meets it", () => {
    // The edge fade is what keeps the join honest: the far field was baked to a
    // plateau edge at zero, and a bench that ran off the end of the world would
    // put a 3.6 m step into that seam.
    const edge = benched(0, bounds.z / 2 - 0.01);
    console.log(`at the rim: ${edge.toFixed(3)}`);
    expect(Math.abs(edge)).toBeLessThan(0.1);
  });

  it("makes the rock read as bands instead of as speckle", () => {
    // The number the benches exist for. The rock mask is a function of the
    // relief, so cutting benches into the ground exposes them with no second
    // edit - and the patch count is how that shows up: 727 separate patches of
    // rock on the plain field, 102 with the benches in.
    const count = (relief: (x: number, z: number) => number): number => {
      const mask = createRockMask({ bounds, relief });
      const n = 200;
      const m = 120;
      const grid: number[][] = [];
      for (let j = 0; j < m; j += 1) {
        const row: number[] = [];
        for (let i = 0; i < n; i += 1) row.push(mask.at(-100 + i, -60 + j) ? 1 : 0);
        grid.push(row);
      }
      const seen = grid.map((row) => row.map(() => false));
      let patches = 0;
      for (let j = 0; j < m; j += 1) {
        for (let i = 0; i < n; i += 1) {
          if (!grid[j]?.[i] || seen[j]?.[i]) continue;
          patches += 1;
          const stack: [number, number][] = [[i, j]];
          seen[j]![i] = true;
          while (stack.length > 0) {
            const [ci, cj] = stack.pop()!;
            for (const [di, dj] of [
              [1, 0],
              [-1, 0],
              [0, 1],
              [0, -1],
            ] as const) {
              const ni = ci + di;
              const nj = cj + dj;
              if (ni < 0 || nj < 0 || ni >= n || nj >= m || !grid[nj]?.[ni] || seen[nj]?.[ni]) continue;
              seen[nj]![ni] = true;
              stack.push([ni, nj]);
            }
          }
        }
      }
      return patches;
    };
    const before = count(plain);
    const after = count(benched);
    console.log(`rock patches over 200 x 120 m: ${before} plain, ${after} benched`);
    expect(after).toBeLessThan(before / 2);
  });

  it("gives the ground slabs a rock band the eye can follow", () => {
    const mask = createRockMask({ bounds, relief: benched });
    let rockSlabs = 0;
    let total = 0;
    for (let x = -400 + 8; x < 400; x += 16) {
      for (let z = -60 + 8; z < 60; z += 16) {
        total += 1;
        if (mask.fractionAt(x, z, ROCK_SLAB_METRES) >= 0.5) rockSlabs += 1;
      }
    }
    console.log(`ground slabs: ${rockSlabs} of ${total} rock = ${((rockSlabs / total) * 100).toFixed(1)} percent`);
    expect(rockSlabs).toBeGreaterThan(0);
  });
});
