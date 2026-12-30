/**
 * The size rule reads a real measurement, and an unmeasured bound keeps the
 * caster.
 *
 * A mesh that has never been drawn carries an empty bounding box - half extents
 * of zero - so reading `mesh.aabb` reported every unrendered prop as
 * zero-sized. The rule then required `extent > 0` before it would clear
 * anything, which meant it cleared nothing at all at boot, which is when it
 * runs. A crate latch went on casting a shadow that a 0.6 m minimum extent
 * exists to prevent.
 */
import { describe, expect, it } from "vitest";
import { createShadowBudget } from "../../packages/game-runtime/src/visuals/shadow-budget.js";

interface Half {
  x: number;
  y: number;
  z: number;
}

const part = (name: string, half: Half) => ({
  name,
  getPosition: () => ({ x: 0, y: 1, z: 0 }),
  render: {
    castShadows: true,
    meshInstances: [
      {
        // What a never-drawn mesh reports: an empty box.
        mesh: { aabb: { halfExtents: { x: 0, y: 0, z: 0 } } },
        // What the instance reports: a real bound, computed on demand.
        aabb: { halfExtents: half },
      },
    ],
  },
});

const budgetFor = (entities: readonly unknown[]) => {
  const root = {
    forEach: (callback: (node: unknown) => void): void => {
      for (const entity of entities) callback(entity);
    },
  };
  return createShadowBudget({
    root: root as never,
    camera: { getPosition: () => ({ x: 0, y: 0, z: 0 }) } as never,
  });
};

const casts = (entity: { render: { castShadows: boolean } }): boolean => entity.render.castShadows;

describe("the shadow size rule", () => {
  it("clears a caster smaller than the minimum extent, measured from the instance", () => {
    const latch = part("wooden_crate_01_latch", { x: 0.36, y: 0.05, z: 0.2 });
    budgetFor([latch]).update();
    expect(casts(latch)).toBe(false);
  });

  it("keeps a caster that is genuinely larger than the minimum extent", () => {
    const rock = part("rock", { x: 1.4, y: 0.9, z: 1.1 });
    budgetFor([rock]).update();
    expect(casts(rock)).toBe(true);
  });

  it("keeps the caster when nothing can be measured, rather than guessing it away", () => {
    const unmeasured = part("unmeasured", { x: 0, y: 0, z: 0 });
    budgetFor([unmeasured]).update();
    expect(casts(unmeasured)).toBe(true);
  });
});

describe("what the rule publishes about a kept caster", () => {
  it("records the extent and says where it was measured from", () => {
    const rock = part("rock", { x: 1.4, y: 0.9, z: 1.1 });
    budgetFor([rock]).update();
    const published = (globalThis as unknown as { __ECHO_CASTER_MEASURES__?: Record<string, { extent: number; source: string; parent: string }> })
      .__ECHO_CASTER_MEASURES__;
    expect(published?.["rock"]).toEqual({ extent: 1.8, source: "instance", parent: "" });
  });
});
