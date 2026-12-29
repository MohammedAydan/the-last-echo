import { describe, expect, it } from "vitest";
import type { LevelManifest } from "@echo/shared-contracts";
import { restingY, supportAt, supportContext } from "./index.js";
import { fixture } from "./fixture.js";

/** How far a prop may sit above the surface it claims to rest on, in metres. */
const GROUND_TOLERANCE_M = 0.12;

/**
 * Nothing floats.
 *
 * Moved from tests/unit/prop-support.test.ts, which read the level manifest, the
 * asset registry and every GLB straight out of the repository. It now reads the
 * generated fixture instead, so the package's tests run on their own — and the
 * `lib fixtures` CI job regenerates that fixture from the same three inputs and
 * fails on any difference, so it cannot drift from the level the game loads.
 */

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
  const structures = level.structures ?? [];
  const context = supportContext(structures, level.worldBounds);

  const placements: Placement[] = [];
  const missing: string[] = [];
  for (const entity of level.entities ?? []) {
    const bounds = fixture.bounds[entity.asset];
    if (bounds === undefined) {
      missing.push(`${entity.id}:${entity.asset}`);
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
  const level = fixture as unknown as LevelManifest;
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
