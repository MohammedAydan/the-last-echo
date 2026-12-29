import { describe, expect, it } from "vitest";
import { LOD_FLOOR_TRIANGLES, lodBudgets, pickLod } from "./lod.js";

describe("lodBudgets", () => {
  it("ships no tiers below the floor", () => {
    expect(lodBudgets(LOD_FLOOR_TRIANGLES - 1)).toEqual([]);
  });

  it("halves to 1200 and takes 40% of that for L2", () => {
    expect(lodBudgets(8000)).toEqual([
      { level: 1, triangles: 1200 },
      { level: 2, triangles: 480 },
    ]);
  });

  it("scales with a small mesh above the floor", () => {
    expect(lodBudgets(2000)).toEqual([
      { level: 1, triangles: 1000 },
      { level: 2, triangles: 400 },
    ]);
  });
});

describe("pickLod", () => {
  const entry = {
    triangles: 4000,
    cullDistance: 35,
    lods: [
      { level: 1, runtimePath: "l1.glb", triangles: 1200 },
      { level: 2, runtimePath: "l2.glb", triangles: 480 },
    ],
  };

  it("culls past the cull distance", () => {
    expect(pickLod(entry, 40)).toBe("culled");
  });

  it("draws L0 up close and a lighter tier further out", () => {
    expect(pickLod(entry, 1)).toMatchObject({ level: 1 });
    expect(pickLod(entry, 30)).toMatchObject({ level: 2 });
  });

  it("falls back to L0 when a prop ships no tiers", () => {
    expect(pickLod({ triangles: 900, lods: [] }, 5)).toBe("l0");
  });
});
