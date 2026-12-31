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

export const SPEEDS: Readonly<Record<`${Stance}:${Gait}`, number>> = {
  "stand:walk": 2.6,
  "stand:jog": 4.4,
  "crouch:walk": 1.15,
  "crouch:jog": 1.6,
};

export const ACCELERATION = 22;
export const DECELERATION = 26;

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
 * How far the eye drops and rises with a footfall, in metres, by stance.
 *
 * Only the amplitude lives here. The phase does not: it comes from the stride
 * accumulator in the controller, which is the same one that fires the step. The
 * bob used to be `sin(travelled * frequency)` with a frequency that rose with
 * speed, so the eye and the footfall were two clocks that drifted apart the
 * moment the player changed pace - at a walk the bob took 2.36 m to come round
 * while a foot planted every 0.78 m.
 */
export const HEAD_BOB_AMPLITUDE = { stand: 0.032, crouch: 0.018 } as const;

export const eyeHeightFor = (stance: Stance): number =>
  stance === "crouch" ? EYE_HEIGHT_CROUCH : EYE_HEIGHT_STAND;
