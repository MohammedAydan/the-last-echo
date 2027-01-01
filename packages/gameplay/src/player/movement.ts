/**
 * Movement model. Pure functions only: the same numbers drive the PlayCanvas
 * camera and the tests, so "balanced movement" is a property that can be
 * asserted rather than a feeling someone has to re-check by hand.
 */
export type Stance = "stand" | "crouch";
export type Gait = "walk" | "jog";

export const PLAYER_RADIUS = 0.35;
export const EYE_HEIGHT_STAND = 1.7;
export const EYE_HEIGHT_CROUCH = 1.05;
export const CROUCH_TRANSITION_PER_SECOND = 6;
export const STEP_HEIGHT = 0.35;
export const GRAVITY = -18;
/**
 * Downhill acceleration on ground too steep to stand on, in m/s^2.
 *
 * It is not `GRAVITY * sin(theta)` because the slope is measured from a height
 * field, and a height field's steepest "slope" is the vertical face of a cut:
 * sin(89 deg) is 1, so the true value would fling a player off the rim. A fixed
 * slide is the shape of the behaviour that matters — you do not stand on it, you
 * end up at the bottom — without pretending the field is a surface.
 */
export const SLIDE_ACCELERATION = 14;

/**
 * How fast the player moves, in metres per second.
 *
 * These are matched to the walk and jog clips in `anim.adam.locomotion`, measured
 * from the clips themselves: `Walk_Loop` covers 1.284 m of stride in 1.333 s
 * (0.96 m/s) and `Jog_Fwd_Loop` 2.339 m in 0.933 s (2.51 m/s). The previous values
 * were 2.6 and 4.4, which is 2.7x the walk clip's own speed - the feet slid that
 * far on every step, and a walk at 2.6 m/s is a run with a walk's cadence.
 *
 * 1.5 m/s is 140 steps a minute and 3.6 m/s is 185, which are cadences people
 * have. The rig scales each clip by `speed / clipSpeed`, clamped, so these two
 * numbers and the clips stay in step with each other.
 */
export const SPEEDS: Readonly<Record<`${Stance}:${Gait}`, number>> = {
  "stand:walk": 1.5,
  "stand:jog": 3.6,
  "crouch:walk": 1.15,
  "crouch:jog": 1.6,
};

/**
 * Acceleration is not one number any more.
 *
 * A constant rate reaches full speed in 118 ms at a walk and 200 ms at a jog, and
 * it does it at the same slope from a standstill as it does from half speed. That
 * is the shape that reads as weightless: the body has no moment where it is being
 * pushed and no moment where it is coasting. These are the two rates a step
 * actually has - a short push-off while the weight transfers onto the front foot,
 * then a longer build as the stride extends.
 *
 * `PUSH` is the low-speed rate and `DRIVE` the high-speed one; the blend between
 * them happens over `PUSH_SPEED`.
 */
export const ACCELERATION_PUSH = 9;
export const ACCELERATION_DRIVE = 26;
export const PUSH_SPEED = 0.9;
/** Braking, in m/s^2. Higher than acceleration: a foot stops a body faster than it starts one. */
export const DECELERATION = 30;
/**
 * Turning costs speed. A body changing direction by more than a right angle has
 * to plant before it can push, so acceleration is scaled by this for
 * `TURN_HESITATION_SECONDS` after the heading changes that much.
 */
export const TURN_HESITATION_SECONDS = 0.11;
export const TURN_HESITATION_SCALE = 0.35;

export const speedFor = (stance: Stance, gait: Gait): number => SPEEDS[`${stance}:${gait}`];

export interface MoveInput {
  /** -1 (left) .. 1 (right) */
  readonly strafe: number;
  /** -1 (back) .. 1 (forward) */
  readonly forward: number;
  readonly gait: Gait;
  readonly stance: Stance;
}

/** Normalises the input vector so diagonal movement is not faster. */
export const desiredVelocity = (input: MoveInput, yawRadians: number): { x: number; z: number } => {
  const length = Math.hypot(input.strafe, input.forward);
  if (length === 0) return { x: 0, z: 0 };
  const speed = speedFor(input.stance, input.gait);
  const normalisedX = (input.strafe / length) * speed;
  const normalisedZ = (input.forward / length) * speed;
  const sin = Math.sin(yawRadians);
  const cos = Math.cos(yawRadians);
  // Forward is -Z in PlayCanvas, so a yaw of 0 must produce negative Z.
  return {
    x: normalisedX * cos - normalisedZ * sin,
    z: -normalisedX * sin - normalisedZ * cos,
  };
};

/** Frame-rate independent approach towards a target, used for acceleration and braking. */
export const approach = (current: number, target: number, rate: number, deltaSeconds: number): number => {
  const difference = target - current;
  const step = rate * deltaSeconds;
  if (Math.abs(difference) <= step) return target;
  return current + Math.sign(difference) * step;
};

/**
 * The rate at which a body accelerates at a given speed: slow while the weight is
 * still transferring, fast once the stride is driving. Linear between the two, so
 * there is no step in the curve that a frame could land on.
 */
export const accelerationAt = (speed: number): number => {
  const blend = Math.min(1, speed / PUSH_SPEED);
  return ACCELERATION_PUSH + (ACCELERATION_DRIVE - ACCELERATION_PUSH) * blend;
};

export interface LookState {
  yaw: number;
  pitch: number;
}

export const MAX_PITCH = Math.PI / 2 - 0.05;

/** Applies a mouse delta in pixels. Pitch is clamped so the camera cannot roll over. */
export const applyLook = (
  state: LookState,
  deltaX: number,
  deltaY: number,
  sensitivity: number,
  invertY: boolean,
  radiansPerPixel = 0.0022,
): LookState => {
  const scale = radiansPerPixel * sensitivity;
  const yaw = state.yaw - deltaX * scale;
  const pitch = state.pitch - deltaY * scale * (invertY ? -1 : 1);
  return {
    yaw,
    pitch: Math.min(MAX_PITCH, Math.max(-MAX_PITCH, pitch)),
  };
};

/**
 * Head bob and the camera's step, from the step clock rather than from distance.
 *
 * The old version was a sine of distance travelled, which has two faults a player
 * feels without naming: its frequency is whatever the arithmetic gives (1.33 Hz at
 * a walk - too slow for a stride, and 0.40 cycles per step, so the head and the
 * feet are not doing the same thing), and it has no event in it. A body's head
 * drops *when the foot lands*, and rises between landings; a pure sine drops
 * whenever it likes.
 *
 * So this is driven by `phase` (0 at a foot plant, 1 at the next) and shaped as a
 * dip: the head is lowest at the plant and recovers over the step. `impact` is a
 * short extra drop in the first fifth of the step - the weight arriving - which is
 * what a step has and a sine does not.
 */
export interface StepCamera {
  /** Vertical offset in metres, negative is down. */
  readonly dy: number;
  /** Lateral offset in metres, positive is to the player's right. */
  readonly dx: number;
  /** Camera roll in radians; a body leans onto the planted foot. */
  readonly roll: number;
  /** Pitch kick in radians; the impact tips the head forward a fraction. */
  readonly pitch: number;
}

const NO_STEP: StepCamera = { dy: 0, dx: 0, roll: 0, pitch: 0 };

export const stepCamera = (
  phase: number,
  speed: number,
  enabled: boolean,
  stance: Stance,
  side: -1 | 1,
): StepCamera => {
  if (!enabled || speed < 0.2) return NO_STEP;
  const crouched = stance === "crouch";
  // Amplitudes are the references' ranges, at the top of them for a jog and the
  // bottom for a walk: 1.5-3 cm of bob, and a sway a little under half of it.
  const dip = crouched ? 0.012 : 0.015 + Math.min(1, speed / SPEEDS["stand:jog"]) * 0.008;
  const sway = crouched ? 0.006 : 0.008 + Math.min(1, speed / SPEEDS["stand:jog"]) * 0.004;
  const impact = crouched ? 0.006 : 0.009 + Math.min(1, speed / SPEEDS["stand:jog"]) * 0.004;
  // Lowest at the plant, highest a third of the way through the step: the body
  // is still rising when the next foot reaches for the ground.
  const rise = Math.cos(phase * Math.PI * 2) * 0.5 + 0.5;
  const arrival = Math.max(0, 1 - phase / 0.22);
  return {
    dy: -dip * rise - impact * arrival * arrival,
    dx: sway * side * Math.sin(phase * Math.PI),
    roll: (crouched ? 0.003 : 0.006) * side * Math.sin(phase * Math.PI),
    pitch: (crouched ? 0.002 : 0.004) * arrival * arrival,
  };
};

/** Head bob, kept as the single value the old callers wanted. */
export const headBobOffset = (
  travelledMetres: number,
  speed: number,
  enabled: boolean,
  stance: Stance,
  phase = 0,
  side: -1 | 1 = 1,
): number => {
  void travelledMetres;
  return stepCamera(phase, speed, enabled, stance, side).dy;
};

/**
 * Stride length for a speed, so the steps land at a cadence a body has.
 *
 * A 0.78 m stride at 2.6 m/s is 3.33 steps a second - 200 steps a minute, which was
 * a sprint's cadence at a walk's speed. Short fast steps under a body that barely
 * accelerates is most of what "no weight" means. These cadences are the ones a
 * person actually walks and runs at (about 115 and 175 steps a minute), so the
 * stride grows with the speed instead of the feet getting faster.
 */
export const WALK_CADENCE = 1.9;
export const JOG_CADENCE = 2.9;

export const strideFor = (speed: number, jogging: boolean): number => {
  const cadence = jogging ? JOG_CADENCE : WALK_CADENCE;
  return Math.max(0.6, speed / cadence);
};

export const eyeHeightFor = (stance: Stance): number =>
  stance === "crouch" ? EYE_HEIGHT_CROUCH : EYE_HEIGHT_STAND;
