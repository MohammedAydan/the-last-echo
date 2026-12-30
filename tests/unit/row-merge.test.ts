/**
 * When a row of bags stops being eighty-six objects and becomes one.
 *
 * There is no level-of-detail argument here: the bags are 350 triangles and
 * tierless, so a merged row built from the same mesh deviates by nothing and a
 * silhouette law applied to zero deviation says "switch immediately". What
 * actually decides the distance is the contact shadow. A bag's shadow is about
 * ten centimetres across; once that is under three pixels the gaps between bags
 * and the shadows in them are gone from the image, and the individual bags are
 * paying for detail nobody can see.
 *
 * These tests hold the derivation, the nearest-bag rule and the hysteresis band,
 * because the switch is the only part of the merge that runs every frame.
 */
import { describe, expect, it } from "vitest";
import {
  BAG_SHADOW_METRES,
  HYSTERESIS,
  MIN_SHADOW_PIXELS,
  PIXELS_PER_METRE,
  ROW_MERGE_DISTANCE,
  createRowSwitch,
  nearestDistance,
  suppressRowCasters,
  useMergedRow,
} from "../../packages/game-runtime/src/visuals/row-merge.js";

const at = (x: number, y: number, z: number) => ({ x, y, z });

describe("the row merge distance", () => {
  it("is the distance where a bag's contact shadow drops under three pixels", () => {
    expect(ROW_MERGE_DISTANCE).toBeCloseTo((PIXELS_PER_METRE * BAG_SHADOW_METRES) / MIN_SHADOW_PIXELS, 6);
    expect(ROW_MERGE_DISTANCE).toBeGreaterThan(20);
    expect(ROW_MERGE_DISTANCE).toBeLessThan(25);
  });

  it("agrees with the projection at that distance", () => {
    const shadowPixels = (PIXELS_PER_METRE * BAG_SHADOW_METRES) / ROW_MERGE_DISTANCE;
    expect(shadowPixels).toBeCloseTo(MIN_SHADOW_PIXELS, 6);
  });
});

describe("nearestDistance", () => {
  it("measures the nearest bag, not the middle of the row", () => {
    const pivots = [at(0, 0, -5), at(0, 0, -50), at(0, 0, -95)];
    expect(nearestDistance(at(0, 0, 0), pivots)).toBeCloseTo(5, 6);
  });

  it("measures to the bag's surface when it is given a radius", () => {
    expect(nearestDistance(at(0, 0, 0), [at(0, 0, -5)], 0.25)).toBeCloseTo(4.75, 6);
  });

  it("never goes negative, however close the camera is", () => {
    expect(nearestDistance(at(0, 0, 0), [at(0, 0, -0.1)], 0.5)).toBe(0);
  });

  it("is infinite with no bags, so an empty row never merges", () => {
    expect(nearestDistance(at(0, 0, 0), [])).toBe(Number.POSITIVE_INFINITY);
  });
});

describe("useMergedRow", () => {
  it("merges only past the distance, and comes back only inside the band", () => {
    expect(useMergedRow(10, 22, false)).toBe(false);
    expect(useMergedRow(23, 22, false)).toBe(true);
    // Between 0.85 d and d it stays merged: the band that stops a camera resting
    // on the threshold from swapping every frame.
    expect(useMergedRow(20, 22, true)).toBe(true);
    expect(useMergedRow(18.6, 22, true)).toBe(false);
    expect(18.7 / 22).toBeCloseTo(HYSTERESIS, 2);
  });

  it("treats a zero distance as always merged rather than never", () => {
    expect(useMergedRow(0, 0, false)).toBe(true);
  });
});

describe("the row switch", () => {
  const make = () => {
    const state = { near: true, merged: false, calls: [] as string[] };
    return {
      state,
      forms: {
        setNearVisible(visible: boolean) {
          state.near = visible;
          state.calls.push(`near:${String(visible)}`);
        },
        setMergedVisible(visible: boolean) {
          state.merged = visible;
          state.calls.push(`merged:${String(visible)}`);
        },
      },
    };
  };

  it("starts with the bags drawn and the merged row hidden", () => {
    const { state, forms } = make();
    createRowSwitch(forms, [at(0, 0, 0)]);
    expect(state.near).toBe(true);
    expect(state.merged).toBe(false);
  });

  it("swaps both forms together, never leaving neither or both", () => {
    const { state, forms } = make();
    const row = createRowSwitch(forms, [at(0, 0, 0)], 22);
    row.update(at(0, 0, -30));
    expect([state.near, state.merged]).toEqual([false, true]);
    row.update(at(0, 0, -5));
    expect([state.near, state.merged]).toEqual([true, false]);
  });

  it("only touches the scene when the answer changes", () => {
    const { state, forms } = make();
    const row = createRowSwitch(forms, [at(0, 0, 0)], 22);
    state.calls.length = 0;
    for (const z of [-1, -5, -10, -15, -21]) row.update(at(0, 0, z));
    expect(state.calls).toEqual([]);
  });

  it("switches on the nearest bag, so a row reaching the camera stays near", () => {
    const { forms } = make();
    const row = createRowSwitch(forms, [at(0, 0, -2), at(0, 0, -60)], 22);
    expect(row.update(at(0, 0, 0))).toBe(false);
  });
});

/**
 * The welded row has to cast what the row it replaces casts, and the row it
 * replaces casts nothing: a 0.15 m bag is under the shadow budget's 0.6 m size
 * rule, so the eighty-six bags are eighty-six forward draws and no shadow draw.
 *
 * `mergeStaticGroup` copies `castShadows` from the instance it took the geometry
 * from, and that flag is read before the shadow budget runs, so a weld built
 * without an explicit suppression comes out casting a shadow the individual row
 * never had.
 */
describe("the welded row's casters", () => {
  interface FakeNode {
    render?: { castShadows: boolean; meshInstances: { castShadows: boolean }[] };
  }

  const group = (nodes: readonly FakeNode[]) => ({
    forEach: (callback: (node: unknown) => void): void => {
      for (const node of nodes) callback(node);
    },
  });

  it("clears a component flag the merge copied from its source", () => {
    const node: FakeNode = { render: { castShadows: true, meshInstances: [{ castShadows: true }] } };
    expect(suppressRowCasters(group([node]) as never)).toBe(2);
    expect(node.render?.castShadows).toBe(false);
    expect(node.render?.meshInstances[0]?.castShadows).toBe(false);
  });

  it("leaves a row that already casts nothing alone, and counts zero", () => {
    const node: FakeNode = { render: { castShadows: false, meshInstances: [{ castShadows: false }] } };
    expect(suppressRowCasters(group([node]) as never)).toBe(0);
  });

  it("reaches every node in the group, not just the first", () => {
    const nodes: FakeNode[] = [
      { render: { castShadows: false, meshInstances: [{ castShadows: true }] } },
      { render: { castShadows: true, meshInstances: [{ castShadows: true }, { castShadows: false }] } },
    ];
    expect(suppressRowCasters(group(nodes) as never)).toBe(3);
    const flags = nodes.flatMap((node) => [
      node.render?.castShadows,
      ...(node.render?.meshInstances ?? []).map((instance) => instance.castShadows),
    ]);
    expect(flags).toEqual([false, false, false, false, false]);
  });
});
