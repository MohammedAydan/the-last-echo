/**
 * The valley: the plain the plateau stands above, cut into the far ground.
 *
 * The site is a plateau and the player never leaves it, so the ground past the
 * rim was whatever the terrain bake happened to carry: flat and slightly rising
 * for four hundred metres, then a shallow dip to about ten metres below. That is
 * not Giza. The plateau is sixty metres of Mokattam limestone standing above a
 * plain at sixteen to twenty, so from the rim the land falls about forty metres
 * to the valley floor where the Sphinx sits and the village stands - and that
 * fall is the reason the view from the rim is a view at all.
 *
 * The bake is a GLB built from USGS relief with two height fields beside it, and
 * the pipeline that made it is not in this repository. So the fall is applied
 * here, at load, to both halves of the same surface at once: the height fields
 * that answer `heightAt` and the vertices of the mesh that is drawn. If those
 * two ever disagree, a prop is placed on ground that is not there, and the
 * mismatch is invisible until someone walks to it.
 *
 * The shape is the research's: forty metres down, at about five degrees, which
 * is a run of four hundred and sixty metres. The drop is directional - the
 * valley is north through east, where the Sphinx and the village are - and the
 * south-west is left exactly as it was, because that is where the three
 * pyramids stand on the plateau's own continuation.
 */
import type { Entity } from "playcanvas";

export interface ValleyProfile {
  /** Off is off: one flag returns the far ground to the bake's own surface. */
  readonly enabled: boolean;
  /** Metres the plain sits below the plateau. */
  readonly depth: number;
  /** Metres of run from the rim to the full depth: forty metres at five degrees. */
  readonly run: number;
  /** Degrees clockwise from north where the fall is full, first edge. */
  readonly fromBearing: number;
  /** Degrees clockwise from north where the fall is full, second edge. */
  readonly toBearing: number;
  /** Degrees over which the fall fades to nothing at each edge of the sector. */
  readonly feather: number;
}

/**
 * 340 to 090, not 330 to 090.
 *
 * The village is at 041 and the Sphinx at 000, both on the valley floor. Khufu
 * stands at 338, on the plateau, and a sector that started at 330 would have put
 * its base four degrees inside the fall. The pyramid side has to be untouched,
 * so the western edge sits at 340 and fades in over ten degrees.
 */
export const VALLEY: ValleyProfile = {
  enabled: true,
  depth: 40,
  run: 460,
  fromBearing: 340,
  toBearing: 90,
  feather: 10,
};

const smoothstep = (edge0: number, edge1: number, value: number): number => {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

/** Degrees clockwise from north for a world x and z. */
export const bearingOf = (x: number, z: number): number => ((Math.atan2(x, z) * 180) / Math.PI + 360) % 360;

/** How much of the fall applies at this bearing: one inside, zero outside. */
export const sectorWeight = (bearing: number, profile: ValleyProfile = VALLEY): number => {
  const width = ((profile.toBearing - profile.fromBearing) + 360) % 360;
  const offset = ((bearing - profile.fromBearing) + 360) % 360;
  if (offset > width) return 0;
  const edge = Math.min(profile.feather, width / 2);
  if (edge <= 0) return 1;
  return Math.min(smoothstep(0, edge, offset), smoothstep(0, edge, width - offset));
};

/** Metres from the edge of the play area, and zero inside it. */
export const distanceOutside = (
  x: number,
  z: number,
  bounds: { readonly x: number; readonly z: number },
): number => {
  const dx = Math.max(0, Math.abs(x) - bounds.x / 2);
  const dz = Math.max(0, Math.abs(z) - bounds.z / 2);
  return Math.hypot(dx, dz);
};

/**
 * How far the far ground is lowered at this point, in metres. Never positive,
 * and exactly zero inside the play area: the plateau, its pit, its notch and its
 * benches are the scene's datum and nothing here moves them.
 */
export const valleyDrop = (
  x: number,
  z: number,
  bounds: { readonly x: number; readonly z: number },
  profile: ValleyProfile = VALLEY,
): number => {
  if (!profile.enabled) return 0;
  const outside = distanceOutside(x, z, bounds);
  if (outside <= 0) return 0;
  const weight = sectorWeight(bearingOf(x, z), profile);
  if (weight <= 0) return 0;
  return -profile.depth * smoothstep(0, profile.run, outside) * weight;
};

/**
 * The drop applied to the height fields, in place.
 *
 * The fields are decoded fresh at boot and are the only copy the scene reads, so
 * writing them here is what makes `heightAt` and the drawn mesh one surface.
 */
export const displaceHeightFields = (
  fields: readonly ({ readonly nx: number; readonly nz: number; readonly step: number; readonly x0: number; readonly z0: number; readonly heights: Float32Array } | null)[],
  bounds: { readonly x: number; readonly z: number },
  profile: ValleyProfile = VALLEY,
): number => {
  if (!profile.enabled) return 0;
  let touched = 0;
  for (const field of fields) {
    if (field === null) continue;
    for (let iz = 0; iz < field.nz; iz += 1) {
      const z = field.z0 + iz * field.step;
      for (let ix = 0; ix < field.nx; ix += 1) {
        const x = field.x0 + ix * field.step;
        const drop = valleyDrop(x, z, bounds, profile);
        if (drop === 0) continue;
        field.heights[iz * field.nx + ix] = (field.heights[iz * field.nx + ix] as number) + drop;
        touched += 1;
      }
    }
  }
  return touched;
};

/** The drop's own gradient, for the normals: a heightfield's normal is (-dh/dx, 1, -dh/dz). */
export const valleyGradient = (
  x: number,
  z: number,
  bounds: { readonly x: number; readonly z: number },
  profile: ValleyProfile = VALLEY,
  step = 1,
): readonly [number, number] => {
  const dx = (valleyDrop(x + step, z, bounds, profile) - valleyDrop(x - step, z, bounds, profile)) / (2 * step);
  const dz = (valleyDrop(x, z + step, bounds, profile) - valleyDrop(x, z - step, bounds, profile)) / (2 * step);
  return [dx, dz];
};

interface DisplaceableMesh {
  readonly vertexBuffer?: { readonly numVertices: number };
  /** Writes into the array it is given and returns the count; there is no zero-argument form. */
  getPositions(positions: Float32Array): number;
  setPositions(positions: Float32Array): boolean;
  getNormals(normals: Float32Array): number;
  setNormals(normals: Float32Array): boolean;
  update(): void;
}

/**
 * How far the far ground is lowered at each vertex, applied to a plain array.
 *
 * This runs on the positions the GLB carries, not on the buffer the engine has
 * uploaded: reading an interleaved vertex buffer back through the engine's
 * iterator costs about a hundred and thirty microseconds a vertex, which on
 * eighty-two thousand of them was eleven seconds of the boot. The file is the
 * source, it is already in memory, and reading it is milliseconds.
 */
export const displacePositions = (
  positions: Float32Array,
  normals: Float32Array,
  bounds: { readonly x: number; readonly z: number },
  profile: ValleyProfile = VALLEY,
): { vertices: number; moved: number } => {
  let moved = 0;
  if (!profile.enabled || normals.length !== positions.length) return { vertices: positions.length / 3, moved };
  for (let index = 0; index < positions.length; index += 3) {
    const x = positions[index] as number;
    const z = positions[index + 2] as number;
    const drop = valleyDrop(x, z, bounds, profile);
    if (drop === 0) continue;
    positions[index + 1] = (positions[index + 1] as number) + drop;
    moved += 1;
    const ny = normals[index + 1] as number;
    if (Math.abs(ny) < 1e-6) continue;
    const [gx, gz] = valleyGradient(x, z, bounds, profile);
    const slopeX = -((normals[index] as number) / ny) + gx;
    const slopeZ = -((normals[index + 2] as number) / ny) + gz;
    const length = Math.hypot(slopeX, 1, slopeZ);
    normals[index] = -slopeX / length;
    normals[index + 1] = 1 / length;
    normals[index + 2] = -slopeZ / length;
  }
  return { vertices: positions.length / 3, moved };
};

export interface GlbGeometry {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
}

const GLB_MAGIC = 0x46546c67;
const GLB_JSON = 0x4e4f534a;
const GLB_BIN = 0x004e4942;

interface GlbAccessor {
  readonly bufferView: number;
  readonly byteOffset?: number;
  readonly componentType: number;
  readonly count: number;
  readonly type: string;
}

interface GlbView {
  readonly byteOffset?: number;
  readonly byteLength: number;
}

interface GlbJson {
  readonly meshes?: readonly { readonly primitives: readonly { readonly attributes: Record<string, number> }[] }[];
  readonly accessors?: readonly GlbAccessor[];
  readonly bufferViews?: readonly GlbView[];
}

const accessorFloats = (json: GlbJson, bin: ArrayBuffer, index: number, components: number): Float32Array | null => {
  const accessor = json.accessors?.[index];
  if (accessor === undefined || accessor.componentType !== 5126) return null;
  const view = json.bufferViews?.[accessor.bufferView];
  if (view === undefined) return null;
  const offset = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const bytes = accessor.count * components * 4;
  if (offset + bytes > bin.byteLength) return null;
  // Copied, not viewed: the array is handed to the engine, which keeps it.
  return new Float32Array(bin.slice(offset, offset + bytes));
};

/**
 * The far ground's own vertex data, read from the GLB it was baked into.
 *
 * One mesh, one primitive, POSITION and NORMAL; anything else and this returns
 * null rather than guessing, so a changed bake fails at boot instead of leaving
 * the valley applied to a surface nobody looked at.
 */
export const readGlbGeometry = (bytes: ArrayBuffer): GlbGeometry | null => {
  const header = new DataView(bytes);
  if (bytes.byteLength < 20 || header.getUint32(0, true) !== GLB_MAGIC) return null;
  let cursor = 12;
  let json: GlbJson | null = null;
  let bin: ArrayBuffer | null = null;
  while (cursor + 8 <= bytes.byteLength) {
    const length = header.getUint32(cursor, true);
    const type = header.getUint32(cursor + 4, true);
    const start = cursor + 8;
    if (start + length > bytes.byteLength) return null;
    if (type === GLB_JSON) json = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, start, length))) as GlbJson;
    else if (type === GLB_BIN) bin = bytes.slice(start, start + length);
    cursor = start + length;
  }
  if (json === null || bin === null) return null;
  const primitive = json.meshes?.[0]?.primitives?.[0];
  if (primitive === undefined) return null;
  const positionIndex = primitive.attributes["POSITION"];
  const normalIndex = primitive.attributes["NORMAL"];
  if (positionIndex === undefined || normalIndex === undefined) return null;
  const positions = accessorFloats(json, bin, positionIndex, 3);
  const normals = accessorFloats(json, bin, normalIndex, 3);
  if (positions === null || normals === null) return null;
  return { positions, normals };
};

/**
 * The same drop applied to the drawn far ground, with its normals recomputed.
 *
 * The existing normal already carries the bake's own slope, and the drop adds to
 * it: for a heightfield the gradient is what the normal encodes, so the two
 * gradients add and the result is normalised. Recomputing from scratch instead
 * would throw the dunes and the washes away.
 */
export const displaceFarGround = (
  rings: readonly Entity[],
  geometry: readonly (GlbGeometry | null)[],
  bounds: { readonly x: number; readonly z: number },
  profile: ValleyProfile = VALLEY,
): { rings: number; ringsDisplaced: number; meshes: number; vertices: number; moved: number; ringsWithoutMesh: string[] } => {
  let ringsSeen = 0;
  let ringsDisplaced = 0;
  let meshes = 0;
  let vertices = 0;
  let moved = 0;
  const ringsWithoutMesh: string[] = [];
  if (!profile.enabled) return { rings: ringsSeen, ringsDisplaced, meshes, vertices, moved, ringsWithoutMesh };
  for (const [ringIndex, ring] of rings.entries()) {
    ringsSeen += 1;
    let meshesBefore = meshes;
    const source = geometry[ringIndex] ?? null;
    if (source !== null) {
      const cut = displacePositions(source.positions, source.normals, bounds, profile);
      vertices += cut.vertices;
      moved += cut.moved;
    }
    ring.forEach((node) => {
      const renderable = node as Entity & { render?: { meshInstances: readonly { mesh: DisplaceableMesh }[] } };
      if (source === null) return;
      for (const instance of renderable.render?.meshInstances ?? []) {
        instance.mesh.setPositions(source.positions);
        instance.mesh.setNormals(source.normals);
        instance.mesh.update();
        meshes += 1;
      }
    });
    // A ring whose nodes carry no mesh instance here is reported, not thrown
    // for. The ring is already the surface the file baked and the valley is an
    // addition to it; a boot that stops for an addition leaves the player with
    // no game at all. What must not happen is the mesh and the height fields
    // disagreeing - a prop placed on the cut field would stand on ground that is
    // not drawn - so the caller skips the fields when this list is not empty and
    // both stay at the bake, together.
    if (meshes === meshesBefore) {
      ringsWithoutMesh.push(ring.name);
      continue;
    }
    ringsDisplaced += 1;
  }
  return { rings: ringsSeen, ringsDisplaced, meshes, vertices, moved, ringsWithoutMesh };
};
