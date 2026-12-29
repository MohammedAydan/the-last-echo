/**
 * The bounding box of a GLB, read from its own JSON chunk.
 *
 * A scale rule that trusts the number the pipeline wrote into the catalogue is
 * not a rule, it is an echo. This reads the geometry the runtime will draw:
 * every mesh's POSITION accessor min/max, pushed through the node transforms.
 */
export interface Bounds {
  readonly min: readonly [number, number, number];
  readonly max: readonly [number, number, number];
}

interface GltfNode {
  readonly matrix?: readonly number[];
  readonly translation?: readonly number[];
  readonly rotation?: readonly number[];
  readonly scale?: readonly number[];
  readonly mesh?: number;
  readonly children?: readonly number[];
}

interface Gltf {
  readonly nodes?: readonly GltfNode[];
  readonly meshes?: readonly { readonly primitives: readonly { readonly attributes: { readonly POSITION: number } }[] }[];
  readonly accessors?: readonly { readonly min?: readonly number[]; readonly max?: readonly number[] }[];
  readonly scenes?: readonly { readonly nodes: readonly number[] }[];
  readonly scene?: number;
}

const multiply = (a: readonly number[], b: readonly number[]): number[] =>
  Array.from({ length: 16 }, (_, index) => {
    const row = Math.floor(index / 4);
    const column = index % 4;
    let sum = 0;
    for (let k = 0; k < 4; k += 1) sum += (a[row * 4 + k] as number) * (b[k * 4 + column] as number);
    return sum;
  });

const nodeMatrix = (node: GltfNode): number[] => {
  if (node.matrix !== undefined) {
    const m = node.matrix;
    return [m[0]!, m[4]!, m[8]!, m[12]!, m[1]!, m[5]!, m[9]!, m[13]!, m[2]!, m[6]!, m[10]!, m[14]!, m[3]!, m[7]!, m[11]!, m[15]!];
  }
  const [tx, ty, tz] = (node.translation ?? [0, 0, 0]) as [number, number, number];
  const [x, y, z, w] = (node.rotation ?? [0, 0, 0, 1]) as [number, number, number, number];
  const [sx, sy, sz] = (node.scale ?? [1, 1, 1]) as [number, number, number];
  const rotation = [
    1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 0,
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), 0,
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y), 0,
    0, 0, 0, 1,
  ];
  const scale = [sx, 0, 0, 0, 0, sy, 0, 0, 0, 0, sz, 0, 0, 0, 0, 1];
  const translation = [1, 0, 0, tx, 0, 1, 0, ty, 0, 0, 1, tz, 0, 0, 0, 1];
  return multiply(translation, multiply(rotation, scale));
};

const readGltf = (bytes: Uint8Array): Gltf | null => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 20 || view.getUint32(0, true) !== 0x46546c67) return null;
  let offset = 12;
  while (offset + 8 <= bytes.byteLength) {
    const length = view.getUint32(offset, true);
    const type = view.getUint32(offset + 4, true);
    if (type === 0x4e4f534a) {
      return JSON.parse(new TextDecoder().decode(bytes.subarray(offset + 8, offset + 8 + length))) as Gltf;
    }
    offset += 8 + length;
  }
  return null;
};

export const readGlbBounds = (bytes: Uint8Array): Bounds | null => {
  const gltf = readGltf(bytes);
  if (gltf?.nodes === undefined || gltf.meshes === undefined || gltf.accessors === undefined) return null;
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  let min: [number, number, number] = [Infinity, Infinity, Infinity];
  let max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  const walk = (index: number, parent: readonly number[]): void => {
    const node = gltf.nodes![index];
    if (node === undefined) return;
    const world = multiply(parent, nodeMatrix(node));
    if (node.mesh !== undefined) {
      for (const primitive of gltf.meshes![node.mesh]?.primitives ?? []) {
        const accessor = gltf.accessors![primitive.attributes.POSITION];
        if (accessor?.min === undefined || accessor.max === undefined) continue;
        for (const cx of [accessor.min[0]!, accessor.max[0]!]) {
          for (const cy of [accessor.min[1]!, accessor.max[1]!]) {
            for (const cz of [accessor.min[2]!, accessor.max[2]!]) {
              const point = [
                world[0]! * cx + world[1]! * cy + world[2]! * cz + world[3]!,
                world[4]! * cx + world[5]! * cy + world[6]! * cz + world[7]!,
                world[8]! * cx + world[9]! * cy + world[10]! * cz + world[11]!,
              ] as const;
              for (let axis = 0; axis < 3; axis += 1) {
                min[axis] = Math.min(min[axis]!, point[axis]!);
                max[axis] = Math.max(max[axis]!, point[axis]!);
              }
            }
          }
        }
      }
    }
    for (const child of node.children ?? []) walk(child, world);
  };
  for (const root of gltf.scenes?.[gltf.scene ?? 0]?.nodes ?? []) walk(root, identity);
  if (!Number.isFinite(min[0])) return null;
  return { min, max };
};
