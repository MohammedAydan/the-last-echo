/**
 * The floor of the valley: palm groves, fields, and the track down to them.
 *
 * The village is a hundred and eighty metres of mudbrick on a bare plain, and a
 * bare plain beside a village is a diorama. The real floor between the
 * escarpment and Nazlet el-Samman is cultivated - fields, and palms along the
 * roads and the water - and at four to seven hundred metres that reads as a
 * band of dark green massing, not as trees.
 *
 * So this is massed colour and height, deliberately. A palm at 500 m is one and
 * a half pixels of trunk and a crown five pixels across: the trunk is under a
 * pixel and is not built, and the crown is an eight-triangle mass in a single
 * merged mesh per grove. Nothing here has a texture, because at these distances
 * a texture is a blur and a licence for nothing; the material is the colour the
 * mass averages to, taken dark and olive rather than green, which is what palms
 * look like at distance in this light.
 *
 * The track is the one line the eye can follow from the dig: a six metre ribbon
 * from the camp, north over the rim, down the escarpment and along to the
 * village. It is laid on the ground the valley cut produced, so it follows the
 * fall rather than floating over it.
 */
import { Color, Entity, StandardMaterial, type Application } from "playcanvas";
import { meshEntity } from "./mesh.js";

export interface Grove {
  /** Degrees clockwise from north, at the grove's centre. */
  readonly bearing: number;
  /** Metres from the spawn. */
  readonly distance: number;
  /** Metres of scatter along the band. */
  readonly spread: number;
  readonly palms: number;
  /** Metres. A crown is four to eight across. */
  readonly crown: number;
  /** Metres above the ground the crown floats: the trunk the eye cannot see. */
  readonly lift: number;
  readonly seed: number;
}

export interface Field {
  readonly bearing: number;
  readonly distance: number;
  readonly width: number;
  readonly depth: number;
  /** Degrees about +Y. Fields follow the band, not the compass. */
  readonly yaw: number;
}

export const GROVES: readonly Grove[] = [
  { bearing: 28, distance: 380, spread: 46, palms: 26, crown: 6.5, lift: 9, seed: 0x11a3 },
  { bearing: 52, distance: 470, spread: 60, palms: 34, crown: 7, lift: 10, seed: 0x22b7 },
  { bearing: 18, distance: 560, spread: 48, palms: 22, crown: 6, lift: 9, seed: 0x33c1 },
];

export const FIELDS: readonly Field[] = [
  { bearing: 44, distance: 330, width: 90, depth: 60, yaw: 41 },
  { bearing: 26, distance: 430, width: 70, depth: 110, yaw: 47 },
  { bearing: 60, distance: 520, width: 120, depth: 70, yaw: 38 },
  { bearing: 34, distance: 620, width: 100, depth: 80, yaw: 44 },
];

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

export interface MeshData {
  readonly positions: number[];
  readonly normals: number[];
  readonly uvs: number[];
  readonly indices: number[];
}

/** Where every crown stands: world x and z, and the height of its centre. */
export const palmCrowns = (ground: (x: number, z: number) => number): readonly (readonly [number, number, number])[] => {
  const crowns: [number, number, number][] = [];
  for (const grove of GROVES) {
    const next = random(grove.seed);
    for (let index = 0; index < grove.palms; index += 1) {
      const bearing = grove.bearing + (next() - 0.5) * (grove.spread / Math.max(1, grove.distance / 100));
      const distance = grove.distance + (next() - 0.5) * grove.spread;
      const radians = (bearing * Math.PI) / 180;
      const x = Math.sin(radians) * distance;
      const z = Math.cos(radians) * distance;
      crowns.push([x, ground(x, z) + grove.lift + grove.crown * 0.35, z]);
    }
  }
  return crowns;
};

/** One merged mesh for every crown: an octahedron each, eight triangles. */
export const crownGeometry = (crowns: readonly (readonly [number, number, number])[], radius: number): MeshData => {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (const [cx, cy, cz] of crowns) {
    const base = positions.length / 3;
    const up: readonly [number, number, number] = [cx, cy + radius, cz];
    const down: readonly [number, number, number] = [cx, cy - radius * 0.6, cz];
    const ring: readonly (readonly [number, number, number])[] = [
      [cx + radius, cy, cz],
      [cx, cy, cz + radius],
      [cx - radius, cy, cz],
      [cx, cy, cz - radius],
    ];
    for (const vertex of [up, ...ring, down]) {
      positions.push(vertex[0], vertex[1], vertex[2]);
      const dx = vertex[0] - cx;
      const dy = vertex[1] - cy;
      const dz = vertex[2] - cz;
      const length = Math.hypot(dx, dy, dz) || 1;
      normals.push(dx / length, dy / length, dz / length);
      uvs.push(0, 0);
    }
    // Top fan: 0-1-2, 0-2-3, 0-3-4, 0-4-1; bottom fan mirrored.
    for (let index = 0; index < 4; index += 1) {
      const a = 1 + index;
      const b = 1 + ((index + 1) % 4);
      indices.push(base, base + a, base + b);
      indices.push(base + 5, base + b, base + a);
    }
  }
  return { positions, normals, uvs, indices };
};

/** The fields, as flat quads a hand's width above the ground they lie on. */
export const fieldGeometry = (ground: (x: number, z: number) => number): MeshData => {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (const field of FIELDS) {
    const radians = (field.bearing * Math.PI) / 180;
    const cx = Math.sin(radians) * field.distance;
    const cz = Math.cos(radians) * field.distance;
    const yaw = (field.yaw * Math.PI) / 180;
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    const corners: readonly (readonly [number, number])[] = [
      [-field.width / 2, -field.depth / 2],
      [field.width / 2, -field.depth / 2],
      [field.width / 2, field.depth / 2],
      [-field.width / 2, field.depth / 2],
    ];
    const base = positions.length / 3;
    for (const [x, z] of corners) {
      const wx = cx + x * cos + z * sin;
      const wz = cz - x * sin + z * cos;
      positions.push(wx, ground(wx, wz) + 0.12, wz);
      normals.push(0, 1, 0);
      uvs.push(0, 0);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return { positions, normals, uvs, indices };
};

/**
 * The track: from the dig, north over the rim, down the fall, to the village.
 *
 * Sampled every ten metres on the ground the valley cut produced, so it bends
 * where the escarpment bends and never floats over a fold in it.
 */
export const trackPoints = (ground: (x: number, z: number) => number): readonly (readonly [number, number, number])[] => {
  const start: readonly [number, number] = [12, 7];
  const endBearing = 41;
  const endDistance = 470;
  const radians = (endBearing * Math.PI) / 180;
  const end: readonly [number, number] = [Math.sin(radians) * endDistance, Math.cos(radians) * endDistance];
  const points: [number, number, number][] = [];
  const steps = 60;
  for (let step = 0; step <= steps; step += 1) {
    const t = step / steps;
    // A gentle curve rather than a corner: the track leaves the camp north and
    // swings east as it drops, which is what a path down a slope does.
    const ease = t * t * (3 - 2 * t);
    const x = start[0] + (end[0] - start[0]) * ease;
    const z = start[1] + (end[1] - start[1]) * ease;
    points.push([x, ground(x, z) + 0.06, z]);
  }
  return points;
};

/** A ribbon six metres wide, laid on the points. */
export const trackGeometry = (points: readonly (readonly [number, number, number])[], width = 6): MeshData => {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (const [index, point] of points.entries()) {
    const previous = points[Math.max(0, index - 1)] as readonly [number, number, number];
    const next = points[Math.min(points.length - 1, index + 1)] as readonly [number, number, number];
    const dx = next[0] - previous[0];
    const dz = next[2] - previous[2];
    const length = Math.hypot(dx, dz) || 1;
    const nx = (-dz / length) * (width / 2);
    const nz = (dx / length) * (width / 2);
    positions.push(point[0] + nx, point[1], point[2] + nz);
    positions.push(point[0] - nx, point[1], point[2] - nz);
    normals.push(0, 1, 0, 0, 1, 0);
    uvs.push(0, index, 1, index);
  }
  for (let index = 0; index < points.length - 1; index += 1) {
    const a = index * 2;
    indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  return { positions, normals, uvs, indices };
};

/**
 * The flat materials this needs, and only these two.
 *
 * The library's materials are scans, and a scan at 500 m is a licence spent on a
 * blur. These are the colours the mass averages to: crowns dark olive, fields a
 * lighter one, both matte so they do not catch a specular the geometry cannot
 * justify.
 */
const flat = (name: string, colour: readonly [number, number, number], roughness: number): StandardMaterial => {
  const material = new StandardMaterial();
  material.name = name;
  material.diffuse = new Color(colour[0], colour[1], colour[2]);
  material.gloss = 1 - roughness;
  material.specular = new Color(0.02, 0.02, 0.02);
  material.useMetalness = false;
  material.update();
  return material;
};

export const buildPlain = (
  app: Application,
  parent: Entity,
  ground: (x: number, z: number) => number,
): { group: Entity; materials: readonly StandardMaterial[]; draws: number } => {
  const group = new Entity("valley-floor");
  parent.addChild(group);
  const crowns = flat("palm-crown", [0.055, 0.072, 0.031], 0.92);
  const fields = flat("field", [0.098, 0.104, 0.052], 0.95);
  const track = flat("track", [0.235, 0.196, 0.146], 0.88);
  meshEntity(app, group, "palm-crowns", crownGeometry(palmCrowns(ground), 3.6), crowns);
  meshEntity(app, group, "fields", fieldGeometry(ground), fields);
  meshEntity(app, group, "track", trackGeometry(trackPoints(ground)), track);
  return { group, materials: [crowns, fields, track], draws: 3 };
};
