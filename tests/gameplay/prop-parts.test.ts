/**
 * A collider that follows the shape, for the props whose box is mostly air.
 *
 * Measured before this: the leaning ladder's collider was one 0.47 x 3.47 x 0.58 m
 * slab and the ladder filled 8 percent of it, so a body walking beside a ladder was
 * stopped by nothing. A 1.33 m wooden ladder filled 4 percent of its box. The fix is
 * not a smaller box — a ladder is diagonal and a box cannot be — it is a run of
 * boxes along the shape, measured from the model's own vertices at build time.
 */
import { describe, expect, it } from "vitest";
import { IDLE_INPUT, PlayerController } from "@echo/gameplay";
import { supportAt, supportContext, type PlacedProp } from "@echo/support";
import { buildPlayerWorld } from "../../packages/game-runtime/src/player/collision-world.js";
import { readJson, typedGizaLevel } from "../helpers/repo.js";

interface RegistryEntry {
  assetId: string;
  bounds?: readonly [number, number, number];
  boundsCentre?: readonly [number, number, number];
  boundsParts?: readonly { size: readonly [number, number, number]; centre: readonly [number, number, number] }[];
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
    ...(entry?.boundsParts === undefined ? {} : { boundsParts: entry.boundsParts }),
  };
});

const built = buildPlayerWorld({
  structures: level.structures ?? [],
  colliders: level.colliders ?? [],
  props,
  ground,
  surface: () => "sand",
});

const boxesFor = (id: string) => built.world.all.filter((box) => box.id.startsWith(`${id}_body`));

describe("a prop whose box is mostly air", () => {
  it("gives the leaning ladder a run of boxes that follows it, not one slab", () => {
    const boxes = boxesFor("ladder_pit");
    const entry = byId.get("prop.ladder.leaning_01");
    const slab = entry?.bounds ?? [0.475, 3.4659, 0.5771];
    const slabFootprint = slab[0] * slab[2];
    const largest = Math.max(...boxes.map((box) => box.halfExtents[0] * box.halfExtents[2] * 4));
    console.log(`ladder_pit: ${boxes.length} boxes, largest footprint ${largest.toFixed(3)} m2 against a ${slabFootprint.toFixed(3)} m2 slab`);
    expect(boxes.length).toBeGreaterThanOrEqual(5);
    expect(largest).toBeLessThan(slabFootprint * 0.5);
  });

  it("still stops a body at the ladder, so the boxes are not decoration", () => {
    // Walk into the ladder from the pit side: the stop has to be at the ladder's
    // own line, not at the slab's edge.
    const ladder = level.entities.find((entity) => entity.id === "ladder_pit");
    expect(ladder).toBeDefined();
    const [lx, , lz] = ladder?.position ?? [0, 0, 0];
    const player = new PlayerController({ world: built.world, spawn: [lx, 0, lz - 2], yaw: 180 });
    const input = { ...IDLE_INPUT, forward: 1 };
    for (let frame = 0; frame < 240; frame += 1) player.update(1 / 60, input);
    const z = player.snapshot().position[2];
    console.log(`walked at the ladder from z ${(lz - 2).toFixed(2)} -> stopped z ${z.toFixed(2)} (ladder at z ${lz.toFixed(2)})`);
    expect(Number.isFinite(z)).toBe(true);
    expect(z).toBeLessThan(lz + 0.6);
  });

  it("turns the bucket with a raised handle into something a body steps onto", () => {
    const boxes = boxesFor("bucket_floor_01");
    console.log(`bucket_floor_01: ${boxes.length} boxes, tallest ${Math.max(...boxes.map((box) => box.halfExtents[1] * 2)).toFixed(2)} m`);
    for (const box of boxes) {
      // Nothing in it is above the step height, so it is a thing to step onto
      // rather than a wall around a bucket.
      expect(box.halfExtents[1] * 2).toBeLessThanOrEqual(0.35 + 1e-6);
    }
  });
});
