import { describe, expect, it } from "vitest";
import { VILLAGE, villageHouses } from "./village.js";

const bearingOf = (x: number, z: number): number => ((Math.atan2(x, z) * 180) / Math.PI + 360) % 360;

describe("the village", () => {
  it("puts every house in the band the site has", () => {
    const houses = villageHouses();
    expect(houses.length).toBeGreaterThan(30);
    for (const house of houses) {
      const distance = Math.hypot(house.x, house.z);
      expect(distance).toBeGreaterThanOrEqual(VILLAGE.from - 1e-6);
      expect(distance).toBeLessThanOrEqual(VILLAGE.to + 1e-6);
      const offset = Math.abs(((bearingOf(house.x, house.z) - VILLAGE.bearing + 540) % 360) - 180);
      expect(offset).toBeLessThanOrEqual(VILLAGE.spread + 1e-6);
    }
  });

  it("keeps the houses out of each other", () => {
    const houses = villageHouses();
    for (let a = 0; a < houses.length; a += 1) {
      for (let b = a + 1; b < houses.length; b += 1) {
        const first = houses[a] as (typeof houses)[number];
        const second = houses[b] as (typeof houses)[number];
        const apart = Math.hypot(first.x - second.x, first.z - second.z);
        expect(apart).toBeGreaterThan(Math.max(first.width, first.depth) / 2 + Math.max(second.width, second.depth) / 2);
      }
    }
  });

  it("is the same village on every build", () => {
    expect(villageHouses()).toEqual(villageHouses());
    expect(villageHouses()).not.toEqual(villageHouses({ ...VILLAGE, seed: VILLAGE.seed + 1 }));
  });

  it("builds houses the size of houses", () => {
    for (const house of villageHouses()) {
      expect(house.width).toBeGreaterThanOrEqual(4);
      expect(house.width).toBeLessThanOrEqual(9);
      expect(house.depth).toBeGreaterThanOrEqual(4);
      expect(house.depth).toBeLessThanOrEqual(9);
      expect(house.height).toBeGreaterThanOrEqual(3);
      expect(house.height).toBeLessThanOrEqual(6);
    }
  });
});
