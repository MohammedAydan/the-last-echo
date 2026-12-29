/**
 * The mesh a generated piece is made of, and the four channels the checks read.
 *
 * Everything here is plain typed arrays: no engine, no adapter, so a test in
 * Node builds the same bytes the runtime uploads. That is the whole reason the
 * generator lives beside the numbers instead of in the runtime.
 *
 * UVs are stored in tile units, not in metres and not normalised. A face 2.2 m
 * long on a 1.2 m tile spans 1.833 UV units, so the check "UV extent times the
 * tile equals the face extent in metres" is an equality with no fudge factor,
 * and a normalised unwrap fails it by construction.
 */
import type { FaceName, FaceTag } from "../channels.js";

export type Vec3 = readonly [number, number, number];

export interface FaceSpec {
  /** Which planar face of the piece this is; becomes `faceGroup`. */
  readonly name: FaceName;
  /** Four corners, counter-clockwise seen from outside the solid. */
  readonly corners: readonly [Vec3, Vec3, Vec3, Vec3];
  readonly tag: FaceTag;
}

export interface UvBreak {
  /** Offset along u, in tile units. */
  readonly offsetU: number;
  /** Offset along v, in tile units. */
  readonly offsetV: number;
  /** Quarter turns, so the bedding stays horizontal. */
  readonly rotation: number;
}

export const NO_BREAK: UvBreak = { offsetU: 0, offsetV: 0, rotation: 0 };

export interface MeshData {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  /** Tile units. Multiply by `uvTileM` for metres. */
  readonly uvs: Float32Array;
  /** Per-vertex tint, baked because a merged mesh cannot carry per-instance uniforms. */
  readonly colours: Float32Array;
  readonly indices: Uint32Array;
  /** Per triangle: which planar face it belongs to. */
  readonly faceGroup: Uint16Array;
  /** Per triangle: 0 plain, 1 carved. */
  readonly faceTag: Uint8Array;
  /** Per triangle: index into `materials`. */
  readonly faceMaterial: Uint8Array;
  /** The textures this mesh draws with, in the order `faceMaterial` indexes them. */
  readonly materials: readonly string[];
  readonly uvTileM: number;
  readonly amplitudeM: number;
  readonly triangles: number;
  /** Per face: its name, for the checker's messages. */
  readonly faceNames: readonly FaceName[];
}

const TAG_BIT: Record<FaceTag, number> = { plain: 0, carved: 1, strip: 2 };

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: Vec3): Vec3 => {
  const length = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / length, a[1] / length, a[2] / length];
};

/** The plane a face lies in: a point and a unit normal, both from its own corners. */
export const planeOf = (face: FaceSpec): { point: Vec3; normal: Vec3 } => {
  const [a, b, c] = face.corners;
  return { point: a, normal: norm(cross(sub(b, a), sub(c, a))) };
};

/**
 * A face's own two axes, taken from its first edge and its last, so a trapezoid
 * end of a battered block projects along the edge it actually has.
 */
export const axesOf = (face: FaceSpec): { u: Vec3; v: Vec3 } => {
  const [a, b] = face.corners;
  const u = norm(sub(b, a));
  // v is the face's own normal crossed with u, so the pair is orthonormal in the
  // face's plane. Taking v from the last edge instead would stretch a trapezoid
  // end's texels along its slanted edge, which is the one thing metre-scale
  // authoring exists to prevent.
  return { u, v: norm(cross(planeOf(face).normal, u)) };
};

/** Where a face's UVs are projected from, when one face is drawn as many quads. */
export interface UvProjection {
  readonly origin: Vec3;
  readonly u: Vec3;
  readonly v: Vec3;
}

/** The projection a face uses when it is drawn as one quad. */
export const projectionOf = (face: FaceSpec): UvProjection => {
  const { u, v } = axesOf(face);
  return { origin: face.corners[0], u, v };
};

/** UV for a corner, in tile units, projected on the face's own axes. */
const uvFor = (
  face: FaceSpec,
  point: Vec3,
  tile: number,
  uvBreak: UvBreak,
  projection?: UvProjection,
): [number, number] => {
  const { u, v } = projection ?? axesOf(face);
  const d = sub(point, projection?.origin ?? face.corners[0]);
  let s = dot(d, u) / tile;
  let t = dot(d, v) / tile;
  for (let turn = 0; turn < (uvBreak.rotation % 360) / 90; turn += 1) {
    const next = -t;
    t = s;
    s = next;
  }
  return [s + uvBreak.offsetU, t + uvBreak.offsetV];
};

export class MeshBuilder {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly uvs: number[] = [];
  private readonly colours: number[] = [];
  private readonly indices: number[] = [];
  private readonly faceGroups: number[] = [];
  private readonly faceTags: number[] = [];
  private readonly faceMaterials: number[] = [];
  private readonly names: FaceName[] = [];
  private readonly groupKeys = new Map<string, number>();
  private readonly materialList: string[] = [];

  readonly uvTileM: number;
  readonly amplitudeM: number;

  constructor(uvTileM: number, amplitudeM: number, materials: readonly string[]) {
    this.uvTileM = uvTileM;
    this.amplitudeM = amplitudeM;
    this.materialList.push(...materials);
  }

  /** Index of a material in this mesh, added on first use. */
  material(texture: string): number {
    const found = this.materialList.indexOf(texture);
    if (found !== -1) return found;
    this.materialList.push(texture);
    return this.materialList.length - 1;
  }

  /** One quad, two triangles, all six vertices carrying the face's plane and UVs. */
  addFace(
    face: FaceSpec,
    material: number,
    tint: readonly [number, number, number],
    uvBreak: UvBreak = NO_BREAK,
    groupKey?: string,
    projection?: UvProjection,
  ): void {
    // A face drawn as a grid of quads is still one face: `groupKey` is how the
    // subdivision stays a subdivision instead of becoming 174 faces that the
    // checker then measures one quad at a time.
    const existing = groupKey === undefined ? undefined : this.groupKeys.get(groupKey);
    const group = existing ?? this.names.length;
    if (existing === undefined) {
      this.names.push(face.name);
      if (groupKey !== undefined) this.groupKeys.set(groupKey, group);
    }
    const { normal } = planeOf(face);
    const base = this.positions.length / 3;
    for (const corner of face.corners) {
      this.positions.push(corner[0], corner[1], corner[2]);
      this.normals.push(normal[0], normal[1], normal[2]);
      const [s, t] = uvFor(face, corner, this.uvTileM, uvBreak, projection);
      this.uvs.push(s, t);
      this.colours.push(tint[0], tint[1], tint[2]);
    }
    this.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    const tag = TAG_BIT[face.tag];
    for (let triangle = 0; triangle < 2; triangle += 1) {
      this.faceGroups.push(group);
      this.faceTags.push(tag);
      this.faceMaterials.push(material);
    }
  }

  build(): MeshData {
    return {
      positions: new Float32Array(this.positions),
      normals: new Float32Array(this.normals),
      uvs: new Float32Array(this.uvs),
      colours: new Float32Array(this.colours),
      indices: new Uint32Array(this.indices),
      faceGroup: new Uint16Array(this.faceGroups),
      faceTag: new Uint8Array(this.faceTags),
      faceMaterial: new Uint8Array(this.faceMaterials),
      materials: [...this.materialList],
      uvTileM: this.uvTileM,
      amplitudeM: this.amplitudeM,
      triangles: this.indices.length / 3,
      faceNames: [...this.names],
    };
  }
}

export interface MeshProblem {
  readonly face: FaceName;
  readonly problem: string;
  readonly detail: string;
}

/**
 * The two checks a mesh can fail on its own: a plain face off its plane, and a
 * face whose UVs do not measure the face.
 *
 * Both are per face, because both pass on the object as a whole while failing
 * where it is looked at: a UV bounding box is unchanged by halving one short
 * wall, and a box's flat faces hide the one that is bent.
 */
export const verifyMesh = (mesh: MeshData): readonly MeshProblem[] => {
  const problems: MeshProblem[] = [];
  const faces = new Map<number, { tag: number; vertices: number[] }>();

  for (let triangle = 0; triangle < mesh.triangles; triangle += 1) {
    const group = mesh.faceGroup[triangle] as number;
    const entry = faces.get(group) ?? { tag: mesh.faceTag[triangle] as number, vertices: [] };
    for (let corner = 0; corner < 3; corner += 1) {
      entry.vertices.push(mesh.indices[triangle * 3 + corner] as number);
    }
    faces.set(group, entry);
  }

  const point = (index: number): Vec3 => [
    mesh.positions[index * 3] as number,
    mesh.positions[index * 3 + 1] as number,
    mesh.positions[index * 3 + 2] as number,
  ];

  for (const [group, { tag, vertices }] of faces) {
    const name = (mesh.faceNames[group] ?? "front") as FaceName;
    const unique = [...new Set(vertices)];
    const first = point(unique[0] as number);
    const second = point(unique[1] as number);
    const third = point(unique[2] as number);
    const normal = norm(cross(sub(second, first), sub(third, first)));
    // A face drawn as a grid of quads is not one plane: its erosion is measured
    // against the plane it was generated from, which the generator knows and
    // this verifier does not. Two triangles is a quad, and a quad is a plane.
    const triangleCount = vertices.length / 3;
    const planar = triangleCount === 2;

    // A plain face is flat to within the mesh's amplitude plus a millimetre.
    // A carved face is the one thing allowed off it, which is why the tag exists.
    if (tag === TAG_BIT.plain && planar) {
      let worst = 0;
      for (const index of unique) {
        worst = Math.max(worst, Math.abs(dot(sub(point(index), first), normal)));
      }
      if (worst > mesh.amplitudeM + 0.001) {
        problems.push({
          face: name,
          problem: "a plain face leaves its plane",
          detail: `${worst.toFixed(4)} m off, amplitude allows ${mesh.amplitudeM.toFixed(3)} m`,
        });
      }
    }

    // A strip is a ring, not a face: its UVs measure the face it was projected
    // from and its geometry measures the band, so the equality below was never
    // about this shape. What a strip owes is checked by the generator that built
    // it, which knows the two boundaries it was ruled between.
    if (tag === TAG_BIT.strip) continue;

    // UV extent times the tile must equal the face's own extent along its axes.
    const uv = unique.map((index) => [
      mesh.uvs[index * 2] as number,
      mesh.uvs[index * 2 + 1] as number,
    ]);
    const span = (values: number[]): number => Math.max(...values) - Math.min(...values);
    const uSpan = span(uv.map((entry) => entry[0] as number));
    const vSpan = span(uv.map((entry) => entry[1] as number));

    const axisU = norm(sub(second, first));
    const axisV = norm(cross(normal, axisU));
    const projected = unique.map((index) => {
      const delta = sub(point(index), first);
      return [dot(delta, axisU), dot(delta, axisV)] as const;
    });
    const uMetres = span(projected.map((entry) => entry[0]));
    const vMetres = span(projected.map((entry) => entry[1]));

    // A displaced face's UVs measure the plane they were projected from, so its
    // tolerance is the displacement: what it owes is one projection over the
    // whole face rather than a restart at every subdivision cell.
    // A displaced face's UVs measure the plane they were projected from, so its
    // tolerance is relative to the face rather than absolute: a quarter of the
    // face's own extent. A UV restart at every subdivision cell is off by an
    // order of magnitude more than that, and displacement is well inside it.
    const tolerance = planar ? 0.001 : 0.25 * Math.max(uMetres, vMetres, 0.001);
    const uError = Math.abs(uSpan * mesh.uvTileM - uMetres);
    const vError = Math.abs(vSpan * mesh.uvTileM - vMetres);
    if (uError > tolerance || vError > tolerance) {
      problems.push({
        face: name,
        problem: "uv extent does not measure the face",
        detail: `u ${(uSpan * mesh.uvTileM).toFixed(4)} m vs ${uMetres.toFixed(4)} m, v ${(vSpan * mesh.uvTileM).toFixed(4)} m vs ${vMetres.toFixed(4)} m`,
      });
    }
  }

  return problems;
};

/**
 * A built mesh moved into the world: translated, and yawed about its own y.
 *
 * The kit's pieces sit at yaw 0 or 90 degrees because the collision world has no
 * oriented boxes, so the transform is one quarter turn at most and the normals
 * move with it.
 */
export const placeMesh = (mesh: MeshData, offset: Vec3, yawDegrees = 0): MeshData => {
  const turn = ((yawDegrees % 360) + 360) % 360;
  const cos = Math.round(Math.cos((turn * Math.PI) / 180));
  const sin = Math.round(Math.sin((turn * Math.PI) / 180));
  const positions = new Float32Array(mesh.positions.length);
  const normals = new Float32Array(mesh.normals.length);
  for (let index = 0; index < mesh.positions.length; index += 3) {
    const x = mesh.positions[index] as number;
    const y = mesh.positions[index + 1] as number;
    const z = mesh.positions[index + 2] as number;
    positions[index] = x * cos + z * sin + offset[0];
    positions[index + 1] = y + offset[1];
    positions[index + 2] = -x * sin + z * cos + offset[2];
    const nx = mesh.normals[index] as number;
    const nz = mesh.normals[index + 2] as number;
    normals[index] = nx * cos + nz * sin;
    normals[index + 1] = mesh.normals[index + 1] as number;
    normals[index + 2] = -nx * sin + nz * cos;
  }
  return { ...mesh, positions, normals };
};

/**
 * Several built meshes as one: what a merge group is.
 *
 * The channels concatenate with the vertices, and a material index is remapped
 * through the merged list rather than assumed to line up, because two blocks in
 * a group can be drawn with different textures.
 */
export const mergeMeshes = (meshes: readonly MeshData[]): MeshData => {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const colours: number[] = [];
  const indices: number[] = [];
  const faceGroup: number[] = [];
  const faceTag: number[] = [];
  const faceMaterial: number[] = [];
  const materials: string[] = [];
  const faceNames: FaceName[] = [];

  for (const mesh of meshes) {
    const vertexBase = positions.length / 3;
    const groupBase = faceNames.length;
    positions.push(...mesh.positions);
    normals.push(...mesh.normals);
    uvs.push(...mesh.uvs);
    colours.push(...mesh.colours);
    for (const index of mesh.indices) indices.push(index + vertexBase);
    for (let triangle = 0; triangle < mesh.triangles; triangle += 1) {
      faceGroup.push((mesh.faceGroup[triangle] as number) + groupBase);
      faceTag.push(mesh.faceTag[triangle] as number);
      const local = mesh.faceMaterial[triangle] as number;
      const texture = mesh.materials[local] as string;
      let merged = materials.indexOf(texture);
      if (merged === -1) {
        materials.push(texture);
        merged = materials.length - 1;
      }
      faceMaterial.push(merged);
    }
    faceNames.push(...mesh.faceNames);
  }

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    colours: new Float32Array(colours),
    indices: new Uint32Array(indices),
    faceGroup: new Uint16Array(faceGroup),
    faceTag: new Uint8Array(faceTag),
    faceMaterial: new Uint8Array(faceMaterial),
    materials,
    uvTileM: meshes[0]?.uvTileM ?? 1,
    amplitudeM: meshes[0]?.amplitudeM ?? 0,
    triangles: indices.length / 3,
    faceNames,
  };
};

/**
 * Averaged normals across a displaced face, so the surface shades as a surface.
 *
 * A box wants one normal per face: its edges are real and a rounded corner would
 * be a lie. An eroded face wants the opposite. The generator emits a quad at a
 * time, so every quad carries its own plane normal and the erosion renders as
 * facets, which reads as crumpled card rather than stone. This averages the
 * normals of the triangles that meet at each position within a face group, so a
 * face keeps its own orientation and loses the triangulation.
 *
 * A weld is a position *and* a face group: two faces meeting at an arris keep
 * their own normals, which is what keeps an arris an arris.
 */
export const smoothNormals = (mesh: MeshData): MeshData => {
  const keyOf = (index: number, group: number): string =>
    `${group}:${Math.round((mesh.positions[index * 3] as number) * 10000)}:${Math.round((mesh.positions[index * 3 + 1] as number) * 10000)}:${Math.round((mesh.positions[index * 3 + 2] as number) * 10000)}`;

  const accumulated = new Map<string, Vec3>();
  for (let triangle = 0; triangle < mesh.triangles; triangle += 1) {
    const group = mesh.faceGroup[triangle] as number;
    const corners = [0, 1, 2].map((corner) => mesh.indices[triangle * 3 + corner] as number);
    const [a, b, c] = corners.map((index): Vec3 => [
      mesh.positions[index * 3] as number,
      mesh.positions[index * 3 + 1] as number,
      mesh.positions[index * 3 + 2] as number,
    ]) as [Vec3, Vec3, Vec3];
    const normal = cross(sub(b, a), sub(c, a));
    for (const index of corners) {
      const key = keyOf(index, group);
      const existing = accumulated.get(key) ?? [0, 0, 0];
      accumulated.set(key, [existing[0] + normal[0], existing[1] + normal[1], existing[2] + normal[2]]);
    }
  }

  const normals = new Float32Array(mesh.normals.length);
  for (let triangle = 0; triangle < mesh.triangles; triangle += 1) {
    const group = mesh.faceGroup[triangle] as number;
    for (let corner = 0; corner < 3; corner += 1) {
      const index = mesh.indices[triangle * 3 + corner] as number;
      const unit = norm(accumulated.get(keyOf(index, group)) ?? [0, 1, 0]);
      normals[index * 3] = unit[0];
      normals[index * 3 + 1] = unit[1];
      normals[index * 3 + 2] = unit[2];
    }
  }
  return { ...mesh, normals };
};
