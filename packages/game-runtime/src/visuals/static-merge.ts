/**
 * Merging static geometry into one draw per material, without losing culling.
 *
 * A structure like the main pit is built from two hundred small boxes because
 * that is how it is authored: a course of sandbags, a run of shoring planks, a
 * ladder rung. Each one is its own draw call, and the frame pays for every one
 * of them that survives frustum culling. The pieces never move, so they can be
 * welded into a single mesh per material.
 *
 * The welding is done per spatial chunk rather than across the whole structure.
 * One mesh for the entire pit would never be culled, and it could never be
 * given a coarser variant either, because the engine has no mesh LOD and a
 * merged mesh cannot be swapped per object. Chunked, the far half of the pit
 * still drops out of the frame when the camera turns away from it.
 */
import { Entity, Geometry, Mat4, Mesh, MeshInstance, type Application, type Material } from "playcanvas";

export interface StaticMergeOptions {
  /** Metres. Pieces whose centres fall in the same cell merge together. */
  readonly chunkSize: number;
  /** Skip nodes that must keep their own transform, such as lights. */
  readonly keep?: (node: Entity) => boolean;
}

interface Bucket {
  readonly material: Material;
  readonly positions: number[];
  readonly normals: number[];
  readonly uvs: number[];
  readonly indices: number[];
  readonly source: MeshInstance;
}

const CHUNK_KEY = (x: number, z: number, size: number): string =>
  `${Math.floor(x / size)}:${Math.floor(z / size)}`;

/**
 * Merges every static mesh under `group` into one mesh per (material, chunk).
 * Returns the number of draws the group now costs, or -1 if it was left alone.
 */
export const mergeStaticGroup = (app: Application, group: Entity, options: StaticMergeOptions): number => {
  // The pieces were parented and positioned a moment ago, and their world
  // matrices are only correct once the hierarchy has been walked: reading a
  // stale matrix here would weld every piece to the origin.
  group.syncHierarchy();
  // The merged mesh is a child of this group, so its vertices have to be in the
  // group's own space: world coordinates here would be transformed a second
  // time by the group's own position, and every welded piece would land
  // somewhere else in the scene.
  const toGroup = group.getWorldTransform().clone().invert();

  const buckets = new Map<string, Bucket>();
  const consumed: Entity[] = [];

  group.forEach((node) => {
    const entity = node as Entity & {
      render?: { enabled?: boolean; visible?: boolean; meshInstances?: MeshInstance[] };
    };
    if (entity === group) return;
    if (options.keep?.(entity) === true) return;
    const render = entity.render;
    if (render === undefined || render.enabled === false) return;
    const instances = render.meshInstances ?? [];
    // A node with several mesh instances is already a model: leave it alone
    // rather than half-merge it.
    if (instances.length !== 1) return;
    const instance = instances[0] as MeshInstance;
    if (instance.visible === false) return;
    const material = instance.material;
    if (material === null || material === undefined) return;

    const position = entity.getPosition();
    const key = `${material.id}:${CHUNK_KEY(position.x, position.y, options.chunkSize)}`;
    let bucket = buckets.get(key);
    if (bucket === undefined) {
      bucket = { material, positions: [], normals: [], uvs: [], indices: [], source: instance };
      buckets.set(key, bucket);
    }

    const mesh = instance.mesh;
    if (mesh === null) return;
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    mesh.getPositions(positions);
    mesh.getNormals(normals);
    mesh.getUvs(0, uvs);
    mesh.getIndices(indices);
    if (positions.length === 0 || indices.length === 0) return;

    const world = new Mat4().mul2(toGroup, entity.getWorldTransform());
    const m = world.data as ArrayLike<number>;
    const at = (index: number): number => m[index] ?? 0;
    const base = bucket.positions.length / 3;
    const count = positions.length / 3;
    const normalMatrix = world.clone().invert().transpose();
    const n = normalMatrix.data as ArrayLike<number>;
    const nat = (index: number): number => n[index] ?? 0;
    for (let index = 0; index < count; index += 1) {
      const x = positions[index * 3] as number;
      const y = positions[index * 3 + 1] as number;
      const z = positions[index * 3 + 2] as number;
      const px = at(0) * x + at(4) * y + at(8) * z + at(12);
      const py = at(1) * x + at(5) * y + at(9) * z + at(13);
      const pz = at(2) * x + at(6) * y + at(10) * z + at(14);
      bucket.positions.push(px, py, pz);
      if (normals.length >= count * 3) {
        const nx = normals[index * 3] as number;
        const ny = normals[index * 3 + 1] as number;
        const nz = normals[index * 3 + 2] as number;
        const tx = nat(0) * nx + nat(4) * ny + nat(8) * nz;
        const ty = nat(1) * nx + nat(5) * ny + nat(9) * nz;
        const tz = nat(2) * nx + nat(6) * ny + nat(10) * nz;
        const length = Math.hypot(tx, ty, tz) || 1;
        bucket.normals.push(tx / length, ty / length, tz / length);
      }
      if (uvs.length >= count * 2) {
        bucket.uvs.push(uvs[index * 2] as number, uvs[index * 2 + 1] as number);
      }
    }
    for (const value of indices) bucket.indices.push(base + value);
    consumed.push(entity);
  });

  if (buckets.size === 0) return -1;

  // The originals are only removed once every piece has been read, so a failure
  // halfway through leaves the scene as it was.
  for (const entity of consumed) entity.destroy();

  let draws = 0;
  for (const bucket of buckets.values()) {
    const geometry = new Geometry();
    geometry.positions = bucket.positions;
    geometry.normals = bucket.normals;
    geometry.uvs = bucket.uvs;
    geometry.indices = bucket.indices;
    const mesh = Mesh.fromGeometry(app.graphicsDevice, geometry);
    const instance = new MeshInstance(mesh, bucket.material);
    instance.castShadow = bucket.source.castShadow;
    instance.receiveShadow = bucket.source.receiveShadow;
    const node = new Entity(`merged:${group.name}:${draws}`);
    node.addComponent("render", { meshInstances: [instance] } as never);
    group.addChild(node);
    draws += 1;
  }
  return draws;
};
