/**
 * Contact darkening and per-bag tint, baked into the bags' own vertex colours.
 *
 * The sandbags cast no shadow: their thinnest axis is 0.13 to 0.16 m against the
 * level's `shadowMinExtent` of 0.25 m, so the shadow budget takes them out of
 * the caster set. Frame 20 measured the stack at p25-p75 = 155-162 luminance, a
 * 7-level spread across 86 bags, which reads as one pasted-on object. Turning
 * the casters back on costs 76 to 162 shadow draws, which is a frame budget
 * nobody has measured on the target GPU, so the darkening goes into the mesh
 * instead, where it costs nothing per frame.
 *
 * Three things are baked, all of them into one colour per vertex:
 *
 * - a band at the bottom of every bag, so the bag has a line under it where it
 *   meets the ground or the bag below;
 * - darkening wherever a vertex sits inside a neighbouring bag's box, which is
 *   where two bags press together;
 * - a small per-bag tint, so no two adjacent bags are the same colour.
 *
 * The band widths are in metres and the shader multiplies the material's
 * diffuse by the result, so a vertex at full contact keeps `1 - strength` of its
 * albedo.
 */
import { Mesh, MeshInstance, PRIMITIVE_TRIANGLES, type Application, type Entity, type StandardMaterial } from "playcanvas";
import { contactFalloff, tintFor } from "./contact-bake-math.js";

export interface ContactBakeOptions {
  /** Metres. How far up a bag the darkening at its base reaches. */
  readonly bottomBand: number;
  /** Metres. How far from a neighbour's box a vertex starts to darken. */
  readonly contactBand: number;
  /** 0 to 1. The fraction of albedo a vertex loses at full contact. */
  readonly strength: number;
  /** 0 to 1. Half-width of the per-bag brightness spread. */
  readonly tintSpread: number;
}

export interface ContactBakeResult {
  readonly bags: number;
  readonly vertices: number;
  /** Vertices that carry some darkening from a neighbour, not from their own base. */
  readonly contactVertices: number;
  /** Vertices that carry any darkening at all. */
  readonly darkenedVertices: number;
}

interface Box {
  readonly minX: number;
  readonly minY: number;
  readonly minZ: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly maxZ: number;
}

/** Indexed read that the strict config will let through. */
const at = (values: ArrayLike<number>, index: number): number => values[index] as number;

/**
 * Distance from a point to a box's surface, whether the point is outside the box
 * or inside it.
 *
 * Plain point-to-box distance returns zero for every point inside, and bags
 * interpenetrate: measured on the level's 86 bags, the nearest other bag is a
 * median 0.010 m away and 81 of them touch, so almost every vertex of a bag sits
 * inside a neighbour's box. That test darkened 99.8 percent of all vertices to
 * the floor and made every bag uniformly dark. Measuring to the surface instead
 * keeps the darkening in the shell where the bags actually press, and leaves the
 * faces that are out in the light alone: 65 percent of vertices darkened, half of
 * them by less than 15 percent.
 */
const shellDistance = (x: number, y: number, z: number, box: Box): number => {
  const inside = x >= box.minX && x <= box.maxX && y >= box.minY && y <= box.maxY && z >= box.minZ && z <= box.maxZ;
  if (inside) {
    return Math.min(x - box.minX, box.maxX - x, y - box.minY, box.maxY - y, z - box.minZ, box.maxZ - z);
  }
  const dx = Math.max(box.minX - x, 0, x - box.maxX);
  const dy = Math.max(box.minY - y, 0, y - box.maxY);
  const dz = Math.max(box.minZ - z, 0, z - box.maxZ);
  return Math.hypot(dx, dy, dz);
};

const worldBoxOf = (mesh: Mesh, matrix: ArrayLike<number>): Box => {
  const aabb = mesh.aabb;
  const min = aabb.getMin();
  const max = aabb.getMax();
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < 8; i += 1) {
    const x = i & 1 ? max.x : min.x;
    const y = i & 2 ? max.y : min.y;
    const z = i & 4 ? max.z : min.z;
    const wx = at(matrix, 0) * x + at(matrix, 4) * y + at(matrix, 8) * z + at(matrix, 12);
    const wy = at(matrix, 1) * x + at(matrix, 5) * y + at(matrix, 9) * z + at(matrix, 13);
    const wz = at(matrix, 2) * x + at(matrix, 6) * y + at(matrix, 10) * z + at(matrix, 14);
    minX = Math.min(minX, wx);
    minY = Math.min(minY, wy);
    minZ = Math.min(minZ, wz);
    maxX = Math.max(maxX, wx);
    maxY = Math.max(maxY, wy);
    maxZ = Math.max(maxZ, wz);
  }
  return { minX, minY, minZ, maxX, maxY, maxZ };
};

interface BagMesh {
  readonly bag: Entity;
  readonly instance: MeshInstance;
  readonly mesh: Mesh;
  readonly world: ArrayLike<number>;
}

/**
 * Bake the contact colours into every bag's mesh and swap the instance over.
 *
 * Each bag gets its own mesh, because a colour is per vertex and the bags share
 * one asset. 488 vertices a bag is nothing to copy at boot and it is what makes
 * the darkening follow the bag that actually touches.
 */
export const bakeSandbagContact = (app: Application, bags: readonly Entity[], options: ContactBakeOptions): ContactBakeResult => {
  const meshes: BagMesh[] = [];
  const boxes: Box[] = [];
  for (const bag of bags) {
    bag.forEach((node) => {
      const render = (node as Entity & { render?: { meshInstances?: readonly MeshInstance[] } }).render;
      for (const instance of render?.meshInstances ?? []) {
        const mesh: Mesh | null = instance.mesh;
        if (mesh === null || mesh.vertexBuffer === null) continue;
        const matrix = node.getWorldTransform().data;
        meshes.push({ bag, instance, mesh, world: matrix });
        boxes.push(worldBoxOf(mesh, matrix));
      }
    });
  }
  if (meshes.length === 0) return { bags: 0, vertices: 0, contactVertices: 0, darkenedVertices: 0 };

  let vertices = 0;
  let contactVertices = 0;
  let darkenedVertices = 0;
  const touched = new Set<StandardMaterial>();

  meshes.forEach((entry, index) => {
    const count = entry.mesh.vertexBuffer?.numVertices ?? 0;
    if (count === 0) return;
    const positions = new Float32Array(count * 3);
    entry.mesh.getPositions(positions);
    const normals = new Float32Array(count * 3);
    entry.mesh.getNormals(normals);
    const uvs = new Float32Array(count * 2);
    entry.mesh.getUvs(0, uvs);
    const indices = new Uint32Array(entry.mesh.indexBuffer?.[0]?.numIndices ?? 0);
    entry.mesh.getIndices(indices);

    const [tintR, tintG, tintB] = tintFor(entry.bag.name, options.tintSpread);
    const own = boxes[index] as Box;
    const colours = new Float32Array(count * 3);
    const matrix = entry.world;
    for (let v = 0; v < count; v += 1) {
      const x = at(positions, v * 3);
      const y = at(positions, v * 3 + 1);
      const z = at(positions, v * 3 + 2);
      const wx = at(matrix, 0) * x + at(matrix, 4) * y + at(matrix, 8) * z + at(matrix, 12);
      const wy = at(matrix, 1) * x + at(matrix, 5) * y + at(matrix, 9) * z + at(matrix, 13);
      const wz = at(matrix, 2) * x + at(matrix, 6) * y + at(matrix, 10) * z + at(matrix, 14);

      let occlusion = contactFalloff(wy - own.minY, options.bottomBand);
      let fromNeighbour = 0;
      if (occlusion < 1) {
        for (let other = 0; other < boxes.length; other += 1) {
          if (other === index) continue;
          const reach = contactFalloff(shellDistance(wx, wy, wz, boxes[other] as Box), options.contactBand);
          if (reach > fromNeighbour) fromNeighbour = reach;
          if (fromNeighbour >= 1) break;
        }
        if (fromNeighbour > occlusion) occlusion = fromNeighbour;
      }
      const shade = 1 - options.strength * occlusion;
      colours[v * 3] = tintR * shade;
      colours[v * 3 + 1] = tintG * shade;
      colours[v * 3 + 2] = tintB * shade;
      if (occlusion > 0) darkenedVertices += 1;
      if (fromNeighbour > 0) contactVertices += 1;
    }
    vertices += count;

    const baked = new Mesh(app.graphicsDevice);
    baked.setPositions(positions);
    baked.setNormals(normals);
    baked.setUvs(0, uvs);
    // Three components, not four: `setColors` defaults to RGBA and a
    // three-per-vertex array handed over without saying so renders as garbage.
    baked.setColors(colours, 3);
    baked.setIndices(indices);
    baked.update(PRIMITIVE_TRIANGLES);

    const material = entry.instance.material as StandardMaterial;
    if (!touched.has(material)) {
      touched.add(material);
      // The flag, not the colours, is what makes the shader read them:
      // `diffuseVertexColor` is false by default in PlayCanvas 2.25 and a mesh
      // with colours and the flag off renders exactly as it did before.
      material.diffuseVertexColor = true;
      material.diffuseVertexColorChannel = "rgb";
      material.update();
    }

    const replacement = new MeshInstance(baked, material, entry.instance.node);
    replacement.castShadows = entry.instance.castShadows;
    replacement.receiveShadows = entry.instance.receiveShadows;
    const render = (entry.instance.node as Entity & { render?: { meshInstances?: MeshInstance[] } }).render;
    if (render !== undefined && render.meshInstances !== undefined) {
      render.meshInstances = render.meshInstances.map((current) => (current === entry.instance ? replacement : current));
    }
  });

  return { bags: meshes.length, vertices, contactVertices, darkenedVertices };
};
