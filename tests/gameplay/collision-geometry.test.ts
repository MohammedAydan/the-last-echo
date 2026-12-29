/**
 * The collision world is built from the level, and the ground says what it is.
 *
 * Three defects, one cause. `surfaceAt` answered "sand" for a pit floor, a spoil
 * heap and a trench, because the ground was a height function and the surface
 * was thrown away at the boundary. The colliders were twelve hand-authored
 * boxes, and one of them — `tent_a_body` — still sits at z 8.5-11.5 while
 * `tent_a` moved to z 14.6, so the level had a wall in open ground and a tent
 * you could walk through. And there was no slope limit at all, so a height field
 * with a vertical face in it was as walkable as a floor.
 *
 * Each test below was written against the behaviour that was wrong, not against
 * the code that replaced it.
 */
import { describe, expect, it } from "vitest";
import {
  CollisionWorld,
  IDLE_INPUT,
  PlayerController,
  heightOnlyGround,
  type GroundSampler,
  type PlayerInput,
} from "@echo/gameplay";
import { floorAt, structureColliders, supersededColliders, supportContext } from "@echo/support";
import { typedGizaLevel } from "../helpers/repo.js";

const level = typedGizaLevel();
const structures = level.structures ?? [];
const generated = structureColliders(structures);

const input = (overrides: Partial<PlayerInput> = {}): PlayerInput => ({ ...IDLE_INPUT, ...overrides });

/** A ground that is a height field with one surface, which is all a flat test needs. */
const flat = (height: (x: number, z: number) => number, surface: "sand" | "stone" | "gravel" | "rubble" = "sand"): GroundSampler =>
  heightOnlyGround(height, surface);

describe("the surface a foot lands on", () => {
  it("comes from the ground, not from a default", () => {
    const world = new CollisionWorld([], flat(() => 0, "rubble"));
    expect(world.surfaceAt(0, 0)).toBe("rubble");
  });

  it("is the surface of the thing under the feet, not of the roof overhead", () => {
    const world = new CollisionWorld(
      [
        { id: "deck", min: [-1, 0.9, -1], max: [1, 1, 1], surface: "wood" },
        { id: "roof", min: [-1, 2.2, -1], max: [1, 2.6, 1], surface: "metal" },
      ],
      flat(() => 0, "sand"),
    );
    // Standing at 1 m: the deck is under the feet, the roof is over the head.
    expect(world.surfaceAt(0, 0, 1)).toBe("wood");
    // Standing at 2.7 m on the roof: the roof is what is under the feet now.
    expect(world.surfaceAt(0, 0, 2.7)).toBe("metal");
  });

  it("follows the region the ground is painted with", () => {
    const ground = (x: number): { height: number; surface: "sand" | "gravel" } =>
      x > 2 ? { height: 0, surface: "gravel" } : { height: 0, surface: "sand" };
    const world = new CollisionWorld([], (x, z) => ({ ...ground(x), height: ground(x).height + z * 0 }));
    expect(world.surfaceAt(0, 0)).toBe("sand");
    expect(world.surfaceAt(4, 0)).toBe("gravel");
  });
});

describe("a collider with a rotation", () => {
  const wall = {
    id: "yawed_wall",
    centre: [0, 1, 0] as const,
    halfExtents: [2, 1, 0.2] as const,
    yaw: Math.PI / 2,
    surface: "wood" as const,
  };

  it("blocks along the direction it was turned to, not the one it was drawn in", () => {
    const world = new CollisionWorld([wall], flat(() => 0));
    // Turned 90 degrees, the long axis is z: a body 1.5 m out along z is inside.
    expect(world.blocked(0, 1.5, 0.35, 0, 1.7)).toBe(true);
    // And the same distance along x is outside it.
    expect(world.blocked(1.5, 0, 0.35, 0, 1.7)).toBe(false);
  });

  it("is the shape a physics engine takes, so the solver can be swapped", () => {
    const world = new CollisionWorld([wall], flat(() => 0));
    const [box] = world.colliders;
    expect(box?.centre).toEqual([0, 1, 0]);
    expect(box?.halfExtents).toEqual([2, 1, 0.2]);
    expect(box?.yaw).toBeCloseTo(Math.PI / 2, 6);
  });
});

describe("the slope limit", () => {
  it("refuses ground steeper than a player can stand on", () => {
    const world = new CollisionWorld([], flat((x) => (x > 0 ? x * 3 : 0), "gravel"));
    expect(world.slopeAt(1, 0)).toBeGreaterThan(world.maxSlopeRadians);
    expect(world.isWalkable(1, 0)).toBe(false);
  });

  it("does not let the player walk up a face they cannot stand on", () => {
    const world = new CollisionWorld([], flat((x) => (x > 0 ? x * 3 : 0), "gravel"));
    const controller = new PlayerController({ world, spawn: [-1.5, 0, 0] });
    for (let frame = 0; frame < 180; frame += 1) controller.update(1 / 60, input({ strafe: 1 }));
    // Stopped at the foot of the face rather than climbing it.
    expect(controller.snapshot().position[0]).toBeLessThan(0.2);
    expect(controller.snapshot().position[1]).toBeLessThan(0.1);
  });

  it("lets the player walk up a slope that is gentle enough", () => {
    const world = new CollisionWorld([], flat((x) => (x > 0 ? x * 0.125 : 0), "gravel"));
    expect(world.isWalkable(4, 0)).toBe(true);
    const controller = new PlayerController({ world, spawn: [-1.5, 0, 0] });
    for (let frame = 0; frame < 180; frame += 1) controller.update(1 / 60, input({ strafe: 1 }));
    const position = controller.snapshot().position;
    expect(position[0]).toBeGreaterThan(2);
    expect(position[1]).toBeGreaterThan(0.25);
  });
});

describe("the level's own structures as colliders", () => {
  it("gives every kind of structure a decision, and only a hole none", () => {
    const ids = new Set(generated.boxes.map((box) => box.id).concat(generated.ramps.map((ramp) => ramp.id)));
    for (const spec of structures) {
      const covered = [...ids].some((id) => id.startsWith(`${spec.id}_`));
      const isHole = spec.kind === "excavation" || spec.kind === "trench" || spec.kind === "rope" || spec.kind === "stairs";
      expect(covered).toBe(!isHole);
    }
  });

  it("puts the tent's collider where the tent is", () => {
    const tent = structures.find((spec) => spec.id === "tent_a");
    expect(tent).toBeDefined();
    const body = generated.boxes.find((box) => box.id === "tent_a_body");
    expect(body).toBeDefined();
    expect(body?.centre[0]).toBeCloseTo(tent?.position[0] ?? 0, 6);
    expect(body?.centre[2]).toBeCloseTo(tent?.position[2] ?? 0, 6);
    // The authored collider this replaces is at z 8.5-11.5, three metres away.
    const authored = (level.colliders ?? []).find((collider) => collider.id === "tent_a_body");
    expect(authored).toBeDefined();
    expect(Math.abs((authored?.min[2] ?? 0) - (tent?.position[2] ?? 0))).toBeGreaterThan(2);
  });

  it("gives a frame posts and a heap a slope, not a volume", () => {
    const scaffold = structures.find((spec) => spec.kind === "scaffold");
    expect(scaffold).toBeDefined();
    const posts = generated.boxes.filter((box) => box.id.startsWith(`${scaffold?.id ?? ""}_post_`));
    expect(posts.length).toBe(4);
    // A post is a post: a scaffold's bounding box would wall off the pit edge.
    expect((posts[0]?.halfExtents[0] ?? 1) * 2).toBeLessThan(0.2);

    const spoil = structures.find((spec) => spec.kind === "spoil");
    expect(spoil).toBeDefined();
    const ramp = generated.ramps.find((candidate) => candidate.id === `${spoil?.id ?? ""}_slope`);
    expect(ramp).toBeDefined();
    // 2.6 m over 8 m is 18 degrees: the one slope in the level you can climb.
    const rise = Math.abs((ramp?.highY ?? 0) - (ramp?.lowY ?? 0));
    const run = ramp?.axis === "x"
      ? Math.abs((ramp?.max[0] ?? 0) - (ramp?.min[0] ?? 0))
      : Math.abs((ramp?.max[1] ?? 0) - (ramp?.min[1] ?? 0));
    expect(Math.atan(rise / run)).toBeLessThan(0.6);
  });
});

describe("the footfall that ends a walk", () => {
  it("carries the surface under the foot and the noise of the walk it ended", () => {
    const world = new CollisionWorld([], flat(() => 0, "stone"));
    const controller = new PlayerController({ world, spawn: [0, 0, 0] });
    for (let frame = 0; frame < 90; frame += 1) controller.update(1 / 60, input({ forward: 1 }));
    for (let frame = 0; frame < 60; frame += 1) controller.update(1 / 60, IDLE_INPUT);
    const halt = controller.drainHalt();
    expect(halt).not.toBeNull();
    expect(halt?.surface).toBe("stone");
    expect(halt?.eventId).toBe("audio.step.stone_stop");
    // A stop is as loud as the walk it ended, not as quiet as the frame it stopped on.
    expect(halt?.noise ?? 0).toBeGreaterThan(0.2);
    // And it is drained once: a second read does not fire it again.
    expect(controller.drainHalt()).toBeNull();
  });
});

describe("authored colliders a structure has replaced", () => {
  it("drops the stale copies and keeps what no structure describes", () => {
    const audit = supersededColliders(structures, level.colliders ?? []);
    const dropped = audit.dropped.map((entry) => entry.id);
    // Named after its tent and three metres away from it.
    expect(dropped).toContain("tent_a_body");
    // No shared name at all: `spoil_body` would stand in the way of the ramp.
    expect(dropped).toContain("spoil_body");
    // A prop's own box is not a structure's copy and stays.
    expect(audit.kept.map((collider) => collider.id)).toContain("generator_body");
    expect(audit.kept.map((collider) => collider.id)).toContain("crates_body");
  });
});

describe("a rotated cut's floor", () => {
  it("is found in the cut's own frame, not in the world's", () => {
    const rotated = [
      { id: "rotated_pit", kind: "excavation" as const, position: [0, 0, 0] as const, size: [8, 2, 4] as const, yaw: 90 },
    ];
    const context = supportContext(rotated, { x: 100, z: 100 });
    // Turned 90 degrees the 8 m side runs along z, so a point 3 m out along z is
    // on the floor and the same distance along x is not. The inverse used to be
    // the forward rotation, which is the identity only while every cut is
    // unrotated — and both of Giza's are, so the error was invisible.
    expect(floorAt(0, 3, context)).not.toBeNull();
    expect(floorAt(3, 0, context)).toBeNull();
  });
});
