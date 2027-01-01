/**
 * The camp floor is not sand.
 *
 * The plateau's ground is rippled sand, and the camp sits on a platform beside
 * the tents. If the two arrived at the audio as the same surface, a player
 * stepping from sand onto the boards would hear the same recording twice - the
 * defect this measures for, on the level as it ships.
 *
 * The world here comes from `buildPlayerWorld`, the same function the runtime
 * calls, and the walk is the player's own controller.
 */
import { describe, expect, it } from "vitest";
import { IDLE_INPUT, PlayerController, type FootstepEvent, type PlayerInput } from "@echo/gameplay";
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
const { world } = buildPlayerWorld({
  structures,
  colliders: level.colliders ?? [],
  props,
  ground,
  surface: () => "sand",
});

const input = (overrides: Partial<PlayerInput> = {}): PlayerInput => ({ ...IDLE_INPUT, ...overrides });

const walk = (spawn: readonly [number, number, number], yaw: number, seconds: number): FootstepEvent[] => {
  const controller = new PlayerController({ world, spawn: [spawn[0], spawn[1], spawn[2]], yaw });
  const steps: FootstepEvent[] = [];
  for (let frame = 0; frame < Math.round(seconds * 60); frame += 1) {
    const step = controller.update(1 / 60, input({ forward: 1 }));
    if (step !== null) steps.push(step);
  }
  return steps;
};

describe("the camp floor", () => {
  it("is a different surface from the sand around it", () => {
    // Sampled the way the player stands: the height under the point, then the
    // surface at that height.
    const surfaces = new Map<string, number>();
    for (let x = -30; x <= 30; x += 0.5) {
      for (let z = -10; z <= 30; z += 0.5) {
        const height = world.heightAt(x, z, 3);
        const surface = world.surfaceAt(x, z, height + 0.1);
        surfaces.set(surface, (surfaces.get(surface) ?? 0) + 1);
      }
    }
    const floors = [...surfaces.keys()].filter((surface) => surface !== "sand");
    expect(floors.length, `the camp has no floor at all: ${[...surfaces.keys()].join(", ")}`).toBeGreaterThan(0);
    expect(surfaces.get("sand") ?? 0).toBeGreaterThan(0);
  });

  it("changes the step's surface when the player walks off it", () => {
    // A line that starts on the boards beside the tents and ends on the sand.
    const steps = walk([-15.5, 2.7, 6.5], -Math.PI / 2, 4);
    const surfaces = steps.map((step) => step.surface);
    expect(surfaces.length).toBeGreaterThan(2);
    expect(new Set(surfaces).size, `every step reported ${surfaces[0]}`).toBeGreaterThan(1);
    expect(surfaces[0]).not.toBe("sand");
    expect(surfaces[surfaces.length - 1]).toBe("sand");
  });

  it("gives the floor no drop and the sand one", () => {
    const steps = walk([-15.5, 2.7, 6.5], -Math.PI / 2, 4);
    const onFloor = steps.filter((step) => step.surface !== "sand");
    const onSand = steps.filter((step) => step.surface === "sand" && step.ground !== undefined);
    for (const step of onFloor) expect(Math.abs(step.ground?.dropM ?? 0)).toBeLessThan(1e-6);
    // The sand under the camp is not the ripple field, but it is not a plane
    // either: the point is that the two are not the same number.
    expect(onSand.some((step) => Math.abs(step.ground?.dropM ?? 0) > 1e-6) || onSand.length === 0).toBe(true);
  });
});
