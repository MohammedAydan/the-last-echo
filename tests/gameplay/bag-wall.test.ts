/**
 * The sandbag revetment is a wall, and a heap of bags is still a heap.
 *
 * 86 bags, each 0.15 m tall, each correctly below the 0.35 m step height — so the
 * wall they make was not an obstacle, and a player walked through the pit's rim.
 * The merge is a height field: a cell takes the highest bag covering it, and a
 * region of ground that clears two courses over an area becomes a wall.
 *
 * The tests that matter are the negative ones. A merge rule that only works on
 * the one wall we have is a lookup table wearing a rule's clothes, so a one-course
 * pile and a decorative two-high stack must both merge to nothing.
 */
import { describe, expect, it } from "vitest";
import { IDLE_INPUT, PLAYER_RADIUS, PlayerController, type PlayerInput } from "@echo/gameplay";
import { mergeStackedBags, restingY, supportAt, supportContext, type PlacedProp } from "@echo/support";
import { buildPlayerWorld } from "../../packages/game-runtime/src/player/collision-world.js";
import { readJson, typedGizaLevel } from "../helpers/repo.js";

interface RegistryEntry {
  assetId: string;
  bounds?: readonly [number, number, number];
  boundsCentre?: readonly [number, number, number];
}

const registry = readJson<{ assets: RegistryEntry[] }>("assets/manifests/asset-registry.json");
const byId = new Map(registry.assets.map((entry) => [entry.assetId, entry]));

const level = typedGizaLevel();
const structures = level.structures ?? [];
const support = supportContext(structures, level.worldBounds);
const ground = (x: number, z: number): number => supportAt(x, z, support);

const props: PlacedProp[] = level.entities.map((entity) => {
  const entry = byId.get(entity.asset);
  return {
    id: entity.id,
    assetId: entity.asset,
    position: entity.position,
    yaw: entity.yaw,
    scale: entity.scale ?? 1,
    ...(entry?.bounds === undefined ? {} : { bounds: entry.bounds }),
    ...(entry?.boundsCentre === undefined ? {} : { boundsCentre: entry.boundsCentre }),
  };
});

const bags = props.filter((prop) => prop.assetId.includes("sandbag"));
const built = buildPlayerWorld({ structures, colliders: level.colliders ?? [], props, ground });
const world = built.world;

const input = (overrides: Partial<PlayerInput> = {}): PlayerInput => ({ ...IDLE_INPUT, ...overrides });

const walk = (world2: typeof world, spawn: readonly [number, number, number], yaw: number, seconds: number): { x: number; y: number; z: number } => {
  const controller = new PlayerController({ world: world2, spawn: [spawn[0], spawn[1], spawn[2]], yaw });
  for (let frame = 0; frame < Math.round(seconds * 60); frame += 1) controller.update(1 / 60, input({ forward: 1 }));
  const [x, y, z] = controller.snapshot().position;
  return { x, y, z };
};

/** One bag, one course, at a point. The smallest thing that could be a wall. */
const bag = (id: string, x: number, y: number, z: number): PlacedProp => ({
  id,
  assetId: "prop.sandbag.filled_01",
  position: [x, y, z],
  yaw: 10,
  scale: 1,
  bounds: [0.5, 0.15, 0.3],
  boundsCentre: [0, 0.075, 0],
});

describe("the revetment at the pit's rim", () => {
  it("is one wall, and the player stops at it", () => {
    console.log(`walls merged: ${built.counts.mergedWalls}, colliders ${built.counts.total}, bags ${bags.length}`);
    expect(built.counts.mergedWalls).toBe(1);

    // Mid-run, walking north from the plateau.
    const end = walk(world, [12, ground(12, -1.5), -1.5], Math.PI, 3);
    console.log(`revetment: walked north from z -1.50 -> stopped z ${end.z.toFixed(2)} (bags span z 0.42-0.91)`);
    expect(end.z).toBeLessThan(0.42);
    expect(end.z).toBeGreaterThan(0.42 - PLAYER_RADIUS - 0.15);
    expect(world.blocked(end.x, end.z, PLAYER_RADIUS - 0.02, end.y, 1.7)).toBe(false);
    expect(world.blocked(end.x, end.z + 0.05, PLAYER_RADIUS, end.y, 1.7)).toBe(true);
  });

  it("merges to exactly one region, three courses high, across the whole run", () => {
    // The manifest y is an offset above the surface, so the courses survive it:
    // replacing it with the ground height would flatten the wall to one course.
    const walls = mergeStackedBags(
      bags.map((prop) => ({ ...prop, position: [prop.position[0], restingY(prop.position[1], ground(prop.position[0], prop.position[2])), prop.position[2]] as const })),
      { ground },
    );
    expect(walls).toHaveLength(1);
    const wall = walls[0];
    expect(wall).toBeDefined();
    const length = (wall?.max[0] ?? 0) - (wall?.min[0] ?? 0);
    const height = (wall?.max[1] ?? 0) - (wall?.min[1] ?? 0);
    const depth = (wall?.max[2] ?? 0) - (wall?.min[2] ?? 0);
    console.log(`region: ${length.toFixed(2)} m long, ${depth.toFixed(2)} m deep, ${height.toFixed(2)} m tall, ${wall?.cells ?? 0} cells, ${wall?.props ?? 0} bags`);
    expect(length).toBeGreaterThan(16);
    expect(length).toBeLessThan(18);
    expect(height).toBeGreaterThan(0.35);
    // Not all 86: a few bags at the ends sit outside the region's cells, which is
    // the honest count of what the wall is made of.
    expect(wall?.props ?? 0).toBeGreaterThan(bags.length - 6);
  });
});

describe("a heap is not a wall", () => {
  it("does not merge a single bag on open sand, and the player walks over it", () => {
    const one = [bag("bag_0", 0, 0, 0)];
    expect(mergeStackedBags(one, { ground: () => 0 })).toHaveLength(0);
    const small = buildPlayerWorld({ structures: [], colliders: [], props: one, ground: () => 0 });
    expect(small.counts.total).toBe(0);
    const end = walk(small.world, [0, 0, -2], Math.PI, 2);
    console.log(`single bag: walked to z ${end.z.toFixed(2)} (through it)`);
    expect(end.z).toBeGreaterThan(0.5);
  });

  it("does not merge six bags laid in one course", () => {
    const pile = Array.from({ length: 6 }, (_, index) => bag(`bag_${index}`, index * 0.55, 0, 0));
    expect(mergeStackedBags(pile, { ground: () => 0 })).toHaveLength(0);
  });

  it("does not merge a decorative stack of two bags in a corner", () => {
    const stack = [bag("bag_0", 0, 0, 0), bag("bag_1", 0, 0.15, 0)];
    // Two courses clear the height, but 0.5 x 0.3 m of ground is not a wall.
    expect(mergeStackedBags(stack, { ground: () => 0 })).toHaveLength(0);
  });

  it("merges a run of stacked bags that nobody anticipated", () => {
    // The rule is about merged ground over an area, not about sandbags: eight
    // two-high bags in a row are a wall wherever they are.
    const run = Array.from({ length: 8 }, (_, index) => [
      bag(`low_${index}`, index * 0.55, 0, 0),
      bag(`high_${index}`, index * 0.55, 0.15, 0),
    ]).flat();
    const walls = mergeStackedBags(run, { ground: () => 0 });
    console.log(`synthetic run: ${walls.length} wall(s)`);
    expect(walls).toHaveLength(1);
  });
});
