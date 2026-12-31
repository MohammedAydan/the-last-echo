/**
 * Every prop's base is on the ground it is drawn on.
 *
 * The plateau's height is not a constant. It carries a relief field, a ripple
 * band around the camp and a dune lip inside the world edge, and the terrain lane
 * has changed the relief's landforms once already - the field's own amplitude at
 * 170 m went from 0.84 m to 1.92 m in that change, and props authored against the
 * old field are the ones that end up in the air. This test asks the question that
 * change makes necessary, with the same functions the frame uses:
 *
 *   ground = groundSurface(supportContext(structures, bounds), ripples)
 *   base   = restingY(authoredY, restUnder(x, z, footprint, yaw))
 *
 * and requires the two to agree within five centimetres for every prop that is
 * not standing on another prop.
 *
 * Two deliberate exclusions, both written down rather than assumed:
 *
 *   - The dune lip (`edgeRidge`, up to 3.6 m inside the world edge) is not in
 *     this ground. Nothing in the level stands in that band - the nearest prop is
 *     at |x| 29 - so it changes no answer today, and if something ever does stand
 *     there this test fails, which is the right time to teach it about the lip.
 *   - A stacked prop is not on the ground. A sandbag course's second tier is at
 *     y = 0.28 by design, and asking it to be within 5 cm of the sand would fail
 *     58 bags that are exactly where they should be. Stacking is rule 3's
 *     business; this file only owns the props that are on the ground itself.
 */
import { describe, expect, it } from "vitest";
import { createRipples, DEFAULT_RIPPLES } from "@echo/terrain";
import { groundSurface, restingY, supportContext } from "@echo/support";
import { clone, readJson, typedGizaLevel } from "../helpers/repo.js";

interface Entity {
  id: string;
  asset: string;
  position: [number, number, number];
  yaw?: number;
  scale?: number;
}

type Manifest = {
  entities: Entity[];
  structures: Parameters<typeof supportContext>[0];
  worldBounds: { x: number; z: number };
};

const catalogue = readJson<{ items: { assetId: string; sizeMeters?: number[] }[] }>("assets/manifests/asset-catalog.json").items;
const sizeOf = (asset: string): [number, number, number] => {
  const size = catalogue.find((candidate) => candidate.assetId === asset)?.sizeMeters;
  return size !== undefined && size.length === 3 ? [size[0]!, size[1]!, size[2]!] : [1, 1, 1];
};

/** Where the frame puts the camp, and the only number this test takes from it. */
const CAMP_CENTRE: readonly [number, number] = [-2.5, 12];
/** How far a base may sit from the ground before it is a fault, in metres. */
const TOLERANCE = 0.05;
/** A footprint sample more than this below the centre is a cut edge, not ground. */
const FOOTPRINT_STEP = 0.35;

const level = (): Manifest => clone(typedGizaLevel()) as unknown as Manifest;

const groundOf = (manifest: Manifest): ((x: number, z: number) => number) => {
  const support = supportContext(manifest.structures, manifest.worldBounds);
  const ripple = createRipples(() => 0, { ...DEFAULT_RIPPLES, centre: CAMP_CENTRE });
  return groundSurface(support, ripple);
};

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

/** The lowest ground under the footprint, with the cut-edge guard the frame uses. */
const restUnder = (ground: (x: number, z: number) => number, entity: Entity): number => {
  const [sx, , sz] = sizeOf(entity.asset);
  const scale = entity.scale ?? 1;
  const [x, , z] = entity.position;
  const centre = ground(x, z);
  let low = centre;
  for (const [px, pz] of footprint(entity)) {
    const sample = ground(px, pz);
    if (sample < low && centre - sample <= FOOTPRINT_STEP) low = sample;
  }
  void sx;
  void sz;
  void scale;
  return low;
};

const baseOf = (ground: (x: number, z: number) => number, entity: Entity): number =>
  restingY(entity.position[1], restUnder(ground, entity));

/**
 * True when something holds this prop up: another prop, or a structure.
 *
 * The supporter's top has to be measured in world space - its own base on the
 * ground plus its own height - and not from its authored y, because the authored
 * y is an offset above the surface. Reading it as a world height is how a
 * sandbag course's third tier "misses" the second by 2 cm and turns into a
 * floater.
 *
 * Structures count because two props stand on the survey table, and a table is a
 * structure rather than a prop. The tent's floor is a structure too, and a bed
 * inside a tent is on the ground the tent stands on, which the same rule covers.
 */
const isStacked = (manifest: Manifest, entity: Entity): boolean => {
  const ground = groundOf(manifest);
  const base = baseOf(ground, entity);
  const [cx, , cz] = entity.position;
  const inside = (xs: number[], zs: number[]): boolean =>
    cx >= Math.min(...xs) && cx <= Math.max(...xs) && cz >= Math.min(...zs) && cz <= Math.max(...zs);
  const propSupport = manifest.entities.some((other) => {
    if (other.id === entity.id) return false;
    const [, height] = sizeOf(other.asset);
    const top = baseOf(ground, other) + height * (other.scale ?? 1);
    if (Math.abs(top - base) > TOLERANCE) return false;
    return inside(footprint(other).map(([x]) => x), footprint(other).map(([, z]) => z));
  });
  if (propSupport) return true;
  return manifest.structures.some((spec) => {
    const size = (spec as { size?: [number, number, number] }).size;
    if (size === undefined) return false;
    const [x, , z] = (spec as unknown as { position: [number, number, number] }).position;
    const top = ground(x, z) + (spec as unknown as { position: [number, number, number] }).position[1] + size[1];
    if (Math.abs(top - base) > TOLERANCE) return false;
    const hw = size[0] / 2;
    const hd = size[2] / 2;
    const yaw = (((spec as { yaw?: number }).yaw ?? 0) * Math.PI) / 180;
    const corners: [number, number][] = ([[-1, -1], [-1, 1], [1, -1], [1, 1]] as const).map(([ix, iz]) => {
      const px = ix * hw;
      const pz = iz * hd;
      return [x + px * Math.cos(yaw) - pz * Math.sin(yaw), z + px * Math.sin(yaw) + pz * Math.cos(yaw)];
    });
    return inside(corners.map(([px]) => px), corners.map(([, pz]) => pz));
  });
};

interface Fault {
  readonly id: string;
  readonly gap: number;
}

const faults = (manifest: Manifest): Fault[] => {
  const ground = groundOf(manifest);
  const out: Fault[] = [];
  for (const entity of manifest.entities) {
    if (!entity.asset.startsWith("prop.") && !entity.asset.startsWith("env.")) continue;
    if (isStacked(manifest, entity)) continue;
    const gap = baseOf(ground, entity) - ground(entity.position[0], entity.position[2]);
    if (Math.abs(gap) > TOLERANCE) out.push({ id: entity.id, gap });
  }
  return out;
};

describe("every prop's base is on the ground", () => {
  it("puts every free-standing prop within five centimetres of the surface", () => {
    const found = faults(level());
    // The message names the pieces and how far off they are, so a failure here is
    // a list to fix rather than a number to hunt.
    expect(found.map((fault) => `${fault.id}: ${(fault.gap * 100).toFixed(1)} cm`)).toEqual([]);
  });
});

describe("the check is proved able to block", () => {
  const freeStanding = (manifest: Manifest): Entity => {
    const entity = manifest.entities.find((candidate) => {
      if (!candidate.asset.startsWith("prop.")) return false;
      return !isStacked(manifest, candidate) && Math.abs(baseOf(groundOf(manifest), candidate) - groundOf(manifest)(candidate.position[0], candidate.position[2])) < 0.01;
    });
    expect(entity).toBeDefined();
    return entity as Entity;
  };

  it("fails a prop raised ten centimetres off the ground", () => {
    const manifest = level();
    const entity = freeStanding(manifest);
    entity.position = [entity.position[0], entity.position[1] + 0.1, entity.position[2]];
    const found = faults(manifest);
    expect(found.some((fault) => fault.id === entity.id)).toBe(true);
    expect(found.find((fault) => fault.id === entity.id)?.gap).toBeCloseTo(0.1, 2);
  });

  it("fails a prop sunk ten centimetres into the ground, which is the one nobody sees", () => {
    const manifest = level();
    const entity = freeStanding(manifest);
    entity.position = [entity.position[0], entity.position[1] - 0.1, entity.position[2]];
    const found = faults(manifest);
    expect(found.some((fault) => fault.id === entity.id)).toBe(true);
    expect(found.find((fault) => fault.id === entity.id)?.gap).toBeCloseTo(-0.1, 2);
  });

  it("does not fail a prop raised four centimetres, so the tolerance is not a rule against touching", () => {
    const manifest = level();
    const entity = freeStanding(manifest);
    entity.position = [entity.position[0], entity.position[1] + 0.04, entity.position[2]];
    expect(faults(manifest).some((fault) => fault.id === entity.id)).toBe(false);
  });
});
