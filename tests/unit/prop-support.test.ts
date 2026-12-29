import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { LevelManifest } from "@echo/shared-contracts";
import { restingY, supportAt, supportContext } from "../../packages/game-runtime/src/visuals/support.js";
import { REPO_ROOT, loadRegistry, typedGizaLevel } from "../helpers/repo.js";

/**
 * Nothing floats.
 *
 * The user reported it from a frame: a ladder hanging over the pit, a crowbar
 * under it touching nothing, a plank over open air. All three were placed by
 * the same code path, which put every prop at its manifest height and never
 * asked what was underneath, so a prop authored over the excavation stood two
 * and a half metres above the floor.
 *
 * This test asks the question the runtime now asks: what is under this prop's
 * footprint, how far above it is the prop's bottom, and does that gap exceed
 * what the ground mesh itself can account for.
 *
 * The tolerance is the ground's own resolution, not a fudge. `buildGround`
 * tessellates the plateau at a two metre step (site.ts, regionStep and the
 * comment on the slab grid) while the relief field's finest octave is 0.67 m at
 * about 0.06 m amplitude, and the octave above it 1.33 m at 0.11 m. Between two
 * mesh vertices the drawn ground can therefore sit up to ~0.12 m below the
 * analytic surface the placement samples. Anything above that is a prop with
 * nothing under it.
 */
const GROUND_TOLERANCE_M = 0.12;

interface Box {
  readonly min: readonly [number, number, number];
  readonly max: readonly [number, number, number];
}

/** The bounding box of a GLB in its own space, node transforms applied. */
const readGlbBounds = (path: string): Box | null => {
  const bytes = readFileSync(resolve(REPO_ROOT, path));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== 0x46546c67) return null;
  let offset = 12;
  let json: {
    nodes?: readonly {
      matrix?: readonly number[];
      translation?: readonly number[];
      rotation?: readonly number[];
      scale?: readonly number[];
      mesh?: number;
      children?: readonly number[];
    }[];
    meshes?: readonly { primitives: readonly { attributes: { POSITION: number } }[] }[];
    accessors?: readonly { min?: readonly number[]; max?: readonly number[] }[];
    scenes?: readonly { nodes: readonly number[] }[];
    scene?: number;
  } | null = null;
  while (offset < bytes.byteLength) {
    const length = view.getUint32(offset, true);
    const type = view.getUint32(offset + 4, true);
    if (type === 0x4e4f534a) {
      json = JSON.parse(new TextDecoder().decode(bytes.subarray(offset + 8, offset + 8 + length)));
      break;
    }
    offset += 8 + length;
  }
  if (json?.nodes === undefined || json.meshes === undefined || json.accessors === undefined) return null;

  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const multiply = (a: readonly number[], b: readonly number[]): number[] =>
    Array.from({ length: 16 }, (_, index) => {
      const row = Math.floor(index / 4);
      const column = index % 4;
      let sum = 0;
      for (let k = 0; k < 4; k += 1) sum += (a[row * 4 + k] as number) * (b[k * 4 + column] as number);
      return sum;
    });
  const local = (node: NonNullable<NonNullable<typeof json>["nodes"]>[number]): number[] => {
    if (node.matrix !== undefined) {
      const m = node.matrix;
      return [m[0]!, m[4]!, m[8]!, m[12]!, m[1]!, m[5]!, m[9]!, m[13]!, m[2]!, m[6]!, m[10]!, m[14]!, m[3]!, m[7]!, m[11]!, m[15]!];
    }
    const [tx, ty, tz] = (node.translation ?? [0, 0, 0]) as [number, number, number];
    const [x, y, z, w] = (node.rotation ?? [0, 0, 0, 1]) as [number, number, number, number];
    const [sx, sy, sz] = (node.scale ?? [1, 1, 1]) as [number, number, number];
    const rotation = [
      1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 0,
      2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), 0,
      2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y), 0,
      0, 0, 0, 1,
    ];
    const scale = [sx, 0, 0, 0, 0, sy, 0, 0, 0, 0, sz, 0, 0, 0, 0, 1];
    const translation = [1, 0, 0, tx, 0, 1, 0, ty, 0, 0, 1, tz, 0, 0, 0, 1];
    return multiply(translation, multiply(rotation, scale));
  };

  let min: [number, number, number] = [Infinity, Infinity, Infinity];
  let max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  const walk = (index: number, parent: readonly number[]): void => {
    const node = json!.nodes![index]!;
    const world = multiply(parent, local(node));
    if (node.mesh !== undefined) {
      for (const primitive of json!.meshes![node.mesh]!.primitives) {
        const accessor = json!.accessors![primitive.attributes.POSITION]!;
        if (accessor.min === undefined || accessor.max === undefined) continue;
        for (const cx of [accessor.min[0]!, accessor.max[0]!]) {
          for (const cy of [accessor.min[1]!, accessor.max[1]!]) {
            for (const cz of [accessor.min[2]!, accessor.max[2]!]) {
              const point = [
                world[0]! * cx + world[1]! * cy + world[2]! * cz + world[3]!,
                world[4]! * cx + world[5]! * cy + world[6]! * cz + world[7]!,
                world[8]! * cx + world[9]! * cy + world[10]! * cz + world[11]!,
              ] as const;
              for (let axis = 0; axis < 3; axis += 1) {
                min[axis] = Math.min(min[axis]!, point[axis]!);
                max[axis] = Math.max(max[axis]!, point[axis]!);
              }
            }
          }
        }
      }
    }
    for (const child of node.children ?? []) walk(child, world);
  };
  for (const root of json.scenes?.[json.scene ?? 0]?.nodes ?? []) walk(root, identity);
  if (!Number.isFinite(min[1])) return null;
  return { min, max };
};

interface Placement {
  readonly id: string;
  readonly asset: string;
  readonly x: number;
  readonly z: number;
  readonly bottom: number;
  readonly top: number;
  readonly halfX: number;
  readonly halfZ: number;
  readonly yaw: number;
}

/** Extents of a yawed footprint on the world axes. */
const extent = (placement: Placement): readonly [number, number] => {
  const yaw = (placement.yaw * Math.PI) / 180;
  return [
    Math.abs(Math.cos(yaw)) * placement.halfX + Math.abs(Math.sin(yaw)) * placement.halfZ,
    Math.abs(Math.sin(yaw)) * placement.halfX + Math.abs(Math.cos(yaw)) * placement.halfZ,
  ];
};

const overlaps = (a: Placement, b: Placement): boolean => {
  const [ax, az] = extent(a);
  const [bx, bz] = extent(b);
  return Math.abs(a.x - b.x) <= ax + bx && Math.abs(a.z - b.z) <= az + bz;
};

const contains = (placement: Placement, x: number, z: number): boolean => {
  const yaw = (-placement.yaw * Math.PI) / 180;
  const dx = x - placement.x;
  const dz = z - placement.z;
  const lx = dx * Math.cos(yaw) - dz * Math.sin(yaw);
  const lz = dx * Math.sin(yaw) + dz * Math.cos(yaw);
  return Math.abs(lx) <= placement.halfX && Math.abs(lz) <= placement.halfZ;
};

const audit = (level: LevelManifest, place: (authoredY: number, support: number) => number) => {
  const registry = loadRegistry();
  const byId = new Map(registry.assets.map((asset) => [asset.assetId, asset]));
  const structures = level.structures ?? [];
  const context = supportContext(structures, level.worldBounds);

  const placements: Placement[] = [];
  const missing: string[] = [];
  for (const entity of level.entities ?? []) {
    const record = byId.get(entity.asset);
    if (record === undefined) {
      missing.push(`${entity.id}:${entity.asset}`);
      continue;
    }
    const bounds = readGlbBounds(record.runtimePath);
    if (bounds === null) {
      missing.push(`${entity.id}:${entity.asset}:no-bounds`);
      continue;
    }
    const scale = entity.scale ?? 1;
    const support = supportAt(entity.position[0], entity.position[2], context);
    const bottom = place(entity.position[1], support) + bounds.min[1] * scale;
    placements.push({
      id: entity.id,
      asset: entity.asset,
      x: entity.position[0],
      z: entity.position[2],
      bottom,
      top: place(entity.position[1], support) + bounds.max[1] * scale,
      halfX: ((bounds.max[0] - bounds.min[0]) * scale) / 2,
      halfZ: ((bounds.max[2] - bounds.min[2]) * scale) / 2,
      yaw: entity.yaw,
    });
  }

  const structureTops = structures
    .filter((spec) => spec.kind === "table" || spec.kind === "crate")
    .map((spec) => ({
      id: spec.id,
      x: spec.position[0],
      z: spec.position[2],
      top: spec.position[1] + spec.size[1],
      halfX: spec.size[0] / 2,
      halfZ: spec.size[2] / 2,
      yaw: spec.yaw ?? 0,
    }));

  const rows = placements.map((placement) => {
    // A prop's pivot is its base (every GLB in the registry is authored that
    // way), so the surface it stands on is the one under the pivot. Sampling the
    // bounding box instead would lift a leaning ladder onto the rim it leans
    // against, and drop a crate that overhangs the pit edge.
    const { x, z } = placement;
    let support = supportAt(x, z, context);
    let what = "ground";
    // Anything whose top is at or under the prop's bottom, within the ground
    // tolerance, can be what it rests on: a crate on a crate, a compass on the
    // table. A surface above the prop's bottom is not a support, it is an
    // intersection, and the prop keeps the ground it was placed on.
    for (const top of structureTops) {
      if (!contains({ ...placement, x: top.x, z: top.z, halfX: top.halfX, halfZ: top.halfZ, yaw: top.yaw }, x, z)) continue;
      if (top.top > placement.bottom + GROUND_TOLERANCE_M) continue;
      if (top.top > support) {
        support = top.top;
        what = `structure:${top.id}`;
      }
    }
    for (const other of placements) {
      if (other.id === placement.id) continue;
      // Overlap, not containment: a bag in the second course is offset by half
      // a bag, so its pivot sits just past the bag under it while the two still
      // carry each other.
      if (!overlaps(placement, other)) continue;
      if (other.top > placement.bottom + GROUND_TOLERANCE_M) continue;
      if (other.top > support) {
        support = other.top;
        what = `prop:${other.id}`;
      }
    }
    return { placement, support, what, gap: placement.bottom - support };
  });

  return { rows, missing };
};

describe("every prop rests on something", () => {
  const level = typedGizaLevel();
  const { rows, missing } = audit(level, restingY);
  /**
   * What the runtime did before this change: a loaded prop went to its manifest
   * y and no surface was consulted. The same audit under that rule is what the
   * user was looking at when he reported the ladder.
   */
  const legacy = audit(level, (authoredY: number) => authoredY);

  it("resolves a runtime model for every placed prop", () => {
    expect(missing).toEqual([]);
  });

  it("prints the audit", () => {
    const table = rows
      .slice()
      .sort((a, b) => b.gap - a.gap)
      .map(
        (row) =>
          `${row.placement.id.padEnd(22)} ${row.placement.asset.padEnd(34)} x=${row.placement.x
            .toFixed(2)
            .padStart(7)} z=${row.placement.z.toFixed(2).padStart(7)} bottom=${row.placement.bottom
            .toFixed(3)
            .padStart(7)} support=${row.support.toFixed(3).padStart(7)} gap=${row.gap
            .toFixed(3)
            .padStart(7)} under=${row.what}`,
      );
    console.log(`\n${table.join("\n")}\n`);
    expect(table.length).toBe(rows.length);
  });

  it("still sees the placement the runtime used to make", () => {
    // Under the old rule a loaded prop went to its manifest y and no surface was
    // consulted: that is the ladder the user photographed hanging over the pit.
    // The check has teeth only if it still sees those props, so this asserts the
    // old rule produces them rather than asserting they are gone.
    const floating = legacy.rows.filter((row) => row.gap > GROUND_TOLERANCE_M);
    expect(floating.length).toBeGreaterThan(0);
    expect(Math.max(...floating.map((row) => row.gap))).toBeGreaterThan(2);
  });

  it("floats nothing above the ground's own tolerance", () => {
    const floating = rows
      .filter((row) => row.gap > GROUND_TOLERANCE_M)
      .map((row) => `${row.placement.id} floats ${row.gap.toFixed(2)} m above ${row.what}`);
    expect(floating).toEqual([]);
  });
});
