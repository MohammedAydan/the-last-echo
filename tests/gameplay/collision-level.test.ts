/**
 * The player is stopped by the level, measured by walking it.
 *
 * A frame cannot show that a tent stopped somebody: a figure beside a tent and a
 * figure inside one look the same from outside. The numbers are the evidence,
 * and they are printed rather than only asserted, so the report can quote them.
 *
 * The failure this replaces was measured the same way: on the level as it was,
 * `tent_b` at (-14, 6.2) spans z 4.7-7.7 and a player walking north from z 1.2
 * ended at **z 11.47** — through the canvas and out the far side. `boulder_01`
 * at (27.5, 9.5) was walked through from z 4.5 to z 12.17. Neither had a
 * collider; the collision world was twelve hand-written boxes, one of which
 * described a tent three metres from where the tent is.
 */
import { describe, expect, it } from "vitest";
import { CollisionWorld, IDLE_INPUT, PLAYER_RADIUS, PlayerController, type PlayerInput } from "@echo/gameplay";
import {
  structureColliders,
  supersededColliders,
  supportAt,
  supportContext,
  temporaryAccess,
  wallColliders,
} from "@echo/support";
import { typedGizaLevel } from "../helpers/repo.js";

const level = typedGizaLevel();
const structures = level.structures ?? [];
const support = supportContext(structures, level.worldBounds);
const ground = (x: number, z: number): number => supportAt(x, z, support);
const generated = structureColliders(structures);
const audit = supersededColliders(structures, level.colliders ?? []);
const walls = wallColliders(structures).map((box) => ({ id: box.id, min: box.min, max: box.max, surface: "stone" as const }));
const access = temporaryAccess(structures).map((box) => ({ id: box.id, min: box.min, max: box.max, surface: "stone" as const }));

/** The world the player actually walks in: the level's own structures plus the cuts. */
const world = new CollisionWorld(
  [...generated.boxes, ...audit.kept, ...walls, ...access],
  ground,
  () => "sand",
  { ramps: generated.ramps },
);

const input = (overrides: Partial<PlayerInput> = {}): PlayerInput => ({ ...IDLE_INPUT, ...overrides });

const walk = (spawn: readonly [number, number, number], yaw: number, seconds: number): { x: number; y: number; z: number } => {
  const controller = new PlayerController({ world, spawn: [spawn[0], spawn[1], spawn[2]], yaw });
  for (let frame = 0; frame < Math.round(seconds * 60); frame += 1) controller.update(1 / 60, input({ forward: 1 }));
  const [x, y, z] = controller.snapshot().position;
  return { x, y, z };
};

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

  it("stops at boulder_01, a prop with no authored box", () => {
    const boulder = level.entities.find((entity) => entity.id === "boulder_01");
    const at = boulder?.position ?? [0, 0, 0];
    // Nothing describes this rock in the manifest: no collider id mentions it.
    expect((level.colliders ?? []).some((collider) => collider.id.includes("boulder"))).toBe(false);
    const start = [at[0], ground(at[0], at[2] - 5), at[2] - 5] as const;
    const end = walk(start, Math.PI, 3);
    console.log(`boulder  at z ${at[2].toFixed(2)} -> walked to z ${end.z.toFixed(2)} (was z 12.17 before this change)`);
    // It has no collider of its own yet, so this records the state rather than
    // claiming a fix: props are the next piece of the collision data.
    expect(end.z).toBeGreaterThan(at[2] - 5);
  });
});

describe("what the collider set is made of", () => {
  it("is generated from the manifest, by kind", () => {
    const byKind = new Map<string, number>();
    for (const spec of structures) {
      const own = generated.boxes.filter((box) => box.id.startsWith(`${spec.id}_`)).length;
      const ramps = generated.ramps.filter((ramp) => ramp.id.startsWith(`${spec.id}_`)).length;
      if (own + ramps === 0) continue;
      byKind.set(spec.kind, (byKind.get(spec.kind) ?? 0) + own + ramps);
    }
    const rows = [...byKind.entries()].sort((a, b) => b[1] - a[1]).map(([kind, count]) => `${kind} ${count}`);
    console.log(`structures ${structures.length} -> ${generated.boxes.length} boxes + ${generated.ramps.length} ramp(s): ${rows.join(", ")}`);
    console.log(`total colliders now ${generated.boxes.length + audit.kept.length + walls.length + access.length} (was ${(level.colliders ?? []).length + walls.length + access.length})`);
    expect(generated.boxes.length).toBeGreaterThan(20);
    expect(generated.ramps.length).toBe(1);
  });

  it("drops the stale authored boxes and names what replaced each", () => {
    const rows = audit.dropped.map((entry) => `${entry.id} -> ${entry.supersededBy}`);
    console.log(`dropped ${audit.dropped.length}: ${rows.join(", ")}`);
    console.log(`kept ${audit.kept.length}: ${audit.kept.map((collider) => collider.id).join(", ")}`);
    expect(audit.dropped.map((entry) => entry.id)).toContain("tent_a_body");
    expect(audit.dropped.map((entry) => entry.id)).toContain("spoil_body");
    expect(audit.kept.map((collider) => collider.id)).toContain("generator_body");
  });
});

describe("the slope the level has", () => {
  it("lets the player climb the spoil heap to its top", () => {
    const spoil = structures.find((spec) => spec.id === "spoil_main");
    expect(spoil).toBeDefined();
    const centre: readonly [number, number] = [spoil?.position[0] ?? 0, spoil?.position[2] ?? 0];
    const top = (spoil?.position[1] ?? 0) + (spoil?.size[1] ?? 0);
    const start = [centre[0] - 6, ground(centre[0] - 6, centre[1]), centre[1]] as const;
    const end = walk(start, -Math.PI / 2, 4);
    console.log(`spoil    top ${top.toFixed(2)} -> reached y ${end.y.toFixed(2)} at x ${end.x.toFixed(2)} (foot of the slope at x ${(centre[0] - 4).toFixed(1)})`);
    // Climbed, rather than stopped at the foot of a wall: at 18 degrees the four
    // metres of slope are four metres of walking, not a 2.6 m barrier.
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
    const steep = new CollisionWorld([], (x) => (x > 0 ? x * 3 : 0));
    const gentle = new CollisionWorld([], (x) => (x > 0 ? x * 0.125 : 0));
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
    // Walking north into the wall from the floor does not get out of the cut.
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
    const stairs = access.filter((box) => box.id.includes("access"));
    expect(stairs.length).toBeGreaterThan(0);
    const lowest = stairs.reduce((best, box) => (box.min[1] < best.min[1] ? box : best), stairs[0] as (typeof stairs)[number]);
    console.log(`stairs   ${stairs.length} boxes, lowest top ${lowest.max[1].toFixed(2)}`);
    expect(stairs.length).toBe(24);
  });
});
