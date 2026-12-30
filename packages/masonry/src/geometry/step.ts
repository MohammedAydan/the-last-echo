/**
 * The stair: twelve steps, each its own block, merged into one mesh.
 *
 * The riser is not the spec's 0.22 m. The measured drop from the stair head at
 * +0.019 to the pit floor at -2.57 is 2.589 m, and twelve of 0.22 leaves the
 * flight 0.05 m short of the floor, which is a visible lip and a collider the
 * player trips on. 2.589 / 12 is 0.2157, so the rise is derived and the tread
 * comes from the run the footprint already has: 3.6 m over twelve is 0.30 m.
 *
 * Each step is a solid from the ground up to its own top, not a 0.22 m slab
 * floating at height: the collision world is axis-aligned boxes, and a stack of
 * twelve boxes is twelve boxes to collide with instead of one solid flight to
 * walk up.
 */
import { MeshBuilder, type MeshData, type Vec3 } from "./mesh.js";
import { boxFaces, type BlockSurface } from "./block.js";

export interface StairParams {
  /** Width across the flight, in metres. */
  readonly width: number;
  /** Height of one riser; the placement's measured drop divided by the count. */
  readonly rise: number;
  /** Going of one step, in metres. */
  readonly tread: number;
  readonly count: number;
  /** Which way the flight descends: +1 along +x, -1 along -x. */
  readonly direction?: 1 | -1;
}

/** Each step as a box in the stair's own frame, the top step first. */
export const stairBoxes = (params: StairParams): readonly { min: Vec3; max: Vec3 }[] => {
  const { width, rise, tread, count } = params;
  const direction = params.direction ?? 1;
  const halfWidth = width / 2;
  const boxes: { min: Vec3; max: Vec3 }[] = [];
  for (let index = 0; index < count; index += 1) {
    const near = index * tread * direction;
    const far = (index + 1) * tread * direction;
    const top = (count - index) * rise;
    boxes.push({
      min: [Math.min(near, far), 0, -halfWidth],
      max: [Math.max(near, far), top, halfWidth],
    });
  }
  return boxes;
};

/** The whole flight as one mesh, base at y 0 and the head of the stair at y `drop`. */
export const stairMesh = (params: StairParams, surface: BlockSurface): MeshData => {
  const builder = new MeshBuilder(surface.uvTileM, surface.amplitudeM, [surface.texture]);
  const material = builder.material(surface.texture);
  for (const box of stairBoxes(params)) {
    for (const face of boxFaces(box.min, box.max)) {
      builder.addFace(face, material, surface.tint);
    }
  }
  return builder.build();
};
