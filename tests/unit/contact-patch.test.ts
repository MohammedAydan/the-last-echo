/**
 * The contact patch's numbers, held still.
 *
 * This exists because the whole contact-shadow feature shipped with no test at
 * all: `rg contact tests/` returned nothing while a frame showed props sitting
 * on lit sand. The wiring inside `scene.ts` needs a renderer to check, but the
 * three numbers that decide whether the dark is visible - where it sits, how
 * dark it gets, and how far the dark reaches before it fades - are pure, and
 * those are the ones that drifted.
 *
 * The values below are typed as literals on purpose. If a later change moves
 * them, this test has to be edited with it, and the edit is the moment to ask
 * whether the frames still show a contact.
 */
import { describe, expect, it } from "vitest";
import { ContactPatches, PATCH_LIFT, contactPatchFor } from "../../packages/game-runtime/src/visuals/contact.js";

const SEGMENTS = 20;
const RINGS = 4;

describe("a contact patch's geometry", () => {
  it("sits the lift above the surface it was placed on", () => {
    const patches = new ContactPatches();
    patches.add([1.5, 2.5, -3.25], contactPatchFor(0.2, 0.2));
    const { positions } = patches.vertices;
    const heights = new Set<number>();
    for (let i = 1; i < positions.length; i += 3) heights.add(Number(positions[i]!.toFixed(6)));
    expect([...heights]).toEqual([Number((2.5 + PATCH_LIFT).toFixed(6))]);
    // Four millimetres: under a pixel at any distance a contact is read from,
    // and enough to keep the patch out of the depth fight with the ground it is
    // coplanar with by construction.
    expect(PATCH_LIFT).toBe(0.004);
  });

  it("takes 45% of the light at its darkest, and none of it at the rim", () => {
    const patches = new ContactPatches();
    patches.add([0, 0, 0], contactPatchFor(0.3, 0.3));
    const { colors } = patches.vertices;
    const multipliers: number[] = [];
    for (let i = 0; i < colors.length; i += 4) multipliers.push(Number(colors[i]!.toFixed(4)));
    const darkest = Math.min(...multipliers);
    const lightest = Math.max(...multipliers);
    // 1 - CONTACT_DEPTH. 0.32 was a third off in the middle of the patch only,
    // and the frame read a lit band under every piece.
    expect(darkest).toBeCloseTo(0.55, 4);
    expect(lightest).toBe(1);
    // Alpha stays 1: the multiplier travels in rgb, and a shader reading the
    // alpha channel would draw nothing.
    for (let i = 3; i < colors.length; i += 4) expect(colors[i]).toBe(1);
  });

  it("keeps the whole footprint dark and puts the fade beyond it", () => {
    const patches = new ContactPatches();
    const patch = contactPatchFor(0.2, 0.2);
    patches.add([0, 0, 0], patch);
    const { positions, colors } = patches.vertices;
    // Ring 0 and ring 1 are the flat core; the footprint's corners sit at 0.69
    // of the radius, so both of these rings have to be fully dark.
    for (let ring = 0; ring < 2; ring += 1) {
      for (let segment = 0; segment <= SEGMENTS; segment += 1) {
        const vertex = ring * (SEGMENTS + 1) + segment;
        expect(colors[vertex * 4]).toBeCloseTo(0.55, 4);
        const x = positions[vertex * 3]!;
        const z = positions[vertex * 3 + 2]!;
        const reach = Math.hypot(x / patch.halfWidth, z / patch.halfDepth);
        expect(reach).toBeLessThanOrEqual(0.81);
      }
    }
    // The last ring is the rim: no darkening at all, so a patch has no edge.
    for (let segment = 0; segment <= SEGMENTS; segment += 1) {
      const vertex = (RINGS - 1) * (SEGMENTS + 1) + segment;
      expect(colors[vertex * 4]).toBe(1);
    }
  });

  it("counts one patch per call and one vertex ring per stop", () => {
    const patches = new ContactPatches();
    expect(patches.size).toBe(0);
    patches.add([0, 0, 0], contactPatchFor(0.1, 0.1));
    patches.add([1, 0, 0], contactPatchFor(0.1, 0.1));
    expect(patches.size).toBe(2);
    expect(patches.vertices.positions.length / 3).toBe(2 * RINGS * (SEGMENTS + 1));
  });
});

describe("a patch's size follows the piece", () => {
  it("is 1.45 times the half-width so an ellipse reaches a rectangle's corners", () => {
    const patch = contactPatchFor(0.5, 0.25);
    expect(patch.halfWidth).toBeCloseTo(0.725, 6);
    expect(patch.halfDepth).toBeCloseTo(0.3625, 6);
    expect(patch.strength).toBe(1);
  });

  it("widens and fades as the piece lifts off the ground", () => {
    const grounded = contactPatchFor(0.5, 0.5, 0);
    const lifted = contactPatchFor(0.5, 0.5, 0.2);
    expect(lifted.halfWidth).toBeGreaterThan(grounded.halfWidth);
    expect(lifted.strength).toBeLessThan(grounded.strength);
    // A gap lets light under the piece, so the dark has to give way, not just
    // grow: half a metre of lift leaves the faintest patch that is still drawn.
    expect(contactPatchFor(0.5, 0.5, 0.5).strength).toBeCloseTo(0.3, 6);
  });
});
