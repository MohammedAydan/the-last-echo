/**
 * The pit has one floor.
 *
 * The stair notch used to carry -2.8, which is `pit_main`'s own depth: the
 * bottom of the hole, not the slab a player stands on. The excavation's builder
 * lays that slab at -depth + 0.3, so the notch was a quarter of a metre below the
 * floor it was supposed to land on, the last risers of the flight were drawn
 * under the ground, and anything measuring from the notch was out by 0.30 m in
 * the other direction. Two numbers for one surface, and nothing compared them.
 */
import { describe, expect, it } from "vitest";
import { PIT_STAIR_NOTCH } from "@echo/terrain";
import { floorFor, notchOnto, supportAt, supportContext } from "./index.js";
import { fixture } from "./fixture.js";

const PIT = fixture.structures.find((spec) => spec.id === "pit_main");

describe("the pit's floor", () => {
  it("is the excavation's floor slab, not the depth of the hole", () => {
    expect(PIT).toBeDefined();
    const floor = floorFor(PIT as never);
    expect(floor).not.toBeNull();
    // 0 - 2.8 + 0.3, the builder's own offset.
    expect(floor?.level).toBeCloseTo(-2.5, 6);
  });

  it("is what the notch lands on, to the centimetre", () => {
    const floor = floorFor(PIT as never);
    const notch = notchOnto(floor?.level ?? 0);
    const context = supportContext(fixture.structures as never, fixture.worldBounds);
    const atPit = supportAt(12, 7, context);
    expect(Math.abs(atPit - notch.floor)).toBeLessThan(0.01);
  });

  it("puts the flight's risers under the step height and ends on the floor", () => {
    const floor = floorFor(PIT as never);
    const notch = notchOnto(floor?.level ?? 0);
    expect(notch.riser).toBeGreaterThan(0);
    expect(notch.riser).toBeLessThan(0.35);
    // Six risers from the head to the floor, exactly.
    const risers = Math.round((PIT_STAIR_NOTCH.x1 - PIT_STAIR_NOTCH.x0) / PIT_STAIR_NOTCH.tread) - 1;
    expect(-PIT_STAIR_NOTCH.drop - notch.riser * risers).toBeCloseTo(notch.floor, 6);
  });

  it("no longer draws the notch below the floor the player walks on", () => {
    const context = supportContext(fixture.structures as never, fixture.worldBounds);
    const notch = notchOnto(floorFor(PIT as never)?.level ?? 0);
    // Walk the corridor's centre line: the relief must never go under the pit
    // floor, and it must reach it at the far end of the flight.
    const z = (notch.z0 + notch.z1) / 2;
    let lowest = Infinity;
    for (let x = notch.x0; x <= notch.x1; x += 0.01) lowest = Math.min(lowest, context.relief(x, z));
    expect(lowest).toBeGreaterThan(notch.floor - 0.02);
    expect(Math.abs(context.relief(notch.x1 - 0.01, z) - notch.floor)).toBeLessThan(0.05);
  });
});
