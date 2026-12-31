import { describe, expect, it } from "vitest";
import type { Entity } from "playcanvas";
import { VALLEY, bearingOf, displaceFarGround, sectorWeight, valleyDrop } from "./valley.js";

const BOUNDS = { x: 800, z: 120 };

describe("the valley", () => {
  it("never moves the plateau", () => {
    for (const x of [-399, -2.5, 0, 200, 399]) {
      for (const z of [-59, 0, 30, 59]) {
        expect(valleyDrop(x, z, BOUNDS)).toBe(0);
      }
    }
  });

  it("leaves the pyramid side exactly as it was", () => {
    // Khufu 338, Khafre 306, Menkaure 273, out to 1200 m.
    for (const [bearing, distance] of [[338, 884], [306, 804], [273, 911], [330, 1000]] as const) {
      const radians = (bearing * Math.PI) / 180;
      const x = Math.sin(radians) * distance;
      const z = Math.cos(radians) * distance;
      expect(valleyDrop(x, z, BOUNDS)).toBe(0);
    }
  });

  it("is on its way down where the village stands, and at the floor beyond it", () => {
    const radians = (41 * Math.PI) / 180;
    const at = (distance: number): number =>
      valleyDrop(Math.sin(radians) * distance, Math.cos(radians) * distance, BOUNDS);
    // The village's first houses are 250 to 550 m out, so they sit on the slope
    // and not on the floor: 554 m along 041 is 351 m past the rim of a 460 m run.
    expect(at(554)).toBeLessThan(-30);
    expect(at(554)).toBeGreaterThan(-VALLEY.depth);
    expect(at(700)).toBeCloseTo(-VALLEY.depth, 3);
  });

  it("fades in at the edges of the sector instead of cutting", () => {
    expect(sectorWeight(350)).toBe(1);
    expect(sectorWeight(20)).toBe(1);
    expect(sectorWeight(335)).toBe(0);
    expect(sectorWeight(95)).toBe(0);
    // Inside the feather it is neither, and it rises from one to the other.
    const edge = sectorWeight(345);
    expect(edge).toBeGreaterThan(0);
    expect(edge).toBeLessThan(1);
    expect(sectorWeight(344)).toBeLessThan(edge);
  });

  it("is continuous at the rim: no step for the plateau to disagree with", () => {
    for (const z of [60, 60.5, 61]) {
      expect(Math.abs(valleyDrop(0, z, BOUNDS))).toBeLessThan(0.02);
    }
  });

  it("descends without a cliff, at about the five degrees the site has", () => {
    let previous = 0;
    for (let z = 60; z <= 900; z += 5) {
      const drop = valleyDrop(0, z, BOUNDS);
      expect(drop).toBeLessThanOrEqual(previous + 1e-9);
      // No five-metre step of more than a metre and a half: that is a slope
      // under seventeen degrees, against the five the research gives.
      expect(previous - drop).toBeLessThan(1.5);
      previous = drop;
    }
    expect(previous).toBeCloseTo(-VALLEY.depth, 3);
  });

  it("names bearings the way the skyline does", () => {
    expect(bearingOf(0, 1)).toBeCloseTo(0, 6);
    expect(bearingOf(1, 0)).toBeCloseTo(90, 6);
    expect(bearingOf(0, -1)).toBeCloseTo(180, 6);
    expect(bearingOf(-1, 0)).toBeCloseTo(270, 6);
  });
});

describe("a far ground that cannot be cut", () => {
  it("is reported, not thrown for", () => {
    // The CI failure this exists for: `terrain-ring-0` was instantiated with no
    // mesh instance the walk could see, `displaceFarGround` threw, and the whole
    // game stopped booting - every later check in that run then failed on a wait
    // that had nothing to wait for. A ring that cannot be cut is the far ground
    // at the height its file baked, which is a surface; it is not a reason to
    // stop the boot. What the caller must not do is cut the height fields
    // without the mesh, so the ring is named in the answer and the caller skips
    // both together.
    const ring = { name: "terrain-ring-0", forEach: () => undefined } as unknown as Entity;
    const cut = displaceFarGround([ring], [null], BOUNDS);
    expect(cut.rings).toBe(1);
    expect(cut.ringsDisplaced).toBe(0);
    expect(cut.ringsWithoutMesh).toEqual(["terrain-ring-0"]);
  });
});
