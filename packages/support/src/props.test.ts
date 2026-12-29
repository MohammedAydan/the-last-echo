import { describe, expect, it } from "vitest";
import { propColliders } from "./index.js";

const volume = (id: string, height: number, width = 0.6, depth = 0.6) => ({
  id,
  min: [0, 0, 0] as const,
  max: [width, height, depth] as const,
});

describe("prop colliders", () => {
  it("blocks what a player cannot step over", () => {
    const colliders = propColliders([volume("crate", 0.9), volume("table", 0.75)]);
    expect(colliders.map((collider) => collider.id)).toEqual(["crate", "table"]);
  });

  it("leaves a sandbag course as a step", () => {
    expect(propColliders([volume("sandbag", 0.2)])).toEqual([]);
  });

  it("ignores a prop too thin to stop a capsule", () => {
    expect(propColliders([volume("post", 2, 0.05, 0.05)])).toEqual([]);
  });

  it("keeps the transform it was given, so the collider is where the mesh is", () => {
    const [collider] = propColliders([{ id: "crate", min: [1, 0.2, -3], max: [1.8, 1.1, -2.6] }]);
    expect(collider?.min).toEqual([1, 0.2, -3]);
    expect(collider?.max).toEqual([1.8, 1.1, -2.6]);
  });
});
