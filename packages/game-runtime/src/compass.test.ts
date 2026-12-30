import { describe, expect, it } from "vitest";
import { compassBearing } from "./compass.js";

/** Forward for a yaw in degrees: yaw 0 is -Z, positive yaw turns anticlockwise. */
const forwardFor = (yawDegrees: number): { x: number; z: number } => {
  const yaw = (yawDegrees * Math.PI) / 180;
  return { x: -Math.sin(yaw), z: -Math.cos(yaw) };
};

describe("compassBearing", () => {
  it("reads the four cardinal headings the camera lane wrote down", () => {
    expect(Math.round(compassBearing(forwardFor(0)))).toBe(0);
    expect(Math.round(compassBearing(forwardFor(270)))).toBe(90);
    expect(Math.round(compassBearing(forwardFor(180)))).toBe(180);
    expect(Math.round(compassBearing(forwardFor(90)))).toBe(270);
  });

  it("agrees with (360 - yaw) mod 360 at every ten degrees", () => {
    for (let yaw = 0; yaw < 360; yaw += 10) {
      const expected = (360 - yaw) % 360;
      expect(Math.round(compassBearing(forwardFor(yaw))) % 360).toBe(expected);
    }
  });
});
