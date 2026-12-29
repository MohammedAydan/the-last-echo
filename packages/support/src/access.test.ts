import { describe, expect, it } from "vitest";
import type { StructureSpec } from "@echo/shared-contracts";
import { temporaryAccess } from "./index.js";

const trench: StructureSpec = {
  id: "trench_west",
  kind: "trench",
  position: [-2.5, 0, 8.5],
  size: [11, 2.4, 3.4],
} as StructureSpec;

const pit: StructureSpec = {
  id: "pit_main",
  kind: "excavation",
  position: [12, 0, 7],
  size: [18, 2.8, 12],
} as StructureSpec;

describe("temporary access", () => {
  it("gives a cut with no stairs a way out", () => {
    // The trench is 2.4 m deep with colliders from floor to rim and no stairs
    // in the manifest: without this a player who drops in cannot leave.
    const boxes = temporaryAccess([trench]);
    expect(boxes.length).toBeGreaterThan(4);
    const tops = boxes.map((box) => box.max[1]);
    // The top step is one rise under the rim, which is inside the 0.35 m the
    // player can step up, and the bottom one is on the floor.
    expect(0 - Math.max(...tops)).toBeLessThan(0.35);
    expect(Math.min(...tops)).toBeLessThan(-2);
  });

  it("keeps the staircase inside the cut's own floor rectangle", () => {
    const boxes = temporaryAccess([trench]);
    for (const box of boxes) {
      expect(box.min[0]).toBeGreaterThan(-2.5 - 11 / 2);
      expect(box.max[0]).toBeLessThan(-2.5 + 11 / 2);
      expect(box.min[2]).toBeGreaterThan(8.5 - 3.4 / 2);
      expect(box.max[2]).toBeLessThan(8.5 + 3.4 / 2);
    }
  });

  it("leaves the pit's own staircase alone", () => {
    const boxes = temporaryAccess([pit]);
    expect(boxes.every((box) => box.id.startsWith("temp_access_pit_step_"))).toBe(true);
  });

  it("stops building the moment the level carries real stairs", () => {
    const withStairs = { ...trench, id: "trench_stairs" } as StructureSpec;
    expect(temporaryAccess([withStairs])).toEqual([]);
  });
});
