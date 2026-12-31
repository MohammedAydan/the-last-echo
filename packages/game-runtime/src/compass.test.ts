import { describe, expect, it } from "vitest";
import { bearingDigits, compassBearing } from "./compass.js";
import { PYRAMIDS, bearingVector } from "./visuals/skyline.js";

/**
 * Forward for a camera rotation in degrees.
 *
 * PlayCanvas is right-handed with -Z forward, so a camera turned by t about +Y
 * looks along (-sin t, -cos t). With +Z north, that is bearing (t + 180) mod 360:
 * rotation 0 faces south, rotation 180 faces north.
 */
const forwardForRotation = (degrees: number): { x: number; z: number } => {
  const radians = (degrees * Math.PI) / 180;
  return { x: -Math.sin(radians), z: -Math.cos(radians) };
};

describe("compassBearing", () => {
  it("reads the four cardinals the world is built on", () => {
    expect(Math.round(compassBearing(forwardForRotation(180)))).toBe(0);
    expect(Math.round(compassBearing(forwardForRotation(270)))).toBe(90);
    expect(Math.round(compassBearing(forwardForRotation(0)))).toBe(180);
    expect(Math.round(compassBearing(forwardForRotation(90)))).toBe(270);
  });

  it("agrees with (rotation + 180) mod 360 at every ten degrees", () => {
    for (let rotation = 0; rotation < 360; rotation += 10) {
      expect(Math.round(compassBearing(forwardForRotation(rotation))) % 360).toBe((rotation + 180) % 360);
    }
  });

  it("round-trips every pyramid's own bearing", () => {
    // The skyline places each pyramid by bearing and distance. A compass that
    // disagrees with the module that built the skyline is a compass pointing at
    // the wrong horizon, which is exactly the defect: on the spawn frame the HUD
    // read 238 south-west while Khafre stood at 306.
    for (const pyramid of PYRAMIDS) {
      const [x, z] = bearingVector(pyramid.bearing);
      expect(Math.abs(compassBearing({ x, z }) - pyramid.bearing)).toBeLessThan(0.001);
    }
  });

  it("reads the spawn's facing as the pyramid the skyline says it faces", () => {
    // The level's spawn rotationY is 126 and skyline.ts says the spawn faces
    // Khafre. This is the assertion that would have caught the reflection.
    const khafre = PYRAMIDS.find((pyramid) => pyramid.id === "khafre");
    expect(khafre?.bearing).toBe(306);
    expect(Math.abs(compassBearing(forwardForRotation(126)) - 306)).toBeLessThan(0.5);
  });
});

describe("bearingDigits", () => {
  it("never shows a bearing outside 000 to 359", () => {
    // The readout showed "360° شمال" in two frames: the value was right and the
    // way it was shown was wrong. Rounding before the wrap is the fix.
    const cases = [0, 359.4, 359.6, 360, 35.999, -0.1];
    const shown = cases.map((bearing) => bearingDigits(bearing));
    expect(shown).toEqual([0, 359, 0, 0, 36, 0]);
    for (const digits of shown) {
      expect(digits).toBeGreaterThanOrEqual(0);
      expect(digits).toBeLessThan(360);
    }
  });

  it("pads to three digits in the readout, so 000 is not 0", () => {
    expect(String(bearingDigits(0)).padStart(3, "0")).toBe("000");
    expect(String(bearingDigits(359.6)).padStart(3, "0")).toBe("000");
    expect(String(bearingDigits(359.4)).padStart(3, "0")).toBe("359");
    expect(String(bearingDigits(-0.1)).padStart(3, "0")).toBe("000");
  });

  it("wraps every whole degree the same way the compass does", () => {
    for (let bearing = -720; bearing <= 1080; bearing += 7) {
      expect(bearingDigits(bearing)).toBe(((bearing % 360) + 360) % 360);
    }
  });
});
