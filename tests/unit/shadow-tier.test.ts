/**
 * A tier stands where its base stands, so it casts what the base casts - part
 * by part.
 *
 * The shadow budget decides per entity, at boot and again when the camera has
 * moved far enough for the answer to change. A tier node is instantiated from a
 * GLB that arrives after boot, so nothing has decided for it, and the switch
 * used to turn casting on for every mesh it owned. That put twenty-seven draws
 * into the spawn shadow pass - a crowbar, a crate latch, a barrel bung, a
 * bucket handle - every one of them under the minimum extent the budget uses to
 * keep exactly those out.
 *
 * The first fix for that asked "does anything under this entity cast" and wrote
 * the answer to every node of the tier. That is the same bug with the sign
 * flipped: a crate's body casts, so its lid and its latch came back as casters
 * every time the tier was switched in, and a capture showed sixteen of them
 * casting in all thirty frames. A fix for one bug that creates another is worth
 * naming, because both versions passed a test.
 *
 * So the rule is per node, by name, and both halves are asserted here: a
 * multi-part prop whose base casts must still cast as a tier, and the parts the
 * budget cleared must stay cleared.
 */
import { describe, expect, it } from "vitest";
import { copyCasters } from "../../packages/game-runtime/src/visuals/shadow-budget.js";

interface Node {
  name?: string;
  render?: { castShadows: boolean };
}

const tree = (nodes: readonly (readonly [string, boolean])[]) => {
  const built: Node[] = nodes.map(([name, castShadows]) => ({ name, render: { castShadows } }));
  return {
    nodes: built,
    entity: {
      forEach: (callback: (node: unknown) => void): void => {
        for (const node of built) callback(node);
      },
    },
  };
};

describe("copying the budget's caster decision to a tier", () => {
  it("turns a tier off when its base does not cast", () => {
    const base = tree([["body", false]]);
    const tier = tree([["body", true]]);
    copyCasters(base.entity as never, tier.entity as never);
    expect(tier.nodes.map((node) => node.render?.castShadows)).toEqual([false]);
  });

  it("keeps a tier casting when its base casts", () => {
    const base = tree([["body", true]]);
    const tier = tree([["body", false]]);
    copyCasters(base.entity as never, tier.entity as never);
    expect(tier.nodes[0]?.render?.castShadows).toBe(true);
  });

  it("keeps a multi-part prop casting as a tier", () => {
    // The case the first version existed for: a prop whose base casts in one
    // part still has to cast when it is drawn as a tier, or a switched-in crate
    // stops casting a shadow and pops.
    const base = tree([
      ["body", true],
      ["lid", false],
      ["latch", false],
    ]);
    const tier = tree([
      ["body", false],
      ["lid", false],
      ["latch", false],
    ]);
    copyCasters(base.entity as never, tier.entity as never);
    expect(tier.nodes[0]?.render?.castShadows).toBe(true);
  });

  it("keeps the small parts of that prop cleared", () => {
    // The half the first version got wrong: the crate's lid and latch are under
    // the budget's floor, and a tier must not hand them a shadow because the
    // body beside them casts.
    const base = tree([
      ["body", true],
      ["lid", false],
      ["latch", false],
    ]);
    const tier = tree([
      ["body", true],
      ["lid", true],
      ["latch", true],
    ]);
    copyCasters(base.entity as never, tier.entity as never);
    expect(tier.nodes.map((node) => node.render?.castShadows)).toEqual([true, false, false]);
  });

  it("falls back to the entity's decision for a node the base does not have", () => {
    // A tier may carry a node the base does not. It has no decision of its own,
    // and the safe direction is the entity's: a tier that appears where its base
    // casts should cast.
    const base = tree([
      ["body", true],
      ["lid", false],
    ]);
    const tier = tree([
      ["body", true],
      ["lid", true],
      ["seam-only-in-the-tier", false],
    ]);
    copyCasters(base.entity as never, tier.entity as never);
    expect(tier.nodes[2]?.render?.castShadows).toBe(true);
  });

  it("leaves nodes with nothing to render alone", () => {
    const base = tree([["body", true]]);
    const tier = { forEach: (callback: (node: unknown) => void): void => callback({}) };
    expect(() => copyCasters(base.entity as never, tier as never)).not.toThrow();
  });
});
