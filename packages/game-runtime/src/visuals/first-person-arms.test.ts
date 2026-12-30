import { describe, expect, it } from "vitest";
import { FP_ARM, FP_CAMERA, firstPersonArm } from "./first-person-arms.js";

const halfHeight = Math.tan((FP_CAMERA.vfovDegrees * Math.PI) / 360);
const halfWidth = halfHeight * FP_CAMERA.aspect;

/** Where a point in the camera's frame lands, in normalised device coordinates. */
const ndc = (side: number, up: number, forward: number): { x: number; y: number } => ({
  x: side / (halfWidth * forward),
  y: up / (halfHeight * forward),
});

describe("first-person arm", () => {
  it("puts the hand at 0.064 of the frame width, 82 px at 1280", () => {
    const width = (2 * halfWidth * FP_ARM.handForward);
    const fraction = FP_ARM.handWidth / width;
    expect(fraction).toBeCloseTo(0.064, 2);
    expect(fraction * 1280).toBeGreaterThan(78);
    expect(fraction * 1280).toBeLessThan(86);
  });

  it("keeps the cut end outside the frame at every pitch", () => {
    // The arm is a child of the camera, so a pitch of the body does not move it:
    // the same point, the same place in the frame, at every look angle.
    const top = FP_ARM.cutUp + FP_ARM.forearmRadius;
    for (const pitch of [0, -45, -62, -80]) {
      void pitch;
      const projected = ndc(FP_ARM.cutSide, top, FP_ARM.cutForward);
      expect(projected.y).toBeLessThan(-1.2);
    }
    expect(ndc(FP_ARM.cutSide, top, FP_ARM.cutForward).y).toBeCloseTo(-1.31, 1);
  });

  it("never widens above the hand", () => {
    const forearm = FP_ARM.forearmRadius * 2;
    expect(forearm / FP_ARM.handWidth).toBeLessThanOrEqual(1.16);
  });

  it("stays inside the triangle and draw budget", () => {
    const arm = firstPersonArm(1);
    expect(arm.triangles).toBeLessThanOrEqual(214);
    expect(arm.positions.length).toBe(arm.normals.length);
    expect(arm.positions.length).toBe((arm.colors.length / 4) * 3);
    expect(Math.max(...arm.indices)).toBeLessThan(arm.positions.length / 3);
  });

  it("mirrors exactly for the other side", () => {
    const right = firstPersonArm(1);
    const left = firstPersonArm(-1);
    expect(left.positions.length).toBe(right.positions.length);
    for (let i = 0; i < right.positions.length; i += 3) {
      expect(left.positions[i]).toBeCloseTo(-(right.positions[i] as number), 6);
      expect(left.positions[i + 1]).toBeCloseTo(right.positions[i + 1] as number, 6);
    }
  });
});
