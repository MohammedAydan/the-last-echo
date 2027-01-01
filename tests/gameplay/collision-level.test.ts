/**
 * The player is stopped by the level, measured by walking it.
 *
 * A frame cannot show that a tent stopped somebody: a figure beside a tent and a
 * figure inside one look the same from outside. The numbers are the evidence,
 * and they are printed rather than only asserted, so a report can quote them.
 *
 * The failure this replaces was measured the same way: on the level as it was,
 * `tent_b` at (-14, 6.2) spans z 4.7-7.7 and a player walking north from z 1.2
 * ended at **z 11.47** — through the canvas and out the far side. `boulder_01`
 * was walked through from z 4.50 to **z 12.17**, because it is a prop and props
 * had no colliders.
 *
 * The world here comes from `buildPlayerWorld`, the same function the runtime
 * calls. This file used to assemble its own — structures, authored boxes, cut
 * walls and stairs, no props — and that is how one suite came to walk through the
 * rock while another stopped the player at it. A test world that differs from the
 * real one is the defect it is meant to catch, one layer up.
 */
import { describe, expect, it } from "vitest";
import { IDLE_INPUT, PLAYER_RADIUS, PlayerController, speedFor, type PlayerInput } from "@echo/gameplay";
import { supportAt, supportContext, type PlacedProp } from "@echo/support";
import { buildPlayerWorld } from "../../packages/game-runtime/src/player/collision-world.js";
import { entityPiece } from "@echo/masonry";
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

/** The manifest's entities, with the measured size of the asset each names. */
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
  structures,
  colliders: level.colliders ?? [],
  props,
  ground,
  surface: () => "sand",
});
const world = built.world;

const input = (overrides: Partial<PlayerInput> = {}): PlayerInput => ({ ...IDLE_INPUT, ...overrides });

const walk = (spawn: readonly [number, number, number], yaw: number, seconds: number): { x: number; y: number; z: number } => {
  const controller = new PlayerController({ world, spawn: [spawn[0], spawn[1], spawn[2]], yaw });
  for (let frame = 0; frame < Math.round(seconds * 60); frame += 1) controller.update(1 / 60, input({ forward: 1 }));
  const [x, y, z] = controller.snapshot().position;
  return { x, y, z };
};

/**
 * Walks a distance, not a duration.
 *
 * A test that walks "for four seconds" is a test of the controller's speed as much
 * as of the terrain: when the walk speed was matched to the walk clip, four seconds
 * stopped covering the same ground. Distance is what these tests mean.
 */
const walkMetres = (spawn: readonly [number, number, number], yaw: number, metres: number): { x: number; y: number; z: number } =>
  walk(spawn, yaw, metres / speedFor("stand", "walk"));

/** A point in a structure's own frame, the way the renderer yaws it. */
const local = (yawDegrees: number, centre: readonly [number, number], x: number, z: number): readonly [number, number] => {
  const yaw = (yawDegrees * Math.PI) / 180;
  const dx = x - centre[0];
  const dz = z - centre[1];
  return [dx * Math.cos(yaw) - dz * Math.sin(yaw), dx * Math.sin(yaw) + dz * Math.cos(yaw)];
};

describe("the level stops the player", () => {
  it("stops at tent_a's face instead of walking through it", () => {
    const tent = structures.find((spec) => spec.id === "tent_a");
    expect(tent).toBeDefined();
    const centre: readonly [number, number] = [tent?.position[0] ?? 0, tent?.position[2] ?? 0];
    const start = [centre[0], ground(centre[0], centre[1] - 6), centre[1] - 6] as const;
    const end = walk(start, Math.PI, 4);
    const [lx, lz] = local(tent?.yaw ?? 0, centre, end.x, end.z);
    console.log(`tent_a   centre z ${centre[1].toFixed(2)} half-depth ${((tent?.size[2] ?? 0) / 2).toFixed(2)} -> stopped z ${end.z.toFixed(2)} (local z ${lz.toFixed(2)})`);
    expect(Math.abs(lz)).toBeGreaterThan((tent?.size[2] ?? 0) / 2);
    expect(Math.abs(lz)).toBeLessThan((tent?.size[2] ?? 0) / 2 + PLAYER_RADIUS + 0.1);
    expect(Math.abs(lx)).toBeLessThan((tent?.size[0] ?? 0) / 2);
  });

  it("stops at tent_b instead of walking through it", () => {
    const tent = structures.find((spec) => spec.id === "tent_b");
    const centre: readonly [number, number] = [tent?.position[0] ?? 0, tent?.position[2] ?? 0];
    const start = [centre[0], ground(centre[0], centre[1] - 5), centre[1] - 5] as const;
    const end = walk(start, Math.PI, 4);
    const [, lz] = local(tent?.yaw ?? 0, centre, end.x, end.z);
    console.log(`tent_b   centre z ${centre[1].toFixed(2)} half-depth ${((tent?.size[2] ?? 0) / 2).toFixed(2)} -> stopped z ${end.z.toFixed(2)} (local z ${lz.toFixed(2)})`);
    expect(Math.abs(lz)).toBeGreaterThan((tent?.size[2] ?? 0) / 2);
    expect(Math.abs(lz)).toBeLessThan((tent?.size[2] ?? 0) / 2 + PLAYER_RADIUS + 0.1);
  });

  it("stops at boulder_01, the prop that walked through", () => {
    const boulder = level.entities.find((entity) => entity.id === "boulder_01");
    expect(boulder).toBeDefined();
    const [x, , z] = boulder?.position ?? [0, 0, 0];
    const entry = byId.get(boulder?.asset ?? "");
    const depth = entry?.bounds?.[2] ?? 0;
    // Same start as the failure: z 4.50, walking north.
    const end = walk([x, ground(x, z - 5), z - 5], Math.PI, 3);
    console.log(`boulder  at z ${z.toFixed(2)}, ${depth.toFixed(3)} m deep, yaw ${boulder?.yaw ?? 0} deg -> stopped z ${end.z.toFixed(2)} (was z 12.17 before)`);
    // Not inside it, and one more step forward is refused: the rock stopped the
    // player, not the end of the walk.
    expect(world.blocked(end.x, end.z, PLAYER_RADIUS - 0.02, end.y, 1.7)).toBe(false);
    expect(world.blocked(end.x, end.z + 0.05, PLAYER_RADIUS, end.y, 1.7)).toBe(true);
    expect(Math.abs(end.z - z)).toBeGreaterThan(depth / 2);
  });
});

describe("what the collider set is made of", () => {
  it("is generated from the manifest, by kind", () => {
    const rows = Object.entries(built.counts.byKind)
      .sort((a, b) => b[1] - a[1])
      .map(([kind, count]) => `${kind} ${count}`);
    console.log(`structures ${structures.length} -> ${built.counts.structures} boxes + ${built.counts.ramps} ramp(s): ${rows.join(", ")}`);
    console.log(`total colliders ${built.counts.total} = structures ${built.counts.structures} + props ${built.counts.props} + authored ${built.counts.authored} + cut walls ${built.counts.walls} + access ${built.counts.access}`);
    expect(built.counts.structures).toBeGreaterThan(20);
    expect(built.counts.ramps).toBe(1);
    expect(built.counts.props).toBeGreaterThanOrEqual(20);
    expect(built.counts.unmeasuredProps).toBe(0);
  });

  it("collides the masonry the kit draws, from the kit's own boxes", () => {
    // The six placed pieces are stone in the player's way, not scenery: a wall
    // you can see and walk through is worse than a flat wall. The boxes are the
    // kit's, the same ones the renderer draws, so the two cannot disagree.
    console.log(`kit ${built.counts.kit} box(es) from ${level.entities.filter((entity) => entityPiece(entity.id) !== undefined).length} placed piece(s)`);
    expect(built.counts.kit).toBeGreaterThan(0);
    const stair = world.blocked(2.2, 4.6, PLAYER_RADIUS, ground(2.2, 4.6) + 0.1, 1.7);
    expect(stair).toBe(true);
  });

  it("drops the stale authored boxes and names what replaced each", () => {
    const rows = built.dropped.map((entry) => `${entry.id} -> ${entry.supersededBy}`);
    console.log(`dropped ${built.dropped.length}: ${rows.join(", ")}`);
    expect(built.dropped.map((entry) => entry.id)).toContain("tent_a_body");
    expect(built.dropped.map((entry) => entry.id)).toContain("spoil_body");
  });
});

describe("the slope the level has", () => {
  it("lets the player climb the spoil heap to its top", () => {
    const spoil = structures.find((spec) => spec.id === "spoil_main");
    expect(spoil).toBeDefined();
    const centre: readonly [number, number] = [spoil?.position[0] ?? 0, spoil?.position[2] ?? 0];
    const top = (spoil?.position[1] ?? 0) + (spoil?.size[1] ?? 0);
    const start = [centre[0] - 6, ground(centre[0] - 6, centre[1]), centre[1]] as const;
    const end = walkMetres(start, -Math.PI / 2, 9);
    console.log(`spoil    top ${top.toFixed(2)} -> reached y ${end.y.toFixed(2)} at x ${end.x.toFixed(2)}`);
    expect(end.y).toBeGreaterThan(top * 0.75);
  });

  it("stops at the heap's sides instead of walking through the mound", () => {
    const spoil = structures.find((spec) => spec.id === "spoil_main");
    expect(spoil).toBeDefined();
    const [cx, , cz] = spoil?.position ?? [0, 0, 0];
    const halfX = (spoil?.size[0] ?? 0) / 2;
    const halfZ = (spoil?.size[2] ?? 0) / 2;
    // A ramp is a plane over the whole footprint, so without a face it is a
    // surface with no sides: these two approaches walked straight through the
    // mound at ground level and out the other side.
    const fromHigh = walk([cx + halfX + 3, ground(cx + halfX + 3, cz), cz], Math.PI / 2, 4);
    console.log(`spoil high side  from x ${(cx + halfX + 3).toFixed(2)} -> stopped x ${fromHigh.x.toFixed(2)} (heap edge ${(cx + halfX).toFixed(2)})`);
    expect(fromHigh.x).toBeGreaterThan(cx + halfX);
    expect(fromHigh.y).toBeLessThan(0.5);
    const fromSide = walk([cx, ground(cx, cz + halfZ + 3), cz + halfZ + 3], 0, 4);
    console.log(`spoil z side     from z ${(cz + halfZ + 3).toFixed(2)} -> stopped z ${fromSide.z.toFixed(2)} (heap edge ${(cz + halfZ).toFixed(2)})`);
    expect(fromSide.z).toBeGreaterThan(cz + halfZ);
    expect(fromSide.y).toBeLessThan(0.5);
  });

  it("refuses a face steeper than the limit and admits one under it", () => {
    const steep = buildPlayerWorld({ structures: [], colliders: [], props: [], ground: (x) => (x > 0 ? x * 3 : 0) }).world;
    const gentle = buildPlayerWorld({ structures: [], colliders: [], props: [], ground: (x) => (x > 0 ? x * 0.125 : 0) }).world;
    const steepDegrees = (steep.slopeAt(1, 0) * 180) / Math.PI;
    const gentleDegrees = (gentle.slopeAt(4, 0) * 180) / Math.PI;
    const limit = (steep.maxSlopeRadians * 180) / Math.PI;
    console.log(`slope    steep ${steepDegrees.toFixed(1)} deg rejected: ${!steep.isWalkable(1, 0)}; gentle ${gentleDegrees.toFixed(1)} deg admitted: ${gentle.isWalkable(4, 0)}; limit ${limit.toFixed(0)} deg`);
    expect(steep.isWalkable(1, 0)).toBe(false);
    expect(gentle.isWalkable(4, 0)).toBe(true);

    const climber = new PlayerController({ world: steep, spawn: [-1.5, 0, 0] });
    for (let frame = 0; frame < 180; frame += 1) climber.update(1 / 60, input({ strafe: 1 }));
    expect(climber.snapshot().position[0]).toBeLessThan(0.2);

    const walker = new PlayerController({ world: gentle, spawn: [-1.5, 0, 0] });
    for (let frame = 0; frame < 180; frame += 1) walker.update(1 / 60, input({ strafe: 1 }));
    expect(walker.snapshot().position[1]).toBeGreaterThan(0.25);
  });
});

describe("what already worked still works", () => {
  it("the pit wall stops a player on the floor", () => {
    const start = [12, supportAt(12, 7, support), 7] as const;
    const end = walk(start, 0, 3);
    console.log(`pit wall floor walk -> z ${end.z.toFixed(2)} (floor at -2.50, rim at z 1)`);
    expect(end.y).toBeLessThan(0);
  });

  it("the rim still stops a player walking in from the plateau", () => {
    const start = [12, ground(12, -2), -2] as const;
    const end = walk(start, Math.PI, 3);
    console.log(`pit rim  from z -2.00 -> stopped z ${end.z.toFixed(2)}`);
    expect(end.z).toBeLessThan(1.1);
    expect(end.y).toBeGreaterThan(-0.2);
  });

  it("the temporary stairs are still a way down", () => {
    console.log(`stairs   ${built.counts.access} boxes of temporary access`);
    expect(built.counts.access).toBe(24);
  });
});
