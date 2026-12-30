/**
 * A structure's declared size is the size it renders at.
 *
 * `tent_a` and `tent_b` declare 3.0 x 2.6 x 3.0 m and name `prop.tent.bell`,
 * whose own bounds are 4.662 x 3.125 x 4.664 m. Before this the model branch of
 * `buildStructures` placed the model with no scale at all, so the render was 55
 * percent too wide and 56 percent too tall against the data it came from. The
 * tent's collider is 3.098 x 2.6 x 3.07, which already agrees with the level, so
 * the level is not the outlier: the model is scaled to the declared size.
 *
 * The bounds are read from the GLB on disk rather than from the engine, which
 * needs a browser.
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { scaleForDeclaredSize } from "../../packages/game-runtime/src/visuals/structure-size.js";

const root = resolve(import.meta.dirname, "../..");

/** The POSITION bounds of every primitive in a GLB, unioned. */
const glbExtent = (path: string): [number, number, number] => {
  const bytes = readFileSync(path);
  const jsonLength = bytes.readUInt32LE(12);
  const json = JSON.parse(bytes.subarray(20, 20 + jsonLength).toString("utf8")) as {
    meshes: { primitives: { attributes: { POSITION: number } }[] }[];
    accessors: { min: number[]; max: number[] }[];
  };
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const mesh of json.meshes) {
    for (const primitive of mesh.primitives) {
      const accessor = json.accessors[primitive.attributes.POSITION] as { min: number[]; max: number[] };
      for (let axis = 0; axis < 3; axis += 1) {
        min[axis] = Math.min(min[axis] as number, accessor.min[axis] as number);
        max[axis] = Math.max(max[axis] as number, accessor.max[axis] as number);
      }
    }
  }
  return [(max[0] as number) - (min[0] as number), (max[1] as number) - (min[1] as number), (max[2] as number) - (min[2] as number)];
};

describe("the bell tent", () => {
  const declared = [3.0, 2.6, 3.0] as const;
  const model = glbExtent(join(root, "assets/runtime/props/tent_bell.glb"));
  const collider = glbExtent(join(root, "assets/runtime/colliders/tent_bell_collider.glb"));

  it("is not the size the level declares, which is why this exists", () => {
    expect(model[0]).toBeGreaterThan(declared[0] * 1.4);
    expect(model[1]).toBeGreaterThan(declared[1] * 1.1);
  });

  it("has a collider that already matches the declared size", () => {
    // This is what makes the level the source of truth rather than the model:
    // the physics the level ships with is built to 3 m, not to 4.66 m.
    expect(Math.abs((collider[0] as number) - declared[0])).toBeLessThan(0.15);
    expect(Math.abs((collider[1] as number) - declared[1])).toBeLessThan(0.05);
    expect(Math.abs((collider[2] as number) - declared[2])).toBeLessThan(0.15);
  });

  it("renders at the declared size once the scale is applied", () => {
    const scale = scaleForDeclaredSize(model, declared);
    for (let axis = 0; axis < 3; axis += 1) {
      expect((model[axis] as number) * (scale[axis] as number)).toBeCloseTo(declared[axis] as number, 4);
    }
  });
});

describe("scaleForDeclaredSize", () => {
  it("leaves a model that already matches alone", () => {
    expect(scaleForDeclaredSize([3, 2.6, 3], [3, 2.6, 3])).toEqual([1, 1, 1]);
  });

  it("does not divide by a degenerate axis", () => {
    expect(scaleForDeclaredSize([0, 2, 2], [3, 2, 2])).toEqual([1, 1, 1]);
  });
});
