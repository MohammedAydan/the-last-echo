/**
 * Placement: every prop stands on the surface that is under it.
 *
 * The manifest's y is an offset above the surface, not a world height, and the
 * runtime turns it into a world position with
 * `restingY(authoredY, supportAt(x, z))`. So a prop cannot be checked by
 * reading its y; it has to be checked by asking what height it will actually
 * rest at. That distinction is the whole reason this file exists, and it is why
 * an earlier count of "16 floating props" was wrong: those 16 author y = 0 and
 * rest on the pit and trench floors, which is correct. Measured properly, the
 * level had one floating prop.
 *
 * Three rules, and their counts on the level as it stands today (2026-12-29):
 *
 *   rule 1, a prop resting at plateau height whose centroid is inside a cut
 *           opening                                            -> 0 failures
 *   rule 2, an overhang past a cut edge greater than half the prop's smallest
 *           horizontal dimension                               -> 0 warnings
 *   rule 3, a stacked prop whose centroid is outside the footprint of the prop
 *           holding it up                                      -> 0 failures
 *
 * The counts matter as much as the rules, because the tempting simplifications
 * break the level:
 *
 *   - 35 sandbags line the pit lip with 3 to 12 cm of overhang. Their centroids
 *     are on the rim, which is what a sandbag course at a lip looks like, so
 *     rule 1 passes them and rule 2 does not reach them: 12 cm is under half of
 *     a 30 cm sandbag. A rule that failed any prop crossing a cut edge would
 *     fail all 35 on the day it landed, and would be switched off within a week.
 *   - 49 entities cross an edge by one corner and 5 cm or less. Same story.
 *   - rule 1 has to be about the resting height, not the authored y, or the 16
 *     correctly placed pit props become 16 false failures.
 *
 * Each rule is also proved able to block: the last tests place the exact faults
 * the level had today (trowel_01 on the trench wall band, crate_02 half over
 * the trench edge, crate_03 off the end of crate_02) into a copy of the
 * manifest and require the rule to fire.
 */
import { describe, expect, it } from "vitest";
import { cutFor, floorFor, restingY, supportAt, supportContext } from "@echo/support";
import type { StructureSpec } from "@echo/shared-contracts";
import { clone, readJson, typedGizaLevel } from "../helpers/repo.js";

interface Entity {
  id: string;
  asset: string;
  position: [number, number, number];
  yaw?: number;
  scale?: number;
  interactive?: boolean;
}

interface CatalogueItem {
  assetId: string;
  sizeMeters?: number[];
}

type Manifest = {
  entities: Entity[];
  structures: StructureSpec[];
  worldBounds: { x: number; z: number };
};

const level = (): Manifest => clone(typedGizaLevel()) as unknown as Manifest;

const catalogue = readJson<{ items: CatalogueItem[] }>("assets/manifests/asset-catalog.json").items;
const sizeOf = (asset: string): [number, number, number] => {
  const size = catalogue.find((candidate) => candidate.assetId === asset)?.sizeMeters;
  return size !== undefined && size.length === 3 ? [size[0]!, size[1]!, size[2]!] : [1, 1, 1];
};

/** Tolerance for "rests at the same height as", in metres. */
const TOLERANCE = 0.02;
/** A cut has to be at least this deep before a prop over it is a fault. */
const MIN_DROP = 0.5;
/**
 * How far a prop's top may stand below the base of the prop above it and still
 * be holding it up. Sandbags are authored 0.13 to 0.16 m tall, so a course laid
 * at y = 0.13 has the taller bags of the course below standing 3 cm proud; a
 * tighter band would drop half of every staggered course.
 */
const SUPPORT_BAND = 0.05;

interface Issue {
  rule: 1 | 2 | 3;
  entity: string;
  detail: string;
}

const contextFor = (manifest: Manifest) =>
  supportContext(manifest.structures, { x: manifest.worldBounds.x, z: manifest.worldBounds.z });

/** Corner points of a prop's footprint, in world space, yaw and scale included. */
const footprint = (entity: Entity): [number, number][] => {
  const [sx, , sz] = sizeOf(entity.asset);
  const scale = entity.scale ?? 1;
  const hx = (sx * scale) / 2;
  const hz = (sz * scale) / 2;
  const yaw = ((entity.yaw ?? 0) * Math.PI) / 180;
  const [cx, , cz] = entity.position;
  return ([[-1, -1], [-1, 1], [1, -1], [1, 1]] as const).map(([ix, iz]) => {
    const x = ix * hx;
    const z = iz * hz;
    return [cx + x * Math.cos(yaw) - z * Math.sin(yaw), cz + x * Math.sin(yaw) + z * Math.cos(yaw)] as [number, number];
  });
};

const cutsOf = (manifest: Manifest) =>
  manifest.structures
    .filter((spec) => spec.kind === "excavation" || spec.kind === "trench")
    .map((spec) => ({ spec, rect: cutFor(spec), floor: floorFor(spec) }));

/** Rule 1: a prop that rests at plateau height inside a cut opening. */
const rule1 = (manifest: Manifest): Issue[] => {
  const context = contextFor(manifest);
  const issues: Issue[] = [];
  for (const entity of manifest.entities) {
    const [cx, , cz] = entity.position;
    const resting = restingY(entity.position[1], supportAt(cx, cz, context));
    for (const { spec, rect, floor } of cutsOf(manifest)) {
      const inside = cx >= rect.x0 && cx <= rect.x1 && cz >= rect.z0 && cz <= rect.z1;
      if (!inside) continue;
      const plateau = context.relief(cx, cz);
      if (Math.abs(resting - plateau) > TOLERANCE) continue;
      const floorY = floor === null ? Number.NaN : floor.height(cx - floor.centreX, cz - floor.centreZ);
      const drop = Number.isFinite(floorY) ? plateau - floorY : Number.POSITIVE_INFINITY;
      if (drop < MIN_DROP) continue;
      issues.push({
        rule: 1,
        entity: entity.id,
        detail:
          `rests at ${resting.toFixed(3)} m, the plateau, inside ${spec.id}` +
          (Number.isFinite(floorY)
            ? ` whose floor is ${floorY.toFixed(3)} m`
            : " where the surface under it is the wall band"),
      });
    }
  }
  return issues;
};

/** Rule 2: overhang past a cut edge greater than half the smallest horizontal dimension. */
const rule2 = (manifest: Manifest): Issue[] => {
  const issues: Issue[] = [];
  for (const entity of manifest.entities) {
    const scale = entity.scale ?? 1;
    const [sx, , sz] = sizeOf(entity.asset);
    const smallest = Math.min(sx * scale, sz * scale);
    const points = footprint(entity);
    const [cx, , cz] = entity.position;
    for (const { spec, rect } of cutsOf(manifest)) {
      // A prop whose centre is inside the cut is over the hole entirely, and
      // rule 1 owns it. Rule 2 is about the prop that hangs past an edge.
      if (cx >= rect.x0 && cx <= rect.x1 && cz >= rect.z0 && cz <= rect.z1) continue;
      const over = points
        .filter(([x, z]) => x >= rect.x0 && x <= rect.x1 && z >= rect.z0 && z <= rect.z1)
        .map(([x, z]) =>
          Math.min(Math.abs(x - rect.x0), Math.abs(x - rect.x1), Math.abs(z - rect.z0), Math.abs(z - rect.z1)),
        );
      if (over.length === 0) continue;
      const deepest = Math.max(...over);
      if (deepest <= smallest / 2) continue;
      issues.push({
        rule: 2,
        entity: entity.id,
        detail:
          `${deepest.toFixed(3)} m over the edge of ${spec.id}, against half its smallest ` +
          `horizontal dimension ${(smallest / 2).toFixed(3)} m`,
      });
    }
  }
  return issues;
};

/**
 * Rule 3: a stacked prop's centroid has to be over the props holding it up.
 *
 * A prop is supported by every prop whose top is level with its base and whose
 * footprint it touches. The centroid must fall inside the supporters taken
 * together, because that is how a staggered sandbag course works: each bag
 * bridges the two under it and its centre sits over the gap between them, which
 * is sound. A single-supporter test would fail all 87 course bags; the union
 * test passes them and still fails a crate standing off the end of the crate
 * below it.
 */
const rule3 = (manifest: Manifest): Issue[] => {
  const issues: Issue[] = [];
  const corners = new Map(manifest.entities.map((entity) => [entity.id, footprint(entity)]));
  const xs = (id: string) => corners.get(id)!.map(([x]) => x);
  const zs = (id: string) => corners.get(id)!.map(([, z]) => z);
  for (const upper of manifest.entities) {
    const supporters = manifest.entities.filter((lower) => {
      if (lower.id === upper.id) return false;
      const lowerTop = lower.position[1] + sizeOf(lower.asset)[1] * (lower.scale ?? 1);
      const gap = upper.position[1] - lowerTop;
      if (gap > TOLERANCE) return false;
      // The band's lower half exists because a staggered course stands a few
      // centimetres proud and the bag above sinks into the gap. It only means
      // something for a supporter tall enough to have a gap: a 4 cm plank lying
      // flat is decking, not a pedestal, and a tool beside it is not stacked
      // off it. Every sandbag is 0.13 m or taller, so no course bag changes.
      const tallEnoughForTheBand = lowerTop - lower.position[1] >= SUPPORT_BAND;
      if (gap < -SUPPORT_BAND) return false;
      if (gap < 0 && !tallEnoughForTheBand) return false;
      const overlapX = Math.min(...xs(upper.id)) <= Math.max(...xs(lower.id)) && Math.max(...xs(upper.id)) >= Math.min(...xs(lower.id));
      const overlapZ = Math.min(...zs(upper.id)) <= Math.max(...zs(lower.id)) && Math.max(...zs(upper.id)) >= Math.min(...zs(lower.id));
      return overlapX && overlapZ;
    });
    if (supporters.length === 0) continue;
    const minX = Math.min(...supporters.flatMap((lower) => xs(lower.id)));
    const maxX = Math.max(...supporters.flatMap((lower) => xs(lower.id)));
    const minZ = Math.min(...supporters.flatMap((lower) => zs(lower.id)));
    const maxZ = Math.max(...supporters.flatMap((lower) => zs(lower.id)));
    const [cx, , cz] = upper.position;
    const inside =
      cx >= minX - TOLERANCE && cx <= maxX + TOLERANCE && cz >= minZ - TOLERANCE && cz <= maxZ + TOLERANCE;
    if (inside) continue;
    // A bag laid across two bags bridges the gap between them, so a centroid
    // over a gap is sound as long as the bag really is resting on them. The
    // failure is the prop that is not on them at all: a quarter of its own
    // footprint in contact is the line between bridging and hanging off an end.
    const ux0 = Math.min(...xs(upper.id));
    const ux1 = Math.max(...xs(upper.id));
    const uz0 = Math.min(...zs(upper.id));
    const uz1 = Math.max(...zs(upper.id));
    const overlapX = Math.max(0, Math.min(ux1, maxX) - Math.max(ux0, minX));
    const overlapZ = Math.max(0, Math.min(uz1, maxZ) - Math.max(uz0, minZ));
    const area = Math.max(1e-6, (ux1 - ux0) * (uz1 - uz0));
    const contact = (overlapX * overlapZ) / area;
    if (contact >= 0.25) continue;
    issues.push({
      rule: 3,
      entity: upper.id,
      detail:
        `stands on ${supporters.map((lower) => lower.id).join(", ")} but its centroid ` +
        `(${cx.toFixed(3)}, ${cz.toFixed(3)}) is outside the ${(maxX - minX).toFixed(3)} x ` +
        `${(maxZ - minZ).toFixed(3)} m they cover, and only ${(contact * 100).toFixed(0)}% of it touches them`,
    });
  }
  return issues;
};

describe("prop placement", () => {
  it("rests every prop on the surface under it", () => {
    expect(rule1(level())).toEqual([]);
  });

  it("leaves no prop overhanging a cut edge", () => {
    expect(rule2(level())).toEqual([]);
  });

  it("stands every stacked prop over the prop holding it up", () => {
    expect(rule3(level())).toEqual([]);
  });
});

describe("prop placement, proved able to block", () => {
  it("fails a prop resting at plateau height inside a cut, which is what trowel_01 did", () => {
    const manifest = level();
    manifest.entities.find((entity) => entity.id === "trowel_01")!.position = [0.9, 0, 9.9];
    const issues = rule1(manifest);
    expect(issues).toHaveLength(1);
    expect(issues[0]?.entity).toBe("trowel_01");
    expect(issues[0]?.detail).toMatch(/wall band|whose floor/);
  });

  it("warns about a prop half over a cut edge, which is what crate_02 did", () => {
    const manifest = level();
    manifest.entities.find((entity) => entity.id === "crate_02")!.position = [-2.637, 0, 6.64];
    const issues = rule2(manifest);
    expect(issues.map((issue) => issue.entity)).toContain("crate_02");
    expect(issues.find((issue) => issue.entity === "crate_02")?.detail).toMatch(/over the edge of trench_west/);
  });

  it("fails a stack whose centroid is off its supporter, which is what crate_03 did", () => {
    const manifest = level();
    manifest.entities.find((entity) => entity.id === "crate_03")!.position = [-3.537, 0.464, 6.39];
    const issues = rule3(manifest);
    expect(issues.map((issue) => issue.entity)).toContain("crate_03");
    expect(issues.find((issue) => issue.entity === "crate_03")?.detail).toMatch(/outside the .* they cover/);
  });

  it("does not fail the sandbags that line the pit lip", () => {
    // The lip is not a fault: their centroids are on the rim and their overhang
    // is under half a sandbag. This is the test that stops someone simplifying
    // rule 2 into "any prop crossing a cut edge".
    const manifest = level();
    const lip = manifest.entities.filter((entity) => entity.id.startsWith("sandbag_"));
    expect(lip.length).toBeGreaterThan(30);
    const flagged = new Set([...rule1(manifest), ...rule2(manifest)].map((issue) => issue.entity));
    expect(lip.filter((entity) => flagged.has(entity.id))).toEqual([]);
  });
});
