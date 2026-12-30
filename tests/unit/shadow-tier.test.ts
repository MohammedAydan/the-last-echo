/**
 * A tier stands where its base stands, so it casts what the base casts.
 *
 * The shadow budget decides per entity, once at boot and again when the camera
 * has moved far enough for the answer to change. A tier node is instantiated
 * from a GLB that arrives after boot, so nothing has decided for it, and the
 * switch used to turn casting on for every mesh it owned. That put twenty-seven
 * draws into the spawn shadow pass - a crowbar, a crate latch, a barrel bung, a
 * bucket handle - every one of them under the minimum extent the budget uses to
 * keep exactly those out.
 */
import { describe, expect, it } from "vitest";
import { copyCasters } from "../../packages/game-runtime/src/visuals/shadow-budget.js";

interface Node {
  render?: { castShadows: boolean };
}

const tree = (flags: readonly boolean[]) => {
  const nodes: Node[] = flags.map((castShadows) => ({ render: { castShadows } }));
  return {
    nodes,
    entity: {
      forEach: (callback: (node: unknown) => void): void => {
        for (const node of nodes) callback(node);
      },
    },
  };
};

describe("copying the budget's caster decision to a tier", () => {
  it("turns a tier off when its base does not cast", () => {
    const base = tree([false]);
    const tier = tree([true, true]);
    copyCasters(base.entity as never, tier.entity as never);
    expect(tier.nodes.map((node) => node.render?.castShadows)).toEqual([false, false]);
  });

  it("keeps a tier casting when its base casts", () => {
    const base = tree([true]);
    const tier = tree([false]);
    copyCasters(base.entity as never, tier.entity as never);
    expect(tier.nodes[0]?.render?.castShadows).toBe(true);
  });

  it("reads the whole base, not its first mesh: a multi-part prop that casts in one part casts as a tier", () => {
    const base = tree([false, true, false]);
    const tier = tree([false]);
    copyCasters(base.entity as never, tier.entity as never);
    expect(tier.nodes[0]?.render?.castShadows).toBe(true);
  });

  it("leaves nodes with nothing to render alone", () => {
    const base = tree([true]);
    const tier = { forEach: (callback: (node: unknown) => void): void => callback({}) };
    expect(() => copyCasters(base.entity as never, tier as never)).not.toThrow();
  });
});
