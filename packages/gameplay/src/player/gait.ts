/**
 * Walk cycle: the shape of a stride, as numbers.
 *
 * Pure functions only, for the same reason `movement.ts` is pure: the figure
 * that walks on screen and the tests that assert the walk both read this file,
 * so "the feet land on the footsteps" is a property that can be checked rather
 * than something a person has to look at and judge.
 *
 * Phase convention: `phase` runs 0..1 per **step**, and phase 0 is the instant a
 * foot plants. The controller advances phase with the same accumulator that
 * fires the footstep events, so a plant and a footstep are the same instant by
 * construction, not by tuning.
 *
 * Angle convention (all radians, all about the joint's local X axis):
 * - `thigh`, `shoulder`, `elbow`: positive swings the limb **forward** (-Z).
 * - `knee`: positive is **flexion** (shin back). The rig applies it negated.
 * - `ankle`: positive lifts the **toe**.
 * - `torsoLean`: positive leans forward. `torsoTwist`: positive turns the left
 *   shoulder forward. `pelvisRoll`: positive raises the right hip.
 *
 * Sign conventions are stated here because a rig and a pose function that
 * disagree about which way is forward produce a figure that walks backwards and
 * looks, at a glance, like a rig that works.
 */
import type { Stance } from "./movement.js";

export type Foot = "left" | "right";

export interface GaitState {
  /** 0..1 within the current step. 0 is a foot plant. */
  readonly phase: number;
  /** Which foot is planting at phase 0 of this step. */
  readonly planted: Foot;
  /** Horizontal speed in metres per second, as the controller measures it. */
  readonly speed: number;
  readonly stance: Stance;
  readonly jogging: boolean;
  /** Seconds since the last footstep, used to settle into an idle sway. */
  readonly idleSeconds: number;
}

export interface JointPose {
  readonly pelvisY: number;
  readonly pelvisRoll: number;
  readonly torsoLean: number;
  readonly torsoTwist: number;
  readonly headPitch: number;
  readonly leftThigh: number;
  readonly leftKnee: number;
  readonly leftAnkle: number;
  readonly rightThigh: number;
  readonly rightKnee: number;
  readonly rightAnkle: number;
  readonly leftShoulder: number;
  readonly leftElbow: number;
  readonly rightShoulder: number;
  readonly rightElbow: number;
}

/**
 * Fraction of the step a foot is on the ground. Walking has a double-support
 * phase (both feet down for a moment); a jog does not, which is why it drops
 * below 0.5.
 */
export const STANCE_DUTY = { walk: 0.62, jog: 0.42 } as const;

/** Peak thigh swing. The walk value is what a 0.78 m stride needs to not skate. */
export const THIGH_SWING = { walk: 0.34, jog: 0.52 } as const;
export const KNEE_SWING = { walk: 1.05, jog: 1.35 } as const;
export const KNEE_CONTACT = { walk: 0.16, jog: 0.34 } as const;
export const ARM_SWING = { walk: 0.28, jog: 0.44 } as const;
export const ELBOW_BASE = { walk: 0.26, jog: 0.62 } as const;
export const THIGH_LENGTH = 0.44;
export const SHIN_LENGTH = 0.42;
/** Thigh plus shin: the leg that carries the pelvis, in metres. */
export const LEG_LENGTH = THIGH_LENGTH + SHIN_LENGTH;

/**
 * The squat.
 *
 * These are not free numbers: they are solved backwards from the controller's
 * own crouch. `EYE_HEIGHT_CROUCH` is 1.05 m against a 1.70 m stand, so the eye
 * drops 0.65 m, and the pelvis has to drop by the same 0.65 for the figure and
 * the camera to be describing the same crouch. With a 0.44 m thigh and a 0.42 m
 * shin that puts the hip 0.21 m above the ankle, which is a full squat: the
 * thighs near horizontal and the knees folded to about 150 degrees. It was
 * 1.05 / 1.9 before, a drop of 0.36, which left the third-person camera 0.29 m
 * below the figure's own head.
 */
export const CROUCH = { thigh: 1.54, knee: 2.62, ankle: 0.5 } as const;

/**
 * Where the arms hang when the game is first person and the player is carrying
 * nothing.
 *
 * The previous pose held the hands at chest height, 0.45 m in front of the eye
 * and 0.25 m below it, to get them inside the view cone. It worked, and it read
 * as holding your hands up: palms toward the camera, fingers splayed, and the
 * two arms filling the bottom 42 percent of the frame. **A pose chosen to be
 * visible is a pose chosen to be wrong**, because a person walking across a
 * desert with empty hands does not hold them in front of their face.
 *
 * So these angles are the relaxed ones and the hands are out of frame when the
 * player looks level, which is what looking level means:
 *
 * | joint | angle | what it gives |
 * |---|---|---|
 * | shoulder | 12.6 deg forward | the arm hangs, just ahead of the body |
 * | elbow | 17 deg flexion | the soft bend a standing person's arm has |
 * | wrist | 0.54 m below the shoulder | 0.77 m below the eye, 0.20 m forward |
 *
 * At 75 degrees below the eye the hands are well outside the 34 degree cone, so
 * they are not on screen at level gaze — and they enter it as soon as the player
 * looks down, which is the gesture that means "what am I standing on". The arms
 * also swing with the walk, at 60 percent of the third-person amplitude, so they
 * are alive at the edge of the frame rather than frozen.
 *
 * This is the honest reading of the geometry: with the eye at 1.70 m, a hand
 * within 34 degrees of level is at least chest high, and a hand at chest height
 * with nothing in it is a hand held up. The alternative — hands in frame while
 * walking — needs something in them, which is the recorder, and that is a
 * different job with a different pose.
 */
export const FIRST_PERSON_REST = { shoulder: 0.22, elbow: 0.3 } as const;

/** How much of the walk's arm swing survives in first person. */
export const FIRST_PERSON_SWING = 0.6;

/** The upper arm and forearm lengths the hold is solved from, in metres. */
export const UPPER_ARM = 0.32;
export const FOREARM = 0.26;

/** Where the wrist ends up for a shoulder and elbow angle, relative to the shoulder joint. */
export const wristOffset = (shoulder: number, elbow: number): { down: number; forward: number } => ({
  // A limb hanging down is -Y; a positive rotation about X swings it forward to -Z.
  down: UPPER_ARM * Math.cos(shoulder) + FOREARM * Math.cos(shoulder + elbow),
  forward: UPPER_ARM * Math.sin(shoulder) + FOREARM * Math.sin(shoulder + elbow),
});

/**
 * The pose with the arms in their first-person rest.
 *
 * The walk's swing is kept, scaled down: a first-person figure whose arms are
 * pinned looks like a mannequin, and one whose arms swing at the full
 * third-person amplitude sweeps through the bottom of the frame.
 *
 * Applied only in first person; in third person the arms hang and swing as the
 * walk poses them.
 */
export const firstPersonArms = (pose: JointPose): JointPose => ({
  ...pose,
  leftShoulder: FIRST_PERSON_REST.shoulder + pose.leftShoulder * FIRST_PERSON_SWING,
  leftElbow: FIRST_PERSON_REST.elbow + Math.max(0, pose.leftElbow - ELBOW_BASE.walk) * FIRST_PERSON_SWING,
  rightShoulder: FIRST_PERSON_REST.shoulder + pose.rightShoulder * FIRST_PERSON_SWING,
  rightElbow: FIRST_PERSON_REST.elbow + Math.max(0, pose.rightElbow - ELBOW_BASE.walk) * FIRST_PERSON_SWING,
});
export const TORSO_LEAN = { walk: 0.05, jog: 0.16 } as const;

const smoothstep = (t: number): number => t * t * (3 - 2 * t);
const clamp01 = (value: number): number => (value < 0 ? 0 : value > 1 ? 1 : value);
const wrap = (value: number): number => ((value % 1) + 1) % 1;

export interface LegPose {
  readonly thigh: number;
  readonly knee: number;
  readonly ankle: number;
}

/**
 * One leg at a phase of its own cycle.
 *
 * Stance is **linear in phase**, not sinusoidal, and that is the whole point: a
 * foot on the ground travels backwards at exactly the ground speed, so the
 * figure does not skate. A sine during stance is what makes a cheap walk cycle
 * read as a shop dummy being dragged.
 */
export const legPose = (
  cyclePhase: number,
  swing: number,
  kneeSwing: number,
  kneeContact: number,
  duty: number = STANCE_DUTY.walk,
): LegPose => {
  const phi = wrap(cyclePhase);
  if (phi < duty) {
    const t = phi / duty;
    const thigh = swing - 2 * swing * t;
    // Weight acceptance: the knee gives a little just after the plant, then
    // straightens as the body passes over the foot.
    const knee = kneeContact * Math.sin(Math.PI * clamp01(t * 1.15)) * (1 - t);
    return { thigh, knee, ankle: ankleFor(thigh, knee, t) };
  }
  const t = (phi - duty) / (1 - duty);
  const thigh = -swing + 2 * swing * smoothstep(t);
  // The knee flexes hardest at mid-swing, which is what clears the foot.
  const knee = kneeSwing * Math.sin(Math.PI * t);
  return { thigh, knee, ankle: ankleFor(thigh, knee, t) };
};

/**
 * The ankle keeps the sole roughly level while the foot is planted, which
 * produces heel strike (toe up at the plant) and toe-off (toe down at the end of
 * stance) as a consequence rather than as two hand-tuned keys.
 */
const ankleFor = (thigh: number, knee: number, t: number): number => {
  const level = (knee - thigh) * 0.85;
  // A push at the end of stance. It is a window that closes at t = 1 rather than
  // a ramp that is still open there: a ramp makes the ankle jump the instant the
  // foot leaves the ground, which is the frame a viewer sees as a broken rig.
  const push = t > 0.7 ? 0.16 * Math.sin(Math.PI * ((t - 0.7) / 0.3)) : 0;
  return Math.max(-0.6, Math.min(0.5, level + push));
};

/**
 * The whole figure at one instant.
 *
 * `phase` and `planted` come from the controller's step accumulator; `speed`
 * scales the amplitude so a slow walk is not a march, and an idle figure
 * breathes instead of standing in a frozen pose.
 */
export const gaitPose = (state: GaitState): JointPose => {
  const jog = state.jogging;
  const gait = jog ? "jog" : "walk";
  const crouch = state.stance === "crouch";
  const phase = wrap(state.phase);

  // How much of the full walk cycle this figure is doing. Standing still, the
  // limbs settle towards neutral instead of snapping there.
  const strideScale = clamp01(state.speed / (jog ? 3.4 : 1.9));
  const moving = strideScale > 0.02;

  // A step is half a stride, so one step advances a leg through half its own
  // cycle. The leg that plants at phase 0 starts its stance; the other one is at
  // the end of its stance, about to push off. Getting this wrong makes the pose
  // jump every time a foot lands, which is exactly the frame a viewer notices.
  const half = phase * 0.5;
  const leftCycle = state.planted === "left" ? half : half + 0.5;
  const rightCycle = leftCycle + 0.5;

  // Every amplitude scales with how fast the figure is going, so standing still
  // is a figure standing with its legs under it, not one frozen mid-stride.
  const swing = THIGH_SWING[gait] * strideScale;
  const kneeSwing = KNEE_SWING[gait] * strideScale;
  const kneeContact = KNEE_CONTACT[gait] * strideScale;
  const duty = STANCE_DUTY[gait];
  const left = legPose(leftCycle, swing, kneeSwing, kneeContact, duty);
  const right = legPose(rightCycle, swing, kneeSwing, kneeContact, duty);

  // Crouch is a squat, not a shorter figure: the thighs come forward, the knees
  // fold, the ankles give, and the pelvis drops by exactly as much as the folded
  // leg is shorter than the standing one. A crouch that only bent the knee would
  // lift the feet off the ground.
  const crouchThigh = crouch ? CROUCH.thigh : 0;
  const crouchKnee = crouch ? CROUCH.knee : 0;
  const crouchAnkle = crouch ? CROUCH.ankle : 0;
  const thighLeft = left.thigh + crouchThigh;
  const kneeLeft = left.knee + crouchKnee;
  const thighRight = right.thigh + crouchThigh;
  const kneeRight = right.knee + crouchKnee;

  // How far the foot is below the hip, for a leg that is carrying weight.
  const reach = (thigh: number, knee: number): number =>
    THIGH_LENGTH * Math.cos(thigh) + SHIN_LENGTH * Math.cos(thigh - knee);
  const stanceReach = (cycle: number, thigh: number, knee: number): number | null =>
    wrap(cycle) < duty ? reach(thigh, knee) : null;
  const supports = [
    stanceReach(leftCycle, thighLeft, kneeLeft),
    stanceReach(rightCycle, thighRight, kneeRight),
  ].filter((value): value is number => value !== null);

  // The pelvis sits as high as the stance leg allows, and no higher. That is the
  // bob: it falls out of the leg geometry instead of being a sine added on top
  // of it, so the planted foot stays on the ground while the body rises over it.
  // A bob added by hand is what makes a cheap walk float, and an approximation
  // of the leg length is what makes the foot sink a centimetre at mid-stance.
  const topReach = supports.length === 0 ? LEG_LENGTH : Math.max(...supports);
  const bob = supports.length === 0 ? 0 : -(LEG_LENGTH - topReach);

  /**
   * During double support both feet are on the ground, because that is what
   * double support means. The pelvis follows the more extended leg, so the rear
   * leg is straightened until its foot reaches the same plane — extension only,
   * never more bend, so a swinging leg is left alone. Without this the rear boot
   * rides up to ten centimetres during the overlap, which is the second most
   * obvious thing a walking figure can do wrong after sliding.
   */
  const straighten = (cycle: number, thigh: number, knee: number): number => {
    if (wrap(cycle) >= duty) return knee;
    const wanted = (topReach - THIGH_LENGTH * Math.cos(thigh)) / SHIN_LENGTH;
    const solved = thigh - Math.acos(Math.max(-1, Math.min(1, wanted)));
    // Never past straight: a knee that hyperextends to reach the ground is a
    // broken knee, and it also makes the pelvis follow a leg that could not
    // exist.
    const extended = Math.max(0, solved);
    return extended < knee ? extended : knee;
  };
  const kneeLeftGrounded = straighten(leftCycle, thighLeft, kneeLeft);
  const kneeRightGrounded = straighten(rightCycle, thighRight, kneeRight);
  // Breathing, so an idle figure is alive. 0.28 Hz is a calm resting rate.
  const breath = Math.sin(state.idleSeconds * 2 * Math.PI * 0.28);
  const breathWeight = moving ? 0 : 1;

  const armSwing = ARM_SWING[gait] * strideScale;
  const elbowBase = ELBOW_BASE[gait];
  const lean = TORSO_LEAN[gait] * strideScale + (crouch ? 0.26 : 0) + breath * 0.012 * breathWeight;

  return {
    pelvisY: bob + breath * 0.006 * breathWeight,
    // The hip drops on the swing side: a walk that keeps the pelvis level reads
    // as a robot.
    pelvisRoll: moving ? Math.sin(2 * Math.PI * phase) * 0.045 * strideScale : 0,
    torsoLean: lean,
    // Shoulders counter-rotate against the hips.
    torsoTwist: moving ? Math.cos(2 * Math.PI * phase) * 0.075 * strideScale : 0,
    // The head stays level while the body leans: a figure that stares at the
    // ground when it walks looks asleep.
    headPitch: -lean * 0.8 + (moving ? 0 : breath * 0.01),
    leftThigh: thighLeft,
    leftKnee: kneeLeftGrounded,
    leftAnkle: left.ankle + crouchAnkle,
    rightThigh: thighRight,
    rightKnee: kneeRightGrounded,
    rightAnkle: right.ankle + crouchAnkle,
    // Arms swing opposite their own-side leg.
    leftShoulder: -left.thigh * (armSwing / Math.max(swing, 0.0001)),
    leftElbow: elbowBase + Math.max(0, left.thigh) * 0.35,
    rightShoulder: -right.thigh * (armSwing / Math.max(swing, 0.0001)),
    rightElbow: elbowBase + Math.max(0, right.thigh) * 0.35,
  };
};

/** The neutral pose: what the figure stands in before any step has happened. */
export const REST_POSE: JointPose = gaitPose({
  phase: 0,
  planted: "left",
  speed: 0,
  stance: "stand",
  jogging: false,
  idleSeconds: 0,
});
