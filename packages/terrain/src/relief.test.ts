import { describe, expect, it } from "vitest";
import { createRelief, type Cut } from "./relief.js";

const bounds = { x: 200, z: 200 };

describe("createRelief", () => {
  it("is deterministic", () => {
    const relief = createRelief({ bounds });
    expect(relief(12.5, -30.25)).toBe(relief(12.5, -30.25));
  });

  it("gives the same height for two samplers built from the same world", () => {
    // The sampler must be a binding of the world, not a stateful thing that
    // drifts. A caller that rebuilds it per frame must get the same ground.
    expect(createRelief({ bounds })(7, 9)).toBe(createRelief({ bounds })(7, 9));
  });

  it("fades to nothing at the edge of the plateau", () => {
    const relief = createRelief({ bounds });
    // The product is -0 where the field is negative and the edge fade is zero.
    // -0 is not a defect, but it is not +0 either, so compare by value.
    expect(relief(100, 0)).toBeCloseTo(0, 12);
    expect(relief(0, 100)).toBeCloseTo(0, 12);
    expect(relief(-100, 0)).toBeCloseTo(0, 12);
  });

  it("carries real relief inside the plateau, and stays within a metre of it", () => {
    const relief = createRelief({ bounds });
    let low = Number.POSITIVE_INFINITY;
    let high = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < 200; i += 1) {
      const x = -60 + (i % 20) * 6;
      const z = -60 + Math.floor(i / 20) * 6;
      const value = relief(x, z);
      low = Math.min(low, value);
      high = Math.max(high, value);
    }
    // A flat plane would fail this; so would a field that has run away.
    expect(high - low).toBeGreaterThan(0.2);
    expect(high).toBeLessThan(1);
    expect(low).toBeGreaterThan(-1);
  });

  it("halves the relief halfway into the three-metre fade around a cut", () => {
    const cut: Cut = { x0: 0, x1: 10, z0: 0, z1: 10 };
    const open = createRelief({ bounds });
    const withCut = createRelief({ bounds, cuts: [cut] });

    // 1.5 m outside the cut's west face: distance 1.5, so the fade is 1.5/3.
    const x = -1.5;
    const z = 5;
    expect(Math.abs(withCut(x, z) - open(x, z) * 0.5)).toBeLessThan(1e-12);
  });

  it("leaves a point more than three metres from a cut untouched", () => {
    const cut: Cut = { x0: 0, x1: 10, z0: 0, z1: 10 };
    const open = createRelief({ bounds });
    const withCut = createRelief({ bounds, cuts: [cut] });
    expect(withCut(-3.5, 5)).toBe(open(-3.5, 5));
  });

  it("treats a world with no cuts as open ground", () => {
    const open = createRelief({ bounds });
    const empty = createRelief({ bounds, cuts: [] });
    expect(empty(3, 4)).toBe(open(3, 4));
  });
});
