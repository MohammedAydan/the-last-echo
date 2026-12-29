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
import { CollisionWorld } from "@echo/gameplay";
import { cutFloors, supportContext, supportAt, wallColliders } from "@echo/support";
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
