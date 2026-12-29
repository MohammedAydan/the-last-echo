/**
 * Rope and cord, drawn as a cord.
 *
 * Every rope in the site used to be a `beam`: a square-section box stretched
 * between two points. At two metres a 28 mm box is not a line, it is a bar with
 * a flat top face that catches the sun in one hard edge, and the strand texture
 * on it ran across the box's own UVs instead of along the rope, so the lay
 * pointed in a different direction on every face. That is what "the thread is
 * not a thread" looks like.
 *
 * A cord here is a tube swept along a sagging path, with the texture running
 * once around the circumference in u and along the length in v, measured in
 * lay-lengths rather than in panel units. The strands therefore follow the rope
 * wherever it goes, and two cords of different lengths have the same lay.
 *
 * The silhouette is left to the tube: a scalloped three-strand outline is two
 * millimetres of relief on a 28 mm rope, which is under a pixel at the distance
 * a person stands from it, and the ring count it would cost is better spent on
 * the sag being smooth.
 */
import type { Application, Entity, Material } from "playcanvas";
import { meshEntity, type MeshData, type Point } from "./mesh.js";

/** One full turn of the strands, in metres. A 28 mm three-strand rope lays at about this. */
export const LAY_METRES = 0.085;

const lerp = (from: Point, to: Point, t: number): Point => [
  from[0] + (to[0] - from[0]) * t,
  from[1] + (to[1] - from[1]) * t,
  from[2] + (to[2] - from[2]) * t,
];

const length = (from: Point, to: Point): number =>
  Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]);

/**
 * The path a rope takes between two tie points.
 *
 * A rope does not hang in a V and it does not hang straight: it falls in a
 * catenary. A quadratic through the midpoint, lowered by twice the sag, has its
 * lowest point exactly one sag below the chord, which is close enough to a
 * catenary over the spans on this site and costs one term.
 */
export const saggedPath = (from: Point, to: Point, sag: number, rings: number): Point[] => {
  const control: Point = [
    (from[0] + to[0]) / 2,
    (from[1] + to[1]) / 2 - sag * 2,
    (from[2] + to[2]) / 2,
  ];
  const points: Point[] = [];
  for (let index = 0; index <= rings; index += 1) {
    const t = index / rings;
    const a = lerp(from, control, t);
    const b = lerp(control, to, t);
    points.push(lerp(a, b, t));
  }
  return points;
};

const subtract = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

const normalise = (v: Point): Point => {
  const d = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / d, v[1] / d, v[2] / d];
};

const cross = (a: Point, b: Point): Point => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

export interface CordOptions {
  /** Metres the cord falls below the straight line at its middle. */
  readonly sag?: number;
  /** One ring every this many metres along the path. */
  readonly ringMetres?: number;
  /** Vertices around the circumference. Six reads round at arm's length. */
  readonly segments?: number;
}

/**
 * The geometry of one cord: a tube swept along the path, u around, v along in
 * lay-lengths.
 */
export const cordGeometry = (from: Point, to: Point, radius: number, options: CordOptions = {}): MeshData => {
  const sag = options.sag ?? 0;
  const ringMetres = options.ringMetres ?? 0.3;
  const rings = Math.max(2, Math.ceil(length(from, to) / ringMetres));
  return tubeGeometry(saggedPath(from, to, sag, rings), radius, options);
};

/**
 * The same tube, swept along a path that is already known.
 *
 * This is what a hem is: the edge of a canvas panel, folded over and stitched,
 * is a roll of cloth about 15 mm across, and a panel that ends in a razor edge
 * reads as paper however good the lighting is. It is also what a seam welt is,
 * and a guy-line loop.
 */
export const tubeGeometry = (path: readonly Point[], radius: number, options: CordOptions = {}): MeshData => {
  const segments = options.segments ?? 8;
  const rings = Math.max(2, path.length - 1);

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  // Arc length, not the curve parameter: a rope's lay is a physical pitch, so v
  // has to be metres travelled or the strands bunch up wherever the path bends.
  let travelled = 0;
  const upReference: Point = [0, 1, 0];
  // `rings` is the number of spans; the vertex loop runs over the path itself.

  for (let ring = 0; ring <= rings; ring += 1) {
    const here = path[ring] as Point;
    const before = path[Math.max(0, ring - 1)] as Point;
    const after = path[Math.min(rings, ring + 1)] as Point;
    const tangent = normalise(subtract(after, before));
    if (ring > 0) travelled += length(path[ring - 1] as Point, here);

    // A frame that does not spin: take the up reference, and fall back to a
    // side reference where the cord hangs vertically through it.
    const reference = Math.abs(tangent[1]) > 0.95 ? ([1, 0, 0] as Point) : upReference;
    const side = normalise(cross(reference, tangent));
    const lift = normalise(cross(tangent, side));

    for (let segment = 0; segment <= segments; segment += 1) {
      const theta = (segment / segments) * Math.PI * 2;
      const cx = Math.cos(theta);
      const sy = Math.sin(theta);
      positions.push(
        here[0] + (side[0] * cx + lift[0] * sy) * radius,
        here[1] + (side[1] * cx + lift[1] * sy) * radius,
        here[2] + (side[2] * cx + lift[2] * sy) * radius,
      );
      normals.push(side[0] * cx + lift[0] * sy, side[1] * cx + lift[1] * sy, side[2] * cx + lift[2] * sy);
      // u runs once around the circumference; v runs along the rope in lay
      // lengths, so the strand texture twists at the rope's own pitch.
      uvs.push(segment / segments, travelled / LAY_METRES);
    }
  }

  const stride = segments + 1;
  for (let ring = 0; ring < rings; ring += 1) {
    for (let segment = 0; segment < segments; segment += 1) {
      const a = ring * stride + segment;
      const b = a + 1;
      const c = a + stride;
      const corner = c + 1;
      indices.push(a, c, b, b, c, corner);
    }
  }

  return { positions, normals, uvs, indices };
};

/** One cord along a known path, as a render node. */
export const cordAlong = (
  app: Application,
  parent: Entity,
  name: string,
  path: readonly Point[],
  radius: number,
  material: Material,
  options: CordOptions = {},
): Entity => {
  const node = meshEntity(app, parent, name, tubeGeometry(path, radius, options), material);
  const render = (node as Entity & { render?: { castShadows: boolean } }).render;
  if (render !== undefined) render.castShadows = false;
  return node;
};

/** One cord between two tie points, as a render node. */
export const cord = (
  app: Application,
  parent: Entity,
  name: string,
  from: Point,
  to: Point,
  radius: number,
  material: Material,
  options: CordOptions = {},
): Entity => {
  const node = meshEntity(app, parent, name, cordGeometry(from, to, radius, options), material);
  const render = (node as Entity & { render?: { castShadows: boolean } }).render;
  if (render !== undefined) render.castShadows = false;
  return node;
};
