/**
 * The village: Nazlet el-Samman's mudbrick houses, on the plain at 041.
 *
 * From the rim the player looks down the escarpment at a plain, and an empty
 * plain is a desert with a hole in it. The village is what makes the fall read
 * as a place people live below: flat-roofed mudbrick houses, four to nine
 * metres on a side, three to six high, packed along a street grid that follows
 * the slope.
 *
 * It is a hundred and eighty metres deep and starts two hundred and fifty metres
 * out, centred at 554 m on 041 - the real first houses of the village that sits
 * north-east of the Sphinx. At that distance a house is about twenty pixels
 * wide, so the detail that matters is the roof line and the spacing, not the
 * window: these are boxes with a flat top, and the massing is the whole design.
 *
 * One group, welded into chunks by `mergeStaticGroup`, so the whole village is a
 * handful of draws rather than one per house.
 */
import { Entity, type Application } from "playcanvas";
import type { MaterialLibrary } from "./materials.js";
import { mergeStaticGroup } from "./static-merge.js";

export interface VillageSpec {
  /** Degrees clockwise from north, at the centre of the band. */
  readonly bearing: number;
  /** Metres from the spawn where the band starts and ends. */
  readonly from: number;
  readonly to: number;
  /** Half-width of the band in degrees. */
  readonly spread: number;
  /** Houses to place. Rejection sampling may place fewer. */
  readonly count: number;
  readonly seed: number;
}

export const VILLAGE: VillageSpec = {
  bearing: 41,
  from: 250,
  to: 620,
  spread: 7,
  count: 46,
  seed: 0x5a17,
};

export interface House {
  readonly x: number;
  readonly z: number;
  readonly width: number;
  readonly depth: number;
  readonly height: number;
  /** Degrees about +Y, snapped to the village's own grid. */
  readonly yaw: number;
}

/** Deterministic, so the village is the same village on every build and in every frame. */
const random = (seed: number): (() => number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/**
 * Where the houses go, in world metres.
 *
 * Houses are kept apart by their own half-widths rather than by a fixed
 * spacing: a nine metre house beside a four metre one needs thirteen metres
 * between centres, and a grid that ignored that would leave them inside each
 * other.
 */
export const villageHouses = (spec: VillageSpec = VILLAGE): readonly House[] => {
  const next = random(spec.seed);
  const houses: House[] = [];
  const attempts = spec.count * 12;
  for (let attempt = 0; attempt < attempts && houses.length < spec.count; attempt += 1) {
    const distance = spec.from + next() * (spec.to - spec.from);
    const bearing = spec.bearing + (next() - 0.5) * 2 * spec.spread;
    const radians = (bearing * Math.PI) / 180;
    const x = Math.sin(radians) * distance;
    const z = Math.cos(radians) * distance;
    const width = 4 + next() * 5;
    const depth = 4 + next() * 5;
    const height = 3 + next() * 3;
    // The street grid runs with the band, so a house's faces look along it.
    const yaw = spec.bearing + (next() < 0.5 ? 0 : 90) + (next() - 0.5) * 8;
    const clearance = Math.max(width, depth) / 2 + 1.5;
    const clear = houses.every((other) => Math.hypot(other.x - x, other.z - z) > clearance + Math.max(other.width, other.depth) / 2);
    if (!clear) continue;
    houses.push({ x, z, width, depth, height, yaw });
  }
  return houses;
};

/**
 * The village as one merged group, standing on whatever the ground is under
 * each house. The plain now falls, so `ground` is asked per house rather than
 * once for the band.
 */
export const buildVillage = (
  app: Application,
  parent: Entity,
  lib: MaterialLibrary,
  ground: (x: number, z: number) => number,
  spec: VillageSpec = VILLAGE,
): Entity => {
  const group = new Entity("nazlet-el-samman");
  parent.addChild(group);
  for (const [index, house] of villageHouses(spec).entries()) {
    const node = new Entity(`house-${index}`);
    node.addComponent("render", { type: "box", material: lib.mudbrick });
    node.setLocalPosition(house.x, ground(house.x, house.z) + house.height / 2, house.z);
    node.setLocalEulerAngles(0, house.yaw, 0);
    node.setLocalScale(house.width, house.height, house.depth);
    const render = (node as Entity & { render?: { castShadows: boolean; receiveShadows: boolean } }).render;
    if (render !== undefined) {
      render.castShadows = false;
      render.receiveShadows = true;
    }
    group.addChild(node);
  }
  // Sixteen metres: a chunk holds a few houses, so the village is drawn in
  // pieces small enough to cull but few enough to be a handful of draws.
  mergeStaticGroup(app, group, { chunkSize: 16 });
  return group;
};
