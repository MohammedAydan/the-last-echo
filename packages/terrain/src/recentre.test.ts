import { describe, expect, it } from "vitest";
import { buildClipmapLevel, DEFAULT_CLIPMAP, levelLayout, placeLevels, type LevelGeometry, type LevelPlacement } from "./clipmap.js";
import { createRelief } from "./relief.js";
import { createRipples, DEFAULT_RIPPLES } from "./ripples.js";

const bounds = { x0: -400, x1: 400, z0: -60, z1: 60 };
const height = createRipples(createRelief({ bounds: { x: 800, z: 120 } }), { ...DEFAULT_RIPPLES, centre: [0, 0] });

/** The height the drawn surface actually shows at a point, interpolated. */
const surfaceAt = (
  levels: ReadonlyMap<number, LevelGeometry>,
  x: number,
  z: number,
): number | null => {
  for (let index = 0; index < levelLayout(DEFAULT_CLIPMAP).length; index += 1) {
    const level = levels.get(index);
    if (level === undefined) continue;
    const p = level.positions;
    const idx = level.indices;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let v = 0; v < p.length; v += 3) {
      const vx = p[v] as number;
      const vz = p[v + 2] as number;
      if (vx < minX) minX = vx;
      if (vx > maxX) maxX = vx;
      if (vz < minZ) minZ = vz;
      if (vz > maxZ) maxZ = vz;
    }
    if (x < minX || x > maxX || z < minZ || z > maxZ) continue;
    for (let i = 0; i < idx.length; i += 3) {
      const a = (idx[i] as number) * 3;
      const b = (idx[i + 1] as number) * 3;
      const c = (idx[i + 2] as number) * 3;
      const ax = p[a] as number, az = p[a + 2] as number;
      const bx = p[b] as number, bz = p[b + 2] as number;
      const cx = p[c] as number, cz = p[c + 2] as number;
      const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(det) < 1e-12) continue;
      const l1 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / det;
      const l2 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / det;
      const l3 = 1 - l1 - l2;
      if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
      return l1 * (p[a + 1] as number) + l2 * (p[b + 1] as number) + l3 * (p[c + 1] as number);
    }
  }
  return null;
};

/**
 * Walks the viewer across the plateau the way the runtime does, and measures
 * what the drawn surface says against what the height field says underneath it.
 */
const walk = (metres: number, useRecentre: boolean) => {
  const speed = 5;
  const dt = 1 / 60;
  const steps = Math.ceil(metres / (speed * dt));
  const levels = new Map<number, LevelGeometry>();
  let placements: readonly LevelPlacement[] = [];
  const pending = new Set<number>();
  let rebuilds = 0;
  let worstRebuildsPerStep = 0;
  let worstError = 0;
  let uncovered = 0;
  let coveringCell = 0;

  for (let step = 0; step <= steps; step += 1) {
    const x = Math.min(metres, step * speed * dt);
    const centre = [x, 0] as const;
    let rebuiltThisStep = 0;
    if (!useRecentre) {
      if (levels.size === 0) {
        for (const [index] of levelLayout(DEFAULT_CLIPMAP).entries()) {
          const level = buildClipmapLevel({ centre: [0, 0], bounds, height }, index);
          if (level !== null) levels.set(index, level);
        }
      }
    } else {
      const placed = placeLevels(DEFAULT_CLIPMAP, centre, placements);
      placements = placed.placements;
      // The shipping policy: one rebuild per update, innermost dirty level
      // first, the rest carried over to the next update.
      for (const index of placed.dirty) pending.add(index);
      const next = [...pending].sort((a, b) => a - b)[0];
      if (next !== undefined) {
        pending.delete(next);
        const level = buildClipmapLevel({ centre, bounds, height }, next);
        if (level !== null) levels.set(next, level);
        rebuilds += 1;
        rebuiltThisStep += 1;
      }
      for (const placement of placed.placements) {
        if (!levels.has(placement.level)) {
          const level = buildClipmapLevel({ centre, bounds, height }, placement.level);
          if (level !== null) levels.set(placement.level, level);
        }
      }
      worstRebuildsPerStep = Math.max(worstRebuildsPerStep, rebuiltThisStep);
    }

    if (step > 0) worstRebuildsPerStep = Math.max(worstRebuildsPerStep, rebuiltThisStep);
    if (step % 60 !== 0) continue;
    // Which level is under the viewer: that is the resolution the player sees.
    const qx = x;
    const qz = 0;
    for (let index = 0; index < levelLayout(DEFAULT_CLIPMAP).length; index += 1) {
      const level = levels.get(index);
      if (level === undefined) continue;
      const p = level.positions;
      let inside = false;
      for (let i = 0; i < level.indices.length && !inside; i += 3) {
        const a = (level.indices[i] as number) * 3;
        const b = (level.indices[i + 1] as number) * 3;
        const c = (level.indices[i + 2] as number) * 3;
        const ax = p[a] as number, az = p[a + 2] as number;
        const bx = p[b] as number, bz = p[b + 2] as number;
        const cx = p[c] as number, cz = p[c + 2] as number;
        const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
        if (Math.abs(det) < 1e-12) continue;
        const l1 = ((bz - cz) * (qx - cx) + (cx - bx) * (qz - cz)) / det;
        const l2 = ((cz - az) * (qx - cx) + (ax - cx) * (qz - cz)) / det;
        if (l1 >= -1e-6 && l2 >= -1e-6 && 1 - l1 - l2 >= -1e-6) inside = true;
      }
      if (inside) { coveringCell = Math.max(coveringCell, level.cell); break; }
    }
    for (const dz of [-4, 0, 4]) {
      const px = x + 4;
      const pz = dz;
      const drawn = surfaceAt(levels, px, pz);
      if (drawn === null) {
        uncovered += 1;
        continue;
      }
      worstError = Math.max(worstError, Math.abs(drawn - height(px, pz)));
    }
  }
  return { rebuilds, worstRebuildsPerStep, worstError, uncovered, coveringCell, steps };
};

const rebuiltFor = new Map<number, string>();

describe("re-centring the clipmap", () => {
  it("keeps the finest level under the viewer while they walk 60 m", () => {
    rebuiltFor.clear();
    const result = walk(60, true);
    console.log("with recentre:", JSON.stringify(result));
    expect(result.uncovered).toBe(0);
    expect(result.coveringCell).toBeLessThanOrEqual(DEFAULT_CLIPMAP.cell);
    expect(result.worstError).toBeLessThan(0.12);
  }, 60_000);

  it("never rebuilds the whole surface in one update", () => {
    rebuiltFor.clear();
    const result = walk(60, true);
    expect(result.worstRebuildsPerStep).toBeLessThanOrEqual(1);
  }, 60_000);

  it("drifts off the field when re-centring is disabled, so the test can see the defect", () => {
    rebuiltFor.clear();
    const result = walk(60, false);
    console.log("without recentre:", JSON.stringify(result));
    expect(result.coveringCell).toBeGreaterThan(1);
  }, 60_000);

  it("covers the plateau on the first update after the viewer moves 71 m", () => {
    // A spawn, a fast travel and a capture camera all put the viewer somewhere
    // the ground was not built for. One level per update is a walking budget:
    // applied to a jump it leaves a band of nothing between the rebuilt near
    // ground and the far ground still sitting where the viewer used to be.
    const from = [-2.5, 12] as const;
    const to = [-60, 54] as const;
    const placed = placeLevels(DEFAULT_CLIPMAP, to, placeLevels(DEFAULT_CLIPMAP, from, []).placements);
    const levels = new Map<number, LevelGeometry>();
    for (const placement of placed.placements) {
      const level = buildClipmapLevel({ centre: to, bounds, height }, placement.level);
      if (level !== null) levels.set(placement.level, level);
    }

    let uncovered = 0;
    let total = 0;
    for (let x = bounds.x0; x <= bounds.x1; x += 20) {
      for (let z = bounds.z0; z <= bounds.z1; z += 10) {
        total += 1;
        if (surfaceAt(levels, x, z) !== null) continue;
        uncovered += 1;
      }
    }
    console.log(`after one update following a 71 m move: ${uncovered} of ${total} sample points uncovered`);
    expect(uncovered).toBe(0);
  }, 60_000);
});

  it("never draws a level outside the plateau, however far the viewer walks", () => {
    // The geometry is built at the snap, so the snap is where it is drawn. A
    // translation applied on top of that put the outer levels past the plateau
    // edge — 7.2 m of clipmap over the far field at the far level — which is a
    // seam that moves as the player walks.
    let worstOutside = 0;
    for (let metres = 0; metres <= 60; metres += 0.5) {
      for (const [index] of levelLayout(DEFAULT_CLIPMAP).entries()) {
        const level = buildClipmapLevel({ centre: [metres, metres / 3], bounds, height }, index);
        if (level === null) continue;
        for (let v = 0; v < level.positions.length; v += 3) {
          const x = level.positions[v] as number;
          const z = level.positions[v + 2] as number;
          worstOutside = Math.max(
            worstOutside,
            Math.max(0, bounds.x0 - x, x - bounds.x1, bounds.z0 - z, z - bounds.z1),
          );
        }
      }
    }
    expect(worstOutside).toBeLessThan(1e-6);
  }, 60_000);
