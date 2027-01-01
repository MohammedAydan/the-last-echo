/**
 * The Giza skyline: the three pyramids, on the far ground, at the bearings they
 * are actually seen from.
 *
 * The plateau is 800 x 120 m and the world past its edge was dunes and haze.
 * That reads as a desert, not as Giza: the one thing that makes the site Giza is
 * that three pyramids stand on the horizon, and the player sees them on the
 * first frame.
 *
 * **The compass.** This module is where the level gets one, because a pyramid's
 * place is a bearing and a distance, not a pair of world coordinates. +Z is
 * north and +X is east; a bearing is degrees clockwise from north. The frame
 * follows from the real site: the player stands 391 m south of the Sphinx, so
 * the Sphinx is due north (000) and straight out over the plateau edge, the
 * village is north-east (041), and the three pyramids are west through
 * north-west (273, 306, 338). The spawn faces 306, which is Khafre, and the
 * plateau edge, the Sphinx and the village all sit to the right of that view -
 * a 100 degree horizontal frame at 68 degrees vertical, so all three pyramids
 * fit in one frame and the Sphinx is one turn away.
 *
 * Real dimensions, because a pyramid's silhouette is its proportions and a
 * guessed one reads as a cone: Khufu 230.33 m on a side, Khafre 215.25,
 * Menkaure 103.4. The heights are the ones that stand today - 138.5, 136.4, 61 -
 * so each is truncated, and the flat top is 5 to 7 per cent of the base. That
 * flat top is not a detail: a perfect point at 900 m reads as a spike, and the
 * missing cap is the most recognisable thing about them.
 *
 * Their faces are aligned to the cardinal directions, which is what the real
 * ones are (to within a twentieth of a degree), so no pyramid is rotated here.
 */
import { Entity, type Application } from "playcanvas";
import type { MaterialLibrary } from "./materials.js";
import { meshEntity } from "./mesh.js";

export interface PyramidSpec {
  readonly id: string;
  /** Degrees clockwise from north, seen from the player's spawn. */
  readonly bearing: number;
  /** Metres from the spawn, to the centre of the base. */
  readonly distance: number;
  /** Side of the square base, metres. */
  readonly base: number;
  /** Height of the flat top above the ground, metres. */
  readonly height: number;
  /** The flat top's side as a fraction of the base: the cap that is gone. */
  readonly peak: number;
}

/** Where the player stands, world metres. The level's own spawn. */
export const SPAWN: readonly [number, number] = [-2.5, -7];

/** Degrees clockwise from north, as a unit vector in world x and z. */
export const bearingVector = (bearing: number): readonly [number, number] => {
  const radians = (bearing * Math.PI) / 180;
  return [Math.sin(radians), Math.cos(radians)];
};

/** A bearing and a distance from the spawn, as world x and z. */
export const fromSpawn = (bearing: number, distance: number): readonly [number, number] => {
  const [x, z] = bearingVector(bearing);
  return [SPAWN[0] + x * distance, SPAWN[1] + z * distance];
};

/**
 * The three, measured from the spawn. Bearings and distances are the site's
 * own: Khufu 884 m at 338, Khafre 804 at 306, Menkaure 911 at 273. Khufu is
 * north-east of Khafre and Menkaure is south-west of both, which is the order
 * the real plateau has.
 */
export const PYRAMIDS: readonly PyramidSpec[] = [
  { id: "khufu", bearing: 338, distance: 884, base: 230.33, height: 138.5, peak: 0.055 },
  { id: "khafre", bearing: 306, distance: 804, base: 215.25, height: 136.4, peak: 0.049 },
  { id: "menkaure", bearing: 273, distance: 911, base: 103.4, height: 61, peak: 0.069 },
];

/** The heading the spawn faces, and the camera yaw that faces it. */
export const SPAWN_BEARING = 306;
export const SPAWN_YAW = 126;

export interface MeshData {
  readonly positions: number[];
  readonly normals: number[];
  readonly uvs: number[];
  readonly indices: number[];
}

/**
 * One pyramid: four trapezoid faces, a top and a base.
 *
 * Flat-shaded on purpose - a pyramid has four planes, and a smooth normal would
 * round the one edge the eye is looking for. UVs are in metres over eight, so
 * the stone reads at the same scale as the cut faces if anyone ever stands
 * close enough to see it.
 */
export const pyramidGeometry = (spec: PyramidSpec): MeshData => {
  const half = spec.base / 2;
  const top = half * spec.peak;
  const place = (x: number, z: number): [number, number] => [x, z];
  const corners: readonly (readonly [number, number])[] = [
    [-half, -half],
    [half, -half],
    [half, half],
    [-half, half],
  ];
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const push = (x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number): void => {
    positions.push(x, y, z);
    normals.push(nx, ny, nz);
    uvs.push(u, v);
  };
  for (let face = 0; face < 4; face += 1) {
    const a = corners[face] as readonly [number, number];
    const b = corners[(face + 1) % 4] as readonly [number, number];
    const [ax, az] = place(a[0], a[1]);
    const [bx, bz] = place(b[0], b[1]);
    const atx = (ax / half) * top;
    const atz = (az / half) * top;
    const btx = (bx / half) * top;
    const btz = (bz / half) * top;
    // Outward normal of the plane through the base edge and the top edge.
    const edgeX = bx - ax;
    const edgeZ = bz - az;
    const slant = Math.hypot(spec.height, half - top);
    const nx = (edgeZ / spec.base) * (spec.height / slant);
    const nz = (-edgeX / spec.base) * (spec.height / slant);
    const ny = (half - top) / slant;
    const length = Math.hypot(nx, ny, nz);
    const base = positions.length / 3;
    push(ax, 0, az, nx / length, ny / length, nz / length, 0, 0);
    push(bx, 0, bz, nx / length, ny / length, nz / length, spec.base / 8, 0);
    push(btx, spec.height, btz, nx / length, ny / length, nz / length, spec.base / 8, spec.height / 8);
    push(atx, spec.height, atz, nx / length, ny / length, nz / length, 0, spec.height / 8);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  if (top > 0) {
    const base = positions.length / 3;
    for (const [x, z] of corners) {
      const [px, pz] = place((x / half) * top, (z / half) * top);
      push(px, spec.height, pz, 0, 1, 0, 0, 0);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const baseIndex = positions.length / 3;
  for (const [x, z] of corners) {
    const [px, pz] = place(x, z);
    push(px, 0, pz, 0, -1, 0, 0, 0);
  }
  indices.push(baseIndex, baseIndex + 2, baseIndex + 1, baseIndex, baseIndex + 3, baseIndex + 2);
  return { positions, normals, uvs, indices };
};

/**
 * The three, on whatever the far ground is at their feet.
 *
 * They cast no shadow and receive none: they stand 804 to 911 m out, past every
 * cascade, so a caster flag would be a draw into a map with no pixels there.
 *
 * This said "578 to 807 m" and "70 to 90 per cent", and both were wrong. The
 * distances are the ones in `PYRAMIDS` below, and the air is one density
 * (`atmosphere.ts`, 0.00101038 at half the light lost at 824 m) under the law
 * PlayCanvas keeps, `exp(-(depth * density)^2)`. Run it: Khafre at 804 m keeps
 * 51.7 per cent, Khufu at 884 keeps 45.0, Menkaure at 911 keeps 42.8 - so the
 * fog is 48 to 57 per cent of what the eye gets, not 70 to 90. A comment that
 * states a number wrongly is worse than one that states none, because the next
 * person builds on it.
 */
export const buildSkyline = (
  app: Application,
  parent: Entity,
  lib: MaterialLibrary,
  ground: (x: number, z: number) => number,
): Entity => {
  const group = new Entity("giza-skyline");
  parent.addChild(group);
  for (const spec of PYRAMIDS) {
    const [x, z] = fromSpawn(spec.bearing, spec.distance);
    const node = meshEntity(app, group, `pyramid-${spec.id}`, pyramidGeometry(spec), lib.limestone);
    node.setLocalPosition(x, ground(x, z), z);
    const render = (node as Entity & { render?: { castShadows: boolean; receiveShadows: boolean } }).render;
    if (render !== undefined) {
      render.castShadows = false;
      render.receiveShadows = false;
    }
  }
  return group;
};
