/**
 * The Sphinx, as a silhouette at three hundred and ninety-one metres.
 *
 * There is no Sphinx in the asset library - eighteen Egyptian statue scans and
 * none of them this - so this is massing, and it is massing on purpose: at 391 m
 * the figure is about 170 by 39 pixels, which is a silhouette and nothing else.
 * A photogrammetry set at that size is attention nobody can see.
 *
 * What has to survive being 39 pixels tall:
 *
 *   - **The proportion.** 73 m long and 20 m high is 3.65 to 1. A body that is
 *     wider or lower than that reads as an animal-shaped lump.
 *   - **The nemes.** It is the one thing that makes this a pharaoh and not a
 *     recumbent lion, and it survives because it is a shape and not a detail:
 *     the headdress flares from four metres at the crown to nine across the
 *     shoulders, so the head reads as a trapezoid on a long back.
 *   - **The paws.** Two long forearms running forward, because without them the
 *     front of the body ends in a wall.
 *
 * The body runs east-west with the head to the east, which is the way it faces,
 * and the player stands south of it, so the whole flank is broadside: rump on
 * the left of the frame, head on the right.
 */
import { Entity, type Application } from "playcanvas";
import type { MaterialLibrary } from "./materials.js";
import { meshEntity } from "./mesh.js";
import { fromSpawn } from "./skyline.js";

export interface SphinxSpec {
  /** Degrees clockwise from north, from the spawn. It is due north of the camp. */
  readonly bearing: number;
  /** Metres from the spawn. */
  readonly distance: number;
  /** Metres nose to tail. */
  readonly length: number;
  /** Metres, the top of the headdress above the ground. */
  readonly height: number;
}

export const SPHINX: SphinxSpec = { bearing: 0, distance: 391, length: 73, height: 20 };

export interface MeshData {
  readonly positions: number[];
  readonly normals: number[];
  readonly uvs: number[];
  readonly indices: number[];
}

type Builder = {
  positions: number[];
  normals: number[];
  uvs: number[];
  indices: number[];
};

const quad = (out: Builder, a: readonly [number, number, number], b: readonly [number, number, number], c: readonly [number, number, number], d: readonly [number, number, number]): void => {
  const base = out.positions.length / 3;
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const uz = b[2] - a[2];
  const vx = c[0] - a[0];
  const vy = c[1] - a[1];
  const vz = c[2] - a[2];
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const length = Math.hypot(nx, ny, nz) || 1;
  for (const vertex of [a, b, c, d]) {
    out.positions.push(vertex[0], vertex[1], vertex[2]);
    out.normals.push(nx / length, ny / length, nz / length);
    out.uvs.push(0, 0);
  }
  out.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
};

/** A box from two corners, wound outward. */
const box = (out: Builder, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): void => {
  const p = (x: number, y: number, z: number): [number, number, number] => [x, y, z];
  // +z and -z
  quad(out, p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1));
  quad(out, p(x1, y0, z0), p(x0, y0, z0), p(x0, y1, z0), p(x1, y1, z0));
  // +x and -x
  quad(out, p(x1, y0, z1), p(x1, y0, z0), p(x1, y1, z0), p(x1, y1, z1));
  quad(out, p(x0, y0, z0), p(x0, y0, z1), p(x0, y1, z1), p(x0, y1, z0));
  // top and bottom
  quad(out, p(x0, y1, z1), p(x1, y1, z1), p(x1, y1, z0), p(x0, y1, z0));
  quad(out, p(x0, y0, z0), p(x1, y0, z0), p(x1, y0, z1), p(x0, y0, z1));
};

/**
 * A body whose cross-section narrows as it rises: the nemes, and the chest under
 * it. The flare is what carries the headdress at ten pixels.
 */
const tapered = (
  out: Builder,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  bottomHalf: number,
  topHalf: number,
): void => {
  const p = (x: number, y: number, z: number): [number, number, number] => [x, y, z];
  quad(out, p(x0, y0, bottomHalf), p(x1, y0, bottomHalf), p(x1, y1, topHalf), p(x0, y1, topHalf));
  quad(out, p(x1, y0, -bottomHalf), p(x0, y0, -bottomHalf), p(x0, y1, -topHalf), p(x1, y1, -topHalf));
  quad(out, p(x1, y0, bottomHalf), p(x1, y0, -bottomHalf), p(x1, y1, -topHalf), p(x1, y1, topHalf));
  quad(out, p(x0, y0, -bottomHalf), p(x0, y0, bottomHalf), p(x0, y1, topHalf), p(x0, y1, -topHalf));
  quad(out, p(x0, y1, topHalf), p(x1, y1, topHalf), p(x1, y1, -topHalf), p(x0, y1, -topHalf));
};

/**
 * The whole figure, in metres, from the tail at x = 0 to the toes at x = 73, on
 * a ground plane at y = 0.
 */
export const sphinxGeometry = (spec: SphinxSpec = SPHINX): MeshData => {
  const out: Builder = { positions: [], normals: [], uvs: [], indices: [] };
  const scale = spec.length / 73;
  const h = spec.height / 20;
  const s = (value: number): number => value * scale;
  const v = (value: number): number => value * h;

  // The back, from the rump to the shoulders: the long low mass of the animal.
  box(out, s(0), s(50), 0, v(11), -s(7), s(7));
  // The rump is taller than the middle of the back.
  box(out, s(0), s(14), v(11), v(13.5), -s(6.5), s(6.5));
  // The chest, standing up behind the paws.
  box(out, s(46), s(60), 0, v(14), -s(7.5), s(7.5));
  // Two forearms running forward, with the toes.
  box(out, s(46), s(70), 0, v(3.2), s(2.2), s(7.2));
  box(out, s(46), s(70), 0, v(3.2), -s(7.2), -s(2.2));
  box(out, s(66), s(73), 0, v(2.4), s(2.6), s(7.4));
  box(out, s(66), s(73), 0, v(2.4), -s(7.4), -s(2.6));
  // The nemes: four metres across the crown, nine across the shoulders, and the
  // shoulders of the headdress come down over the chest.
  tapered(out, s(50), s(62), v(12), v(20), s(4.5), s(2));
  // The face, forward of the headdress.
  box(out, s(59), s(63.5), v(12.5), v(18.5), -s(2.2), s(2.2));
  return out;
};

export const buildSphinx = (
  app: Application,
  parent: Entity,
  lib: MaterialLibrary,
  ground: (x: number, z: number) => number,
): Entity => {
  const [x, z] = fromSpawn(SPHINX.bearing, SPHINX.distance);
  const node = meshEntity(app, parent, "sphinx", sphinxGeometry(), lib.limestone);
  node.setLocalPosition(x, ground(x, z), z);
  const render = (node as Entity & { render?: { castShadows: boolean; receiveShadows: boolean } }).render;
  if (render !== undefined) {
    render.castShadows = false;
    render.receiveShadows = true;
  }
  return node;
};
