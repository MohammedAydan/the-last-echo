/**
 * Props are colliders, and the rock that walked through tonight is the test.
 *
 * The failure, measured on the level as it was: a player walking north from
 * z 4.50 at `boulder_01` (27.5, 9.5) ended at **z 12.17** — through the rock and
 * out the far side — because a prop's size lived only in a CSV the runtime never
 * reads. The stop coordinate is the evidence, and so is the second assertion: a
 * player who stops three metres short passes a stop test and is still wrong.
 */
import { describe, expect, it } from "vitest";
import { CollisionWorld, IDLE_INPUT, PLAYER_RADIUS, PlayerController, type PlayerInput } from "@echo/gameplay";
import { propBoxColliders, supportAt, supportContext, type PlacedProp } from "@echo/support";
import { propCategoryOf, propSurfaceFor } from "@echo/shared-contracts";
import { generatedAssetIds } from "@echo/masonry";
import { readJson, typedGizaLevel } from "../helpers/repo.js";

interface RegistryEntry {
  assetId: string;
  runtimePath: string;
  bounds?: readonly [number, number, number];
  boundsCentre?: readonly [number, number, number];
  boundsFrom?: { path: string; sha256: string };
}

const registry = readJson<{ assets: RegistryEntry[] }>("assets/manifests/asset-registry.json");
const byId = new Map(registry.assets.map((entry) => [entry.assetId, entry]));

const level = typedGizaLevel();
const structures = level.structures ?? [];
const support = supportContext(structures, level.worldBounds);
const ground = (x: number, z: number): number => supportAt(x, z, support);

// A generated piece is not a prop: the kit builds it from parameters and measured
// its own boxes, so there is no registry row to read bounds from. It is collided
// from the kit's boxes in the collision world, and counting it here as an
// unmeasured prop would report correct geometry as a hole.
const generated = new Set(generatedAssetIds());
const props: PlacedProp[] = level.entities.filter((entity) => !generated.has(entity.asset)).map((entity) => {
  // The manifest's entity names its asset by id; the resolved level a runtime
  // sees carries the registry entry, which is where the bounds come from.
  const assetId = entity.asset;
  const entry = byId.get(assetId);
  return {
    id: entity.id,
    assetId,
    position: [entity.position[0], entity.position[1], entity.position[2]] as const,
    yaw: entity.yaw,
    scale: entity.scale ?? 1,
    ...(entry?.bounds === undefined ? {} : { bounds: entry.bounds }),
    ...(entry?.boundsCentre === undefined ? {} : { boundsCentre: entry.boundsCentre }),
  };
});

const propCollision = propBoxColliders(props);
const world = new CollisionWorld(propCollision.boxes, ground, () => "sand");
const input = (overrides: Partial<PlayerInput> = {}): PlayerInput => ({ ...IDLE_INPUT, ...overrides });

describe("the rock that walked through", () => {
  it("stops the player at boulder_01's face, and not inside it", () => {
    const boulder = level.entities.find((entity) => entity.id === "boulder_01");
    expect(boulder).toBeDefined();
    const [x, , z] = boulder?.position ?? [0, 0, 0];
    const entry = byId.get(boulder?.asset ?? "");
    expect(entry?.bounds).toBeDefined();
    const depth = entry?.bounds?.[2] ?? 0;

    const controller = new PlayerController({ world, spawn: [x, ground(x, z - 5), z - 5], yaw: Math.PI });
    for (let frame = 0; frame < 180; frame += 1) controller.update(1 / 60, input({ forward: 1 }));
    const end = controller.snapshot().position;

    console.log(`boulder_01 at z ${z.toFixed(2)}, ${depth.toFixed(3)} m deep, yaw ${boulder?.yaw ?? 0} deg -> stopped at z ${end[2].toFixed(2)} (was z 12.17 before)`);
    // The rock is placed at 38 degrees, so the face the player meets is not
    // `depth / 2` away from its centre: the assertion is against the collider
    // itself rather than against arithmetic that ignores the rotation.
    const feet = end[1];
    // Not standing inside it.
    expect(world.blocked(end[0], end[2], PLAYER_RADIUS - 0.02, feet, 1.7)).toBe(false);
    // And one more step forward is refused, so what stopped the player is the
    // rock and not the end of the walk.
    expect(world.blocked(end[0], end[2] + 0.05, PLAYER_RADIUS, feet, 1.7)).toBe(true);
    // It is still short of the rock's centre, which is the failure that matters.
    expect(Math.abs(end[2] - z)).toBeGreaterThan(depth / 2);
  });
});

describe("the prop collider set", () => {
  it("classifies every category a level places", () => {
    const categories = [...new Set(props.map((prop) => propCategoryOf(prop.assetId)))].sort();
    const undecided = categories.filter((category) => propSurfaceFor(`${category}.x`) === null);
    console.log(`props ${props.length}, categories ${categories.length}: ${categories.join(", ")}`);
    expect(undecided).toEqual([]);
  });

  it("measures every prop it does not skip, and says why it skipped the rest", () => {
    const unmeasured = propCollision.skipped.filter((entry) => entry.reason === "unmeasured");
    const steppable = propCollision.skipped.filter((entry) => entry.reason === "steppable");
    console.log(`boxes ${propCollision.boxes.length}, steppable ${steppable.length} (sandbags), unmeasured ${unmeasured.length}, unclassified ${propCollision.skipped.filter((entry) => entry.reason === "unclassified").length}`);
    // The build step refuses to write a manifest with an unmeasured prop, so a
    // prop with no box here is a prop that is deliberately a step.
    expect(unmeasured).toEqual([]);
    expect(steppable.length).toBeGreaterThan(80);
    expect(propCollision.boxes.length).toBeGreaterThanOrEqual(20);
  });
});
