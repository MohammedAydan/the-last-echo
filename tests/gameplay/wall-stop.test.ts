/**
 * The sandbag revetment stops the player, on main's controller and main's world.
 *
 * This is the wall-stop test rewritten against the shipped controller. The first
 * version drove a controller that carried its own `yaw`, `pitch` and
 * `lastWalkNoise` — the one from f5a3281 — and main's controller does not, because
 * #177 superseded it. The premise of that test was a controller that no longer
 * exists, so it was rewritten rather than ported: same assertion, driving whatever
 * `PlayerController` exposes today.
 *
 * The world is the runtime's, through `buildPlayerWorld`, because a test that
 * assembles its own world is the defect it exists to catch — and it caught it:
 * the first attempt at this file mapped the level's props out of the raw manifest,
 * where `entity.asset` is a string, so every prop arrived unmeasured, the merged
 * bag wall was never built, and the player stopped 0.4 m further north against the
 * cut wall instead. The numbers looked plausible. That is the whole argument.
 *
 * Run: npx vitest run tests/gameplay/wall-stop.test.ts
 */
import { describe, expect, it } from "vitest";
import { CollisionWorld, IDLE_INPUT, PLAYER_RADIUS, PlayerController } from "@echo/gameplay";
import { supportAt, supportContext, type PlacedProp } from "@echo/support";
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
const support = supportContext(level.structures ?? [], level.worldBounds);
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

const built = buildPlayerWorld({
  structures: level.structures ?? [],
  colliders: level.colliders ?? [],
  props,
  ground,
  surface: () => "sand",
});

/** The bags the revetment is made of, and the merged wall they become. */
const BAG_MIN_Z = 0.42;
const BAG_MAX_Z = 0.91;

/**
 * How deep a bag is, half of it, from the mesh bounds the collider is built on.
 *
 * This is the number the stop has to beat. The test used to say "the player
 * stops 0.25 m short of the bags", which is a round number somebody chose: it sat
 * 2 mm above where the controller actually rests, so a 2 cm move of the
 * placements turned it red while the world was correct. A bag is 0.29-0.31 m
 * deep across the four filled variants, so the deepest one's half-depth is the
 * clearance that has to be beaten for a body not to be inside it.
 */
const BAG_HALF_DEPTH = Math.max(
  ...level.entities
    .filter((entity) => entity.asset.startsWith("prop.sandbag."))
    .map((entity) => (byId.get(entity.asset)?.bounds?.[2] ?? 0) / 2),
);

const walkNorth = (world: CollisionWorld, spawn: readonly [number, number, number] = [11.5, 0, -1.5]) => {
  const player = new PlayerController({ world, spawn, yaw: 180 });
  const input = { ...IDLE_INPUT, forward: 1 };
  for (let frame = 0; frame < 240; frame += 1) player.update(1 / 60, input);
  return player.snapshot();
};

describe("the sandbag revetment at the pit's rim", () => {
  it("builds the wall from the level, through the same builder the game uses", () => {
    const walls = built.world.all.filter((box) => box.id.startsWith("bag_wall"));
    console.log(`world: structures ${built.counts.structures}, props ${built.counts.props}, walls ${built.counts.walls}, total ${built.counts.total}`);
    for (const wall of walls) {
      console.log(`  ${wall.id} centre z ${wall.centre[2].toFixed(2)} top y ${(wall.centre[1] + wall.halfExtents[1]).toFixed(2)} halfZ ${wall.halfExtents[2].toFixed(2)}`);
    }
    expect(walls.length).toBeGreaterThan(0);
  });

  it("stops the player before the bags, not inside them", () => {
    const snapshot = walkNorth(built.world);
    const [x, y, z] = snapshot.position;
    console.log(`walked north from z -1.50 -> stopped z ${z.toFixed(2)} (bags span z ${BAG_MIN_Z}-${BAG_MAX_Z})`);
    expect(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)).toBe(true);
    // Travelled, so the stop is a stop and not a player that never moved.
    expect(z).toBeGreaterThan(-1.0);
    // The distance from the player's centre to the bags' south face, against the
    // bag's own half-depth: a body whose centre is further from the face than a
    // bag is deep cannot be inside one. Both numbers are measured - the face from
    // the level's placements, the depth from the mesh bounds - so this stays true
    // when the revetment moves, and it still fails if the stop is pulled in past
    // the face.
    const clearance = BAG_MIN_Z - z;
    console.log(`clearance to the bags' south face ${clearance.toFixed(3)} m, bag half-depth ${BAG_HALF_DEPTH.toFixed(3)} m, player radius ${PLAYER_RADIUS}`);
    expect(clearance).toBeGreaterThan(BAG_HALF_DEPTH);
    // And it is touching the wall rather than stopped in open ground short of it:
    // a body cannot rest more than its own radius from the thing that stopped it.
    expect(clearance).toBeLessThanOrEqual(PLAYER_RADIUS);
  });

  it("fails if the wall lets the player stand among the bags", () => {
    // The rule above is only worth having if it can fail. Moving the merged wall
    // 30 cm north lets the player walk 30 cm further, which puts its centre
    // inside the bags' footprint - and the clearance rule has to see it.
    const shifted = built.world.all.map((box) =>
      box.id.startsWith("bag_wall")
        ? { ...box, centre: [box.centre[0], box.centre[1], box.centre[2] + 0.3] as [number, number, number] }
        : box,
    );
    const world = new CollisionWorld(shifted, ground, () => "sand" as const);
    const z = walkNorth(world).position[2];
    const clearance = BAG_MIN_Z - z;
    console.log(`wall 30 cm north: stopped z ${z.toFixed(3)}, clearance ${clearance.toFixed(3)} m`);
    expect(clearance).toBeLessThan(BAG_HALF_DEPTH);
  });

  it("fails if the merged wall is removed: the same walk ends inside the bags", () => {
    const withoutWalls = built.world.all.filter((box) => !box.id.startsWith("bag_wall"));
    const world = new CollisionWorld(withoutWalls, ground, () => "sand" as const);
    const snapshot = walkNorth(world);
    const z = snapshot.position[2];
    console.log(`without the merged wall: stopped z ${z.toFixed(2)} — inside the bag footprint ${z > BAG_MIN_Z && z < BAG_MAX_Z}`);
    // The test would pass on a world that lost its bags if this were not asserted:
    // the cut wall alone lets the player stand among them.
    expect(z).toBeGreaterThan(BAG_MIN_Z);
  });
});
