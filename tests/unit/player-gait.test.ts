/**
 * The walk cycle and the step clock.
 *
 * These assert the two things a person cannot check by looking at one frame: that
 * the planted foot stays on the ground through the whole stance, and that the
 * figure's pose does not jump on the frame a foot lands.
 */
import { describe, expect, it } from "vitest";
import { CollisionWorld, PlayerController } from "@echo/gameplay";
import { handSurface, loft, mergeSurfaces, triangleCount } from "../../packages/game-runtime/src/visuals/loft.js";
import {
  CROUCH,
  FIRST_PERSON_REST,
  FIXED_STEP_SECONDS,
  LEG_LENGTH,
  MAX_STEPS,
  SHIN_LENGTH,
  THIGH_LENGTH,
  gaitPose,
  planSteps,
  firstPersonArms,
  wristOffset,
} from "@echo/gameplay";
import type { GaitState } from "@echo/gameplay";

const walking = (over: Partial<GaitState> = {}): GaitState => ({
  phase: 0,
  planted: "left",
  speed: 2.6,
  stance: "stand",
  jogging: false,
  idleSeconds: 0,
  ...over,
});

/**
 * Height of the sole above the ground, from the pose the rig would apply.
 *
 * The hip sits at `HIP_Y` above the root and the boot adds `BOOT_DROP` below the
 * ankle, so a figure standing straight has its sole at zero. These are the rig's
 * numbers, repeated here because a test that imported the renderer would need a
 * graphics device to run.
 */
const HIP_Y = 0.98;
const BOOT_DROP = 0.12;
const soleHeight = (thigh: number, knee: number, pelvisY: number): number =>
  HIP_Y + pelvisY - (THIGH_LENGTH * Math.cos(thigh) + SHIN_LENGTH * Math.cos(thigh - knee)) - BOOT_DROP;

describe("planSteps", () => {
  it("spends a whole frame's elapsed time, however long the frame was", () => {
    // The capture harness draws at about 1 fps. One frame of two seconds is two
    // seconds of walking, not the first tenth of one.
    const plan = planSteps(0, 2);
    expect(plan.steps).toBe(120);
    expect(plan.dropped).toBe(0);
  });

  it("takes one step for a 60 fps frame", () => {
    expect(planSteps(0, 1 / 60).steps).toBe(1);
  });

  it("carries the remainder into the next frame instead of losing it", () => {
    let accumulated = 0;
    let total = 0;
    for (let frame = 0; frame < 144; frame += 1) {
      const plan = planSteps(accumulated, 1 / 144);
      accumulated = plan.remaining;
      total += plan.steps;
    }
    // One second at 144 fps is sixty steps, to within a step.
    expect(Math.abs(total - 60)).toBeLessThanOrEqual(1);
  });

  it("caps catch-up so a stalled tab cannot move the player through a wall", () => {
    const plan = planSteps(0, 30);
    expect(plan.steps).toBe(MAX_STEPS);
    expect(plan.dropped).toBeGreaterThan(0);
  });

  it("ignores a clock that goes backwards", () => {
    expect(planSteps(0.5, -1).steps).toBe(30);
    expect(planSteps(0, Number.NaN).steps).toBe(0);
  });
});

describe("gaitPose", () => {
  it("starts a step with the planting foot forward and the other behind", () => {
    const pose = gaitPose(walking({ phase: 0, planted: "left" }));
    expect(pose.leftThigh).toBeGreaterThan(0.1);
    expect(pose.rightThigh).toBeLessThan(-0.1);
  });

  it("swaps the legs when the next foot plants", () => {
    const pose = gaitPose(walking({ phase: 0, planted: "right" }));
    expect(pose.rightThigh).toBeGreaterThan(0.1);
    expect(pose.leftThigh).toBeLessThan(-0.1);
  });

  it("does not jump on the frame a foot lands", () => {
    const before = gaitPose(walking({ phase: 0.999, planted: "left" }));
    const after = gaitPose(walking({ phase: 0.001, planted: "right" }));
    for (const joint of ["leftThigh", "rightThigh", "leftKnee", "rightKnee", "leftAnkle", "rightAnkle"] as const) {
      expect(Math.abs(before[joint] - after[joint])).toBeLessThan(0.05);
    }
  });

  it("keeps the supporting foot on the ground through the whole stance", () => {
    for (let phase = 0; phase < 0.5; phase += 0.02) {
      const pose = gaitPose(walking({ phase, planted: "left" }));
      const left = soleHeight(pose.leftThigh, pose.leftKnee, pose.pelvisY);
      const right = soleHeight(pose.rightThigh, pose.rightKnee, pose.pelvisY);
      // The leg carrying the weight is the one the pelvis height came from, so
      // its sole is on the ground by construction.
      expect(Math.min(Math.abs(left), Math.abs(right))).toBeLessThan(0.01);
      // And nothing ever goes through the sand.
      expect(Math.min(left, right)).toBeGreaterThan(-0.005);
    }
  });

  it("never puts a boot through the ground, and never lets both feet float", () => {
    // One pelvis height cannot hold two feet down unless both legs are the same
    // length at that instant, and during double support they are not: the rear
    // leg is longer than the front one, which is why a real rear foot lifts its
    // heel and rolls over its toe. This rig has no toe joint, so the choice is
    // between a rear boot sunk into the sand and a rear boot lifted a few
    // centimetres. Lifting is the honest one: a raised heel is what a walk looks
    // like at that instant, a boot under the ground is a bug.
    for (let phase = 0; phase < 1; phase += 0.02) {
      const pose = gaitPose(walking({ phase, planted: "left" }));
      const left = soleHeight(pose.leftThigh, pose.leftKnee, pose.pelvisY);
      const right = soleHeight(pose.rightThigh, pose.rightKnee, pose.pelvisY);
      expect(Math.min(left, right)).toBeGreaterThan(-0.005);
      expect(Math.min(Math.abs(left), Math.abs(right))).toBeLessThan(0.01);
      expect(Math.min(left, right)).toBeLessThan(0.04);
    }
  });

  it("lifts the swinging foot clear of the ground", () => {
    // Measured across the swing, not at one phase: the last fifth of a swing is
    // the foot coming back down to plant, so it is *supposed* to be near the
    // ground there.
    let best = 0;
    for (let phase = 0.55; phase < 0.95; phase += 0.01) {
      const pose = gaitPose(walking({ phase, planted: "left" }));
      best = Math.max(best, soleHeight(pose.rightThigh, pose.rightKnee, pose.pelvisY));
    }
    expect(best).toBeGreaterThan(0.06);
  });

  it("stands at Adam's height when still", () => {
    const pose = gaitPose(walking({ speed: 0, phase: 0 }));
    expect(Math.abs(pose.pelvisY)).toBeLessThan(0.02);
    expect(Math.abs(soleHeight(pose.leftThigh, pose.leftKnee, pose.pelvisY))).toBeLessThan(0.02);
  });

  it("drops the pelvis by exactly the amount the crouch lowers the eye", () => {
    // The controller's crouch is EYE_HEIGHT_CROUCH 1.05 against 1.70 standing, so
    // the eye drops 0.65 m. The pelvis has to drop the same 0.65, or a
    // third-person camera sits below the figure's own head.
    const pose = gaitPose(walking({ speed: 0, stance: "crouch" }));
    expect(Math.abs(pose.pelvisY + 0.65)).toBeLessThan(0.02);
  });

  it("squats without lifting its feet when crouched", () => {
    const pose = gaitPose(walking({ speed: 0, stance: "crouch" }));
    // The pelvis drops by exactly the amount the folded leg is shorter.
    const folded =
      THIGH_LENGTH * Math.cos(CROUCH.thigh) + SHIN_LENGTH * Math.cos(CROUCH.thigh - CROUCH.knee);
    expect(pose.pelvisY).toBeLessThan(-0.3);
    expect(Math.abs(pose.pelvisY + (LEG_LENGTH - folded))).toBeLessThan(0.02);
    expect(Math.abs(soleHeight(pose.leftThigh, pose.leftKnee, pose.pelvisY))).toBeLessThan(0.05);
  });

  it("keeps every joint inside a range a human can hold", () => {
    for (let phase = 0; phase < 1; phase += 0.05) {
      const pose = gaitPose(walking({ phase, speed: 4.4, jogging: true }));
      expect(Math.abs(pose.leftKnee)).toBeLessThan(Math.PI / 2);
      expect(Math.abs(pose.leftThigh)).toBeLessThan(Math.PI / 3);
      expect(Math.abs(pose.leftAnkle)).toBeLessThan(0.7);
      expect(Math.abs(pose.leftElbow)).toBeLessThan(1.2);
    }
  });

  it("breathes when it is standing still", () => {
    const a = gaitPose(walking({ speed: 0, idleSeconds: 0 }));
    const b = gaitPose(walking({ speed: 0, idleSeconds: 1.1 }));
    expect(Math.abs(a.torsoLean - b.torsoLean)).toBeGreaterThan(0.001);
  });
});

describe("PlayerController halt", () => {
  const controller = (): PlayerController =>
    new PlayerController({ world: new CollisionWorld([], () => 0), spawn: [0, 0, 0] });

  it("emits the footfall that ends a walk, once, with the surface under it", () => {
    const player = controller();
    const walk = { forward: 1, strafe: 0, jog: false, crouch: false, lookX: 0, lookY: 0 };
    const still = { ...walk, forward: 0 };
    for (let step = 0; step < 120; step += 1) player.update(1 / 60, walk);
    expect(player.drainHalt()).toBeNull();
    for (let step = 0; step < 40; step += 1) player.update(1 / 60, still);
    const halt = player.drainHalt();
    expect(halt).not.toBeNull();
    expect(halt?.surface).toBe("sand");
    expect(halt?.eventId).toBe("audio.step.sand_stop");
    // Read once: the same halt must not fire again on the next frame.
    expect(player.drainHalt()).toBeNull();
  });

  it("does not emit a halt for a player that never moved", () => {
    const player = controller();
    for (let step = 0; step < 60; step += 1) {
      player.update(1 / 60, { forward: 0, strafe: 0, jog: false, crouch: false, lookX: 0, lookY: 0 });
    }
    expect(player.drainHalt()).toBeNull();
  });
});

describe("first-person arms", () => {
  // The shipped camera: eye 1.70 m above the feet, 68 degree vertical field, so
  // the bottom of the view is 34 degrees below the eye.
  const EYE = 1.7;
  const SHOULDER_Y = 1.47;
  const HALF_FOV_DEGREES = 34;

  const restAngle = (): number => {
    const { down, forward } = wristOffset(FIRST_PERSON_REST.shoulder, FIRST_PERSON_REST.elbow);
    const belowEye = EYE - (SHOULDER_Y - down);
    return (Math.atan2(belowEye, forward) * 180) / Math.PI;
  };

  it("keeps the hands out of frame when the player looks level", () => {
    // A person walking with empty hands does not hold them in front of their
    // face. The pose that was there before was chosen to be visible, which is
    // why it read as holding your hands up.
    expect(restAngle()).toBeGreaterThan(HALF_FOV_DEGREES + 20);
  });

  it("brings them into view when the player looks down", () => {
    // Looking down 45 degrees, the cone spans 11 to 79 degrees below level.
    const pitchDown = 45;
    expect(restAngle() - pitchDown).toBeLessThan(HALF_FOV_DEGREES);
  });

  it("hangs the arms, rather than holding them up", () => {
    const { down, forward } = wristOffset(FIRST_PERSON_REST.shoulder, FIRST_PERSON_REST.elbow);
    // The wrist is nearer the ground than it is in front of the body: an arm
    // that hangs, not an arm that reaches.
    expect(down).toBeGreaterThan(forward * 2);
  });

  it("keeps the walk's swing, so the arms are not pinned", () => {
    const still = firstPersonArms(gaitPose(walking({ speed: 0 })));
    const mid = firstPersonArms(gaitPose(walking({ phase: 0.25, speed: 2.6 })));
    expect(Math.abs(mid.leftShoulder - still.leftShoulder)).toBeGreaterThan(0.01);
    // And the swing stays small: a full third-person swing sweeps the frame.
    expect(Math.abs(mid.leftShoulder - FIRST_PERSON_REST.shoulder)).toBeLessThan(0.25);
  });

  it("leaves the legs and torso of the pose alone", () => {
    const base = gaitPose(walking({ phase: 0.3 }));
    const held = firstPersonArms(base);
    expect(held.leftThigh).toBe(base.leftThigh);
    expect(held.pelvisY).toBe(base.pelvisY);
  });
});

describe("FIXED_STEP_SECONDS", () => {
  it("is a sixtieth of a second", () => {
    expect(FIXED_STEP_SECONDS).toBeCloseTo(1 / 60, 6);
  });
});

describe("loft", () => {
  const rings = [
    { y: 0, rx: 0.1, rz: 0.08 },
    { y: 0.2, rx: 0.14, rz: 0.11 },
    { y: 0.4, rx: 0.09, rz: 0.07 },
  ];
  const surface = loft(rings, 16);

  it("produces a closed tube of triangles with no NaN", () => {
    expect(surface.positions.length).toBeGreaterThan(0);
    expect(surface.positions.length % 3).toBe(0);
    expect(surface.normals.length).toBe(surface.positions.length);
    expect(surface.uvs.length).toBe((surface.positions.length / 3) * 2);
    expect(surface.indices.length % 3).toBe(0);
    expect(surface.positions.some((value) => !Number.isFinite(value))).toBe(false);
  });

  it("keeps every index inside the vertex array", () => {
    const vertices = surface.positions.length / 3;
    for (const index of surface.indices) {
      expect(index).toBeGreaterThanOrEqual(0);
      expect(index).toBeLessThan(vertices);
    }
  });

  it("points every normal outwards and at unit length", () => {
    // An inside-out limb renders black, which is exactly the failure a test can
    // catch and a single frame cannot explain.
    for (let vertex = 0; vertex < surface.positions.length / 3; vertex += 1) {
      const x = surface.positions[vertex * 3] as number;
      const z = surface.positions[vertex * 3 + 2] as number;
      const nx = surface.normals[vertex * 3] as number;
      const ny = surface.normals[vertex * 3 + 1] as number;
      const nz = surface.normals[vertex * 3 + 2] as number;
      expect(Math.abs(Math.hypot(nx, ny, nz) - 1)).toBeLessThan(1e-6);
      // The caps point along Y and have no radial component; the sides point away
      // from the axis.
      if (Math.abs(x) + Math.abs(z) > 1e-6) expect(nx * x + nz * z).toBeGreaterThanOrEqual(0);
    }
  });

  it("winds its triangles outwards, which is what decides whether a limb is black", () => {
    // The one failure a frame would show first and the normals cannot catch: a
    // back-face-culled limb with correct normals renders as nothing at all. The
    // signed volume of a closed surface is positive when the triangles wind
    // counter-clockwise seen from outside, which is the front face in WebGL.
    let volume = 0;
    for (let index = 0; index < surface.indices.length; index += 3) {
      const a = surface.indices[index] as number;
      const b = surface.indices[index + 1] as number;
      const c = surface.indices[index + 2] as number;
      const at = (vertex: number): number[] => [
        surface.positions[vertex * 3] as number,
        surface.positions[vertex * 3 + 1] as number,
        surface.positions[vertex * 3 + 2] as number,
      ];
      const [ax, ay, az] = at(a);
      const [bx, by, bz] = at(b);
      const [cx, cy, cz] = at(c);
      volume += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
    }
    // Positive, and the right order of magnitude for a 0.2 m tall tube of about
    // 0.1 m radius: 1.3e-2 m3.
    expect(volume).toBeGreaterThan(0.005);
    expect(volume).toBeLessThan(0.05);
  });

  it("honours an arc, so the jacket can be open at the front", () => {
    const open = loft(rings, 12, { arc: [-1, 1], capTop: false, capBottom: false });
    const closed = loft(rings, 12);
    const widest = (surface: typeof closed): number => {
      let max = 0;
      for (let vertex = 0; vertex < surface.positions.length / 3; vertex += 1) {
        max = Math.max(max, Math.abs(surface.positions[vertex * 3 + 2] as number));
      }
      return max;
    };
    // A one-radian arc either side of the front reaches less far round the body
    // than a full turn: that gap is the opening of the jacket.
    expect(widest(open)).toBeLessThan(widest(closed));
  });
});

describe("mergeSurfaces", () => {
  it("offsets every index so the parts stay where they were built", () => {
    const a = loft([{ y: 0, rx: 0.1, rz: 0.1 }, { y: 0.2, rx: 0.1, rz: 0.1 }], 8);
    const b = loft([{ y: 1, rx: 0.05, rz: 0.05 }, { y: 1.1, rx: 0.05, rz: 0.05 }], 8);
    const merged = mergeSurfaces([a, b]);
    expect(merged.positions.length).toBe(a.positions.length + b.positions.length);
    expect(triangleCount(merged)).toBe(triangleCount(a) + triangleCount(b));
    const vertices = merged.positions.length / 3;
    for (const index of merged.indices) expect(index).toBeLessThan(vertices);
    // The second part's first vertex is still at y = 1: nothing was moved.
    const start = a.positions.length;
    expect(merged.positions[start + 1]).toBeCloseTo(1, 5);
  });
});

describe("handSurface", () => {
  const hand = handSurface(-0.26, 1);

  it("is one mesh, and stays inside the triangle budget a hand is worth", () => {
    // 88 triangles was one tapered tube; 278 is a palm, four fingers and a thumb.
    // The budget is the point: a hand 45 cm from the camera does not get to cost
    // a thousand.
    expect(triangleCount(hand)).toBeGreaterThan(200);
    expect(triangleCount(hand)).toBeLessThan(320);
  });

  it("has a thumb that breaks the outline, which is what a cylinder cannot do", () => {
    let widest = 0;
    for (let vertex = 0; vertex < hand.positions.length / 3; vertex += 1) {
      widest = Math.max(widest, Math.abs(hand.positions[vertex * 3] as number));
    }
    // The palm is 0.043 wide; the thumb reaches past it.
    expect(widest).toBeGreaterThan(0.055);
  });

  it("puts the thumb on the edge it is told, so the two hands mirror", () => {
    const left = handSurface(-0.26, 1);
    const right = handSurface(-0.26, -1);
    const extreme = (surface: typeof left): number => {
      let best = 0;
      for (let vertex = 0; vertex < surface.positions.length / 3; vertex += 1) {
        const x = surface.positions[vertex * 3] as number;
        if (Math.abs(x) > Math.abs(best)) best = x;
      }
      return best;
    };
    expect(extreme(left)).toBeGreaterThan(0);
    expect(extreme(right)).toBeLessThan(0);
  });
});
