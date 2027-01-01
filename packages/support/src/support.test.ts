import { describe, expect, it } from "vitest";
import { generatedAssetIds } from "@echo/masonry";
import type { LevelManifest } from "@echo/shared-contracts";
import { buildClipmapLevel, createRipples, DEFAULT_CLIPMAP, DEFAULT_RIPPLES } from "@echo/terrain";
import { groundSurface, ledgeBandFor, ledgeBands, restingY, supportAt, supportContext } from "./index.js";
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
    // A generated asset is built in code, so it has no GLB and no bounds row.
    // It is not a prop that failed to resolve; it is a piece the kit draws.
    if (generatedAssetIds().includes(entity.asset)) continue;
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

/**
 * The ledge, taken from the two rectangles that make it.
 *
 * The pit's opening is 18 by 12 at (12, 7) and its floor sits a metre in from
 * each face, so the ring between them is 1.64 m wide and its inner edge on the
 * north side is at z 2.64. Neither number is written here as a constant: they
 * fall out of `cutFor` and `floorFor`, which is the point.
 */
describe("the ledge band of a cut", () => {
  const pit = { id: "pit_main", kind: "excavation", position: [12, 0, 7], size: [18, 2.8, 12] } as never;
  const trench = { id: "trench_west", kind: "trench", position: [-2.5, 0, 8.5], size: [11, 2.4, 3.4] } as never;
  const context = supportContext([pit, trench], { minX: -400, maxX: 400, minZ: -60, maxZ: 60 } as never);
  const band = ledgeBandFor(pit, context.relief);

  it("covers the ring between the opening and the floor, and nothing else", () => {
    expect(band).not.toBeNull();
    expect(band!.covers(12, 2.0)).toBe(true); // in the ring on the north side
    expect(band!.covers(3.5, 7)).toBe(true); // in the ring on the west side
    expect(band!.covers(12, 4)).toBe(false); // out on the floor
    expect(band!.covers(12, 0.5)).toBe(false); // outside the opening
    expect(band!.covers(25, 7)).toBe(false); // outside the opening on the east
  });

  it("measures the ring from the floor the excavation actually lays", () => {
    // Walk in from the north rim and find where the band ends.
    let edge = 1;
    while (band!.covers(12, edge) && edge < 13) edge += 0.001;
    expect(edge).toBeCloseTo(2.64, 2);
    expect(edge - 1).toBeCloseTo(1.64, 2);
  });

  it("reports the rim height the props already stand on", () => {
    for (const [x, z] of [[12, 2], [3.5, 7], [20.5, 7]]) {
      expect(band!.height(x!, z!)).toBeCloseTo(supportAt(x!, z!, context), 6);
    }
  });

  it("does not invent a band for a trench, whose ring is the wall's own thickness", () => {
    expect(ledgeBandFor(trench, context.relief)).toBeNull();
    expect(ledgeBands([pit, trench], context.relief).map((b) => b.id)).toEqual(["pit_main"]);
    expect(context.ledges.map((b) => b.id)).toEqual(["pit_main"]);
  });
});

/**
 * The props and the mesh have to be on the same surface.
 *
 * The clipmap drew `supportAt + ripples` and props were placed on `supportAt`,
 * so inside the ripple field every prop stood up to 2.5 cm under the ground it
 * was standing on. Nothing failed, because nothing compared the two. This does:
 * it samples the vertices the mesh actually built and asks the surface the
 * props use for the same points.
 */
describe("the surface the level draws", () => {
  const CAMP: readonly [number, number] = [-2.5, 12];
  const bounds = {
    x0: -fixture.worldBounds.x / 2,
    x1: fixture.worldBounds.x / 2,
    z0: -fixture.worldBounds.z / 2,
    z1: fixture.worldBounds.z / 2,
  };
  const structures = fixture.structures as never;
  const context = supportContext(structures, fixture.worldBounds);
  const ripple = createRipples(() => 0, { ...DEFAULT_RIPPLES, centre: CAMP });
  const drawn = groundSurface(context, ripple);
  const inCut = (x: number, z: number): boolean =>
    context.cuts.some((cut) => x > cut.x0 && x < cut.x1 && z > cut.z0 && z < cut.z1);

  it("agrees with the mesh within a millimetre, and the old path did not", () => {
    // The mesh carries a skirt: a wall `skirtDepth` tall hanging from every
    // level's rim, below the ground, to close the sliver between two levels
    // that meet on different grids. Its top edge is the surface and its foot is
    // 0.4 m under it, so asking every vertex to equal the surface asks the
    // skirt's foot to be somewhere it must not be. The question is whether the
    // top of the mesh is the surface, so that is what is measured: the highest
    // vertex at each plan position, which no wall below the ground can lift.
    const tops = new Map<string, { x: number; z: number; top: number; low: number }>();
    let worstNow = 0;
    let worstBefore = 0;
    let samples = 0;
    // The finest level over the camp: 0.15 m cells across the ripple field,
    // which is where the two answers used to differ.
    const level = buildClipmapLevel({ centre: CAMP, bounds, height: drawn }, 0);
    expect(level).not.toBeNull();
    const p = level!.positions;
    for (let v = 0; v < p.length; v += 3) {
      const x = p[v] as number;
      const z = p[v + 2] as number;
      const y = p[v + 1] as number;
      if (inCut(x, z)) continue;
      if (x < bounds.x0 || x > bounds.x1 || z < bounds.z0 || z > bounds.z1) continue;
      const key = `${x.toFixed(4)},${z.toFixed(4)}`;
      const found = tops.get(key);
      if (found === undefined) tops.set(key, { x, z, top: y, low: y });
      else {
        found.top = Math.max(found.top, y);
        found.low = Math.min(found.low, y);
      }
    }
    for (const { x, z, top, low } of tops.values()) {
      samples += 1;
      worstNow = Math.max(worstNow, Math.abs(drawn(x, z) - top));
      worstBefore = Math.max(worstBefore, Math.abs(supportAt(x, z, context) - top));
      // Nothing stands above the surface, and what hangs below hangs by exactly
      // the skirt's depth and no more.
      expect(top).toBeLessThanOrEqual(drawn(x, z) + 1e-4);
      expect(drawn(x, z) - low).toBeLessThanOrEqual((DEFAULT_CLIPMAP.skirtDepth ?? 0) + 1e-3);
    }
    console.log(`drawn surface vs mesh top: ${samples} plan positions, worst ${worstNow.toFixed(6)} m; the old prop path was off by ${worstBefore.toFixed(4)} m`);
    expect(samples).toBeGreaterThan(100);
    expect(worstNow).toBeLessThan(0.001);
    // The defect this replaced: the old prop path missed the ripple entirely.
    // The number follows the field's amplitude rather than a constant that goes
    // stale: it was 2.5 cm when the geometry carried three fine trains and it is
    // 1.8 cm now that the geometry carries one 5.9 m undulation, so the bound is
    // stated against the amplitude the field is built with.
    expect(worstBefore).toBeGreaterThan(DEFAULT_RIPPLES.amplitude * 0.9);
  });

  it("hangs the skirt below the surface the player walks on, not across it", () => {
    // The skirt is a seam filler, not a step. It sits on every level's rim - the
    // first one is 4.8 m from the viewer, well inside the ground the player can
    // walk on - so "move it outside the playable bound" is not available: the
    // seams it closes are between levels, and every one of them is inside the
    // plateau. What has to be true instead is that it hangs *under* the surface
    // and never replaces it, so the ground the player's feet are on is the same
    // ground the mesh shows.
    //
    // A skirt column is identified by its own geometry, not by where it is
    // expected: two vertices at one plan position whose heights differ by exactly
    // the skirt's depth.
    const skirtDepth = DEFAULT_CLIPMAP.skirtDepth ?? 0;
    let columns = 0;
    let worstFoot = 0;
    let worstTop = 0;
    let worstFeet = 0;
    const rims: number[] = [];
    for (const level of [0, 1, 2]) {
      const geometry = buildClipmapLevel({ centre: CAMP, bounds, height: drawn }, level);
      expect(geometry).not.toBeNull();
      const p = geometry!.positions;
      const byColumn = new Map<string, number[]>();
      for (let v = 0; v < p.length; v += 3) {
        const x = p[v] as number;
        const z = p[v + 2] as number;
        const y = p[v + 1] as number;
        const key = `${x.toFixed(4)},${z.toFixed(4)}`;
        byColumn.set(key, [...(byColumn.get(key) ?? []), y]);
      }
      let onThisRim = 0;
      for (const [key, ys] of byColumn) {
        const top = Math.max(...ys);
        const low = Math.min(...ys);
        if (Math.abs(top - low - skirtDepth) > 1e-3) continue;
        // A cut is a hole with a vertical face, and a skirt built on a rim point
        // that sits on that face hangs from the floor rather than from the
        // surface. That is a wall inside the pit, which the way-down tests own;
        // this test is about the seams between levels on the open ground.
        const [cx0, cz0] = key.split(",").map(Number) as [number, number];
        const nearCut = context.cuts.some(
          (cut) =>
            cx0 > cut.x0 - 1.5 && cx0 < cut.x1 + 1.5 && cz0 > cut.z0 - 1.5 && cz0 < cut.z1 + 1.5,
        );
        if (nearCut) continue;
        onThisRim += 1;
        const [x, z] = key.split(",").map(Number) as [number, number];
        worstFoot = Math.max(worstFoot, Math.abs(top - low - skirtDepth));
        worstTop = Math.max(worstTop, Math.abs(top - drawn(x, z)));
        worstFeet = Math.max(worstFeet, Math.abs(supportAt(x, z, context) - top));
      }
      columns += onThisRim;
      rims.push(onThisRim);
      console.log(`level ${level}: ${onThisRim} skirt columns on its rim`);
    }
    console.log(`skirt columns ${columns} (${rims.join(", ")} by level); foot off by ${worstFoot.toFixed(6)} m from skirtDepth ${skirtDepth}; top off by ${worstTop.toFixed(6)} m from the surface; the prop surface against the mesh top ${worstFeet.toFixed(6)} m`);
    expect(columns).toBeGreaterThan(100);
    expect(worstFoot).toBeLessThan(1e-3);
    expect(worstTop).toBeLessThan(1e-3);
    expect(worstFeet).toBeLessThan(0.03);
  });

  it("puts no ripple on a dug floor, which is not the plateau", () => {
    const pit = context.cuts[0]!;
    const x = (pit.x0 + pit.x1) / 2;
    const z = (pit.z0 + pit.z1) / 2;
    expect(drawn(x, z)).toBeCloseTo(supportAt(x, z, context), 9);
  });
});
