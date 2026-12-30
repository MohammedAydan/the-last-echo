import { describe, expect, it } from "vitest";
import { shadowPixels } from "./shadow-budget.js";

/** A node with one mesh instance whose world AABB is the given box. */
const node = (min: readonly [number, number, number], max: readonly [number, number, number]) =>
  ({
    render: {
      meshInstances: [
        {
          aabb: {
            getMin: () => ({ x: min[0], y: min[1], z: min[2] }),
            getMax: () => ({ x: max[0], y: max[1], z: max[2] }),
          },
        },
      ],
    },
  }) as never;

const eye = (x: number, z: number) => ({ x, y: 1.8, z });

describe("shadowPixels", () => {
  it("measures the shadow a sandbag throws, not the bag", () => {
    // 0.5 x 0.3 x 0.15 m, standing on the ground, 10 m from the camera.
    const bag = node([-0.25, 0, -0.15], [0.25, 0.15, 0.15]);
    const pixels = shadowPixels(bag, eye(0, 10), 22, 14);
    // 0.15 / tan(22) = 0.37 m of shadow; 667 * 0.37 / 10 = 25 px.
    expect(pixels).not.toBeNull();
    expect(pixels as number).toBeGreaterThan(20);
    expect(pixels as number).toBeLessThan(30);
  });

  it("keeps a tall thin ladder that a min-extent rule would exclude", () => {
    // 0.10 m thick and 3.5 m tall: min extent 0.10 is below any sane floor,
    // and its shadow is 8.6 m long.
    const ladder = node([-0.05, 0, -0.4], [0.05, 3.5, 0.4]);
    const pixels = shadowPixels(ladder, eye(0, 16), 22, 14);
    expect(pixels as number).toBeGreaterThan(300);
  });

  it("drops a pebble at the rim, which is what the rule is for", () => {
    const pebble = node([-0.02, 0, -0.02], [0.02, 0.04, 0.02]);
    const pixels = shadowPixels(pebble, eye(0, 40), 22, 14);
    expect(pixels as number).toBeLessThan(3);
  });

  it("returns null when the geometry cannot be measured, so the caller can fail closed", () => {
    const blind = { render: { meshInstances: [{ aabb: undefined }] } } as never;
    expect(shadowPixels(blind, eye(0, 10), 22, 14)).toBeNull();
    expect(shadowPixels({ render: {} } as never, eye(0, 10), 22, 14)).toBeNull();
  });

  it("grows as the caster is approached, which a fixed threshold cannot express", () => {
    const bag = node([-0.25, 0, -0.15], [0.25, 0.15, 0.15]);
    const near = shadowPixels(bag, eye(0, 10), 22, 14) as number;
    const far = shadowPixels(bag, eye(0, 24), 22, 14) as number;
    expect(near).toBeGreaterThan(far * 2);
  });
});
