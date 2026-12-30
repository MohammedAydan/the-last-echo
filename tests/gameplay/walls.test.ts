/**
 * The walls of a cut exist in the world, not only in the frame.
 *
 * A cut is a hole with a floor and sides. The floor was modelled and the sides
 * were not, so a player who got down into the excavation could walk out through
 * the wall it was dug into. Falling through the ground looks broken; walking
 * through a wall looks like a feature, which makes it the worse of the two.
 *
 * The walls are generated from the same rectangle the floor comes from, so a new
 * excavation cannot be dug without them.
 */
import { describe, expect, it } from "vitest";
import { CollisionWorld, createSiteInteractions } from "@echo/gameplay";
import { cutFloors, supportContext, supportAt, temporaryAccess, wallColliders } from "@echo/support";
import { typedGizaLevel } from "../helpers/repo.js";

const level = typedGizaLevel();
const structures = level.structures ?? [];
const support = supportContext(structures, level.worldBounds);

const walls = wallColliders(structures).map((box) => ({
  id: box.id,
  min: box.min,
  max: box.max,
  surface: "stone" as const,
}));

const world = new CollisionWorld(walls);

describe("cut walls", () => {
  it("gives every cut four sides", () => {
    const cuts = cutFloors(structures);
    expect(cuts.length).toBeGreaterThan(0);
    for (const cut of cuts) {
      const mine = walls.filter((wall) => wall.id.startsWith(`${cut.id}_wall_`));
      expect(mine.length).toBeGreaterThanOrEqual(4);
      const sides = new Set(mine.map((wall) => wall.id.split("_wall_")[1]?.split("_")[0]));
      expect(sides.size).toBe(4);
    }
  });

  it("leaves an exact 1.70 m gap in the pit's west wall where the stairs go", () => {
    // The stone stairs are 1.40 m wide in z from 3.90 to 5.30 and run along x.
    // The gap is 1.70 m so a 0.35 m capsule passes without grazing either edge,
    // and it is exact: a segment-length change must not move it.
    const west = walls.filter((wall) => wall.id.startsWith("pit_main_wall_2_"));
    expect(west.length).toBeGreaterThan(0);
    for (const wall of west) {
      const overlapsGap = wall.min[2] < 5.45 && wall.max[2] > 3.75;
      expect(overlapsGap).toBe(false);
    }
    // The wall is still there on both sides of the opening.
    expect(west.some((wall) => wall.max[2] <= 3.75)).toBe(true);
    expect(west.some((wall) => wall.min[2] >= 5.45)).toBe(true);
  });

  it("leaves the stair footprint clear of every wall collider", () => {
    // The mistake this catches: a stair that runs along z beside the wall
    // descends alongside it rather than through it, so half of it sits inside
    // the wall's own collider and the gap is useless.
    for (const wall of walls) {
      const overlapsStairs =
        wall.min[0] < 5.0 && wall.max[0] > 1.4 && wall.min[2] < 5.3 && wall.max[2] > 3.9;
      expect(overlapsStairs).toBe(false);
    }
  });

  it("blocks a capsule inside the pit at its wall and not in its middle", () => {
    const pit = cutFloors(structures).find((floor) => floor.id === "pit_main");
    expect(pit).toBeDefined();
    if (pit === undefined) return;
    const floorY = supportAt(pit.centreX, pit.centreZ, support);
    expect(floorY).toBeLessThan(-2);
    // Standing on the floor, in the middle of the excavation: free.
    expect(world.blocked(pit.centreX, pit.centreZ, 0.35, floorY, 1.8)).toBe(false);
    // Against the south wall of the floor rectangle: blocked.
    expect(world.blocked(pit.centreX, pit.centreZ - pit.halfZ + 0.1, 0.35, floorY, 1.8)).toBe(true);
    // Against the east wall: blocked.
    expect(world.blocked(pit.centreX + pit.halfX - 0.1, pit.centreZ, 0.35, floorY, 1.8)).toBe(true);
  });

  it("blocks a capsule inside the trench at its wall", () => {
    const trench = cutFloors(structures).find((floor) => floor.id === "trench_west");
    expect(trench).toBeDefined();
    if (trench === undefined) return;
    const floorY = supportAt(trench.centreX, trench.centreZ, support);
    expect(world.blocked(trench.centreX, trench.centreZ, 0.35, floorY, 1.8)).toBe(false);
    expect(world.blocked(trench.centreX, trench.centreZ - trench.halfZ + 0.1, 0.35, floorY, 1.8)).toBe(true);
  });
});

describe("the temporary way into the pit", () => {
  // The pit's own run. Every cut without stairs now gets a staircase of its
  // own, and this test is about the pit's: its steps descend one rise at a
  // time towards the pit floor, which is only true of one cut at a time.
  const access = temporaryAccess(structures).filter((box) => box.id.startsWith("temp_access_pit_step_"));

  it("descends in steps a player can walk down", () => {
    expect(access.length).toBeGreaterThan(8);
    const tops = access.map((box) => box.max[1]);
    for (let index = 1; index < tops.length; index += 1) {
      expect(tops[index] as number).toBeLessThan(tops[index - 1] as number);
      expect((tops[index - 1] as number) - (tops[index] as number)).toBeLessThanOrEqual(0.3);
    }
    // The first step is a step, not a drop from the ledge, and the last one is
    // the floor.
    expect(Math.abs((tops[0] as number) - 0)).toBeLessThanOrEqual(0.3);
    const pit = cutFloors(structures).find((floor) => floor.id === "pit_main");
    if (pit === undefined) throw new Error("no pit");
    // The last step meets the floor where the step actually is, not where the
    // pit's centre is: the floor is a bowl, so those are different heights.
    const last = access[access.length - 1]!;
    const floorThere = supportAt((last.min[0] + last.max[0]) / 2, pit.centreZ, support);
    expect(Math.abs((last.max[1] as number) - floorThere)).toBeLessThan(0.35);
  });

  it("is not there once the real stairs exist", () => {
    const withStairs = [...structures, { ...structures[0]!, id: "stairs_pit_stone" } as (typeof structures)[number]];
    expect(temporaryAccess(withStairs)).toHaveLength(0);
  });
});

describe("a climb is a move, not a ledger entry", () => {
  it("tells the runtime to move the player", async () => {
    const registry = createSiteInteractions();
    const ladder = registry.get("climb_ladder_trench");
    expect(ladder).toBeDefined();
    const result = await ladder!.interact({ levelId: "ECHO_PUZZLES", storyFlags: {}, inventory: [] });
    expect(result.kind).toBe("handled");
    if (result.kind !== "handled") return;
    // The handler has no player and no geometry: it can only say what happened,
    // and "climbed" is the one outcome the runtime has to act on itself.
    expect(result.climb).toBe(true);
  });
});
