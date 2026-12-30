import { describe, expect, it } from "vitest";
import type { StructureSpec } from "@echo/shared-contracts";
import { climbExit, temporaryAccess } from "./index.js";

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

  it("stops building when the real stairs arrive as a placed piece", () => {
    // The kit's stairs are entities in the level, not structures. A rule that
    // only looked at structures would never fire for them, and the temporary
    // staircase would outlive the real one: two ways in, which is the failure
    // the doc comment above warns about. This is the path that was missing.
    expect(temporaryAccess([pit], ["masonry_stairs_pit_w"])).toEqual([]);
  });
});

describe("climbing out of a cut", () => {
  const bounds = { x: 800, y: 700, z: 120 } as const;

  it("puts the player on the rim, outside the hole, not over it", () => {
    // The trench ladder stands on the trench floor at (-7.2, 8.5).
    const exit = climbExit([trench], bounds, -7.2, 8.5);
    expect(exit).not.toBeNull();
    if (exit === null) return;
    // Outside the cut rectangle in at least one axis, or the player lands back
    // in the hole they just climbed out of.
    const outsideX = exit.x < -2.5 - 11 / 2 || exit.x > -2.5 + 11 / 2;
    const outsideZ = exit.z < 8.5 - 3.4 / 2 || exit.z > 8.5 + 3.4 / 2;
    expect(outsideX || outsideZ).toBe(true);
    expect(Math.abs(exit.y)).toBeLessThan(0.6);
  });

  it("has nothing to say about a point on open ground", () => {
    expect(climbExit([trench], bounds, 40, 40)).toBeNull();
  });
});
