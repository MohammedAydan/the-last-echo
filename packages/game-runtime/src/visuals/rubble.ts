/**
 * Rubble: the broken stone and sherds a working dig leaves along its edges.
 *
 * A cleaned site reads as a set, not a place. What makes a dig look lived in is
 * the debris: chips off the cut face, broken mudbrick, the tail of a spoil heap.
 * None of it is scenery in the sense of a hero prop, so it has to be cheap: the
 * stones are one merged mesh per material, two draws for the whole site, and
 * every piece is placed on the ground the scene already answers for.
 *
 * Two rules keep it from looking wrong, which is the failure mode for scatter:
 * nothing is placed inside a structure's footprint, so no stone grows out of a
 * trench wall, and every stone is sunk a third of its own size into the sand, so
 * it sits in the ground instead of on it.
 */
import { Entity, type Application, type StandardMaterial } from "playcanvas";
import type { StructureSpec } from "@echo/shared-contracts";
import { meshEntity } from "./mesh.js";

export interface RubbleOptions {
  readonly app: Application;
  readonly root: Entity;
  readonly heightAt: (x: number, z: number) => number;
  readonly structures: readonly StructureSpec[];
  readonly stone: StandardMaterial;
  readonly brick: StandardMaterial;
  /** Fixed seed: the same site on every load, so a frame is comparable. */
  readonly seed?: number;
}

export interface RubbleHandle {
  readonly count: number;
  readonly draws: number;
  dispose(): void;
}

/** A small deterministic generator: no `Math.random`, so the frame repeats. */
const generator = (seed: number): (() => number) => {
  let state = seed >>> 0 || 1;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
};

/** One angular stone: an octahedron with its corners pushed about, flat-faceted. */
const stoneGeometry = (
  positions: number[],
  normals: number[],
  uvs: number[],
  indices: number[],
  centre: readonly [number, number, number],
  size: number,
  yaw: number,
  squash: number,
  random: () => number,
): void => {
  // Each stone takes its own small window of the tiling map, so two stones side
  // by side do not show the same texel: a flat colour per stone reads as a bead.
  const u0 = random();
  const v0 = random();
  const corners = (
    [
      [1, 0, 0],
      [-1, 0, 0],
      [0, 1, 0],
      [0, -1, 0],
      [0, 0, 1],
      [0, 0, -1],
    ] as const
  ).map(([x, y, z]): [number, number, number] => [
    x * (0.7 + random() * 0.6),
    y * (0.7 + random() * 0.6) * squash,
    z * (0.7 + random() * 0.6),
  ]);
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const turned = corners.map(([x, y, z]) => {
    const wx = x * cos + z * sin;
    const wz = -x * sin + z * cos;
    return [
      centre[0] + wx * size,
      centre[1] + y * size,
      centre[2] + wz * size,
    ] as [number, number, number];
  });
  const faces: [number, number, number][] = [
    [0, 2, 4],
    [2, 1, 4],
    [1, 3, 4],
    [3, 0, 4],
    [2, 0, 5],
    [1, 2, 5],
    [3, 1, 5],
    [0, 3, 5],
  ];
  for (const face of faces) {
    const a = turned[face[0]]!;
    const b = turned[face[1]]!;
    const c = turned[face[2]]!;
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = c[0] - a[0];
    const vy = c[1] - a[1];
    const vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz) || 1;
    nx /= length;
    ny /= length;
    nz /= length;
    const base = positions.length / 3;
    const corners2: [number, number][] = [[u0, v0], [u0 + 0.11, v0], [u0, v0 + 0.11]];
    for (let vertex = 0; vertex < 3; vertex += 1) {
      const point = [a, b, c][vertex]!;
      positions.push(point[0], point[1], point[2]);
      normals.push(nx, ny, nz);
      uvs.push(corners2[vertex]![0], corners2[vertex]![1]);
    }
    indices.push(base, base + 1, base + 2);
  }
};

/** Is a point inside a structure's footprint, with a margin? */
const insideStructure = (x: number, z: number, spec: StructureSpec, margin: number): boolean => {
  const yaw = ((spec.yaw ?? 0) * Math.PI) / 180;
  const dx = x - spec.position[0];
  const dz = z - spec.position[2];
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const localX = dx * cos - dz * sin;
  const localZ = dx * sin + dz * cos;
  return Math.abs(localX) <= spec.size[0] / 2 + margin && Math.abs(localZ) <= spec.size[2] / 2 + margin;
};

export const buildRubble = (options: RubbleOptions): RubbleHandle => {
  const { app, root, heightAt, structures } = options;
  const random = generator(options.seed ?? 19260419);

  const stonePositions: number[] = [];
  const stoneNormals: number[] = [];
  const stoneUvs: number[] = [];
  const stoneIndices: number[] = [];
  const brickPositions: number[] = [];
  const brickNormals: number[] = [];
  const brickUvs: number[] = [];
  const brickIndices: number[] = [];
  let count = 0;

  const place = (x: number, z: number, size: number, sherd: boolean): void => {
    for (const spec of structures) {
      if (insideStructure(x, z, spec, 0.15)) return;
    }
    // A third of the stone below the surface: a stone resting on top of sand
    // reads as dropped there a second ago, one sunk into it reads as old.
    const ground = heightAt(x, z) - size * 0.35;
    stoneGeometry(
      sherd ? brickPositions : stonePositions,
      sherd ? brickNormals : stoneNormals,
      sherd ? brickUvs : stoneUvs,
      sherd ? brickIndices : stoneIndices,
      [x, ground, z],
      size,
      random() * Math.PI * 2,
      sherd ? 0.35 : 0.6,
      random,
    );
    count += 1;
  };

  for (const spec of structures) {
    // Along the rim of a cut, and behind it into the spoil: the chips come off
    // the face and land where the digger threw them.
    const halfX = spec.size[0] / 2;
    const halfZ = spec.size[2] / 2;
    const pieces = Math.min(48, Math.round((halfX + halfZ) * 2.2));
    for (let index = 0; index < pieces; index += 1) {
      const angle = random() * Math.PI * 2;
      const reach = 0.25 + random() * 1.5;
      const x = spec.position[0] + Math.cos(angle) * (halfX + reach);
      const z = spec.position[2] + Math.sin(angle) * (halfZ + reach);
      place(x, z, 0.03 + random() * 0.09, random() < 0.28);
    }
  }

  const build = (
    positions: number[],
    normals: number[],
    uvs: number[],
    indices: number[],
    material: StandardMaterial,
    name: string,
  ): Entity | null => {
    if (indices.length === 0) return null;
    return meshEntity(app, root, name, { positions, normals, uvs, indices }, material);
  };
  const stones = build(stonePositions, stoneNormals, stoneUvs, stoneIndices, options.stone, "rubble-stone");
  const sherds = build(brickPositions, brickNormals, brickUvs, brickIndices, options.brick, "rubble-sherd");

  return {
    get count() {
      return count;
    },
    get draws() {
      return (stones === null ? 0 : 1) + (sherds === null ? 0 : 1);
    },
    dispose: () => {
      stones?.destroy();
      sherds?.destroy();
    },
  };
};
