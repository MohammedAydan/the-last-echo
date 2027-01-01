/**
 * First-person player controller: movement, look, stance, steps and interaction
 * picking. It owns no rendering and no input binding, so it runs identically in
 * the browser, in a headless test and in a future replay tool.
 */
import type { InteractionId } from "@echo/shared-contracts";
import { CollisionWorld } from "./collision.js";
import { footstepEvent, stepNoise, strideScaleFor, type SurfaceType } from "../audio/footsteps.js";
import {
  accelerationAt,
  stepCamera,
  strideFor,
  TURN_HESITATION_SCALE,
  TURN_HESITATION_SECONDS,
  type StepCamera,
  CROUCH_TRANSITION_PER_SECOND,
  EYE_HEIGHT_STAND,
  GRAVITY,
  PLAYER_RADIUS,
  STEP_HEIGHT,
  SLIDE_ACCELERATION,
  DECELERATION,
  MAX_PITCH,
  approach,
  applyLook,
  desiredVelocity,
  eyeHeightFor,
  type Gait,
  type Stance,
} from "./movement.js";
import { sanitizePlayerSettings, type PlayerSettings } from "./settings.js";
import type { Foot } from "./gait.js";

export interface PlayerInput {
  readonly forward: number;
  readonly strafe: number;
  readonly jog: boolean;
  readonly crouch: boolean;
  /** Mouse movement since the last frame, in pixels. */
  readonly lookX: number;
  readonly lookY: number;
}

export const IDLE_INPUT: PlayerInput = { forward: 0, strafe: 0, jog: false, crouch: false, lookX: 0, lookY: 0 };

export interface FootstepEvent {
  readonly surface: SurfaceType;
  readonly noise: number;
  /** Which foot landed. The audio contract only needs the surface; the figure
   * needs the side, and one event should carry both or they will drift. */
  readonly side: Foot;
  /**
   * Where the foot landed, not where the body is. A step 0.35 m to the left of
   * the capsule centre is a step the listener hears in the wrong place.
   */
  readonly position: readonly [number, number, number];
  readonly eventId: string;
  /**
   * The other surface under the foot and how much of the step belongs to it.
   *
   * Absent when the ground is one material at that point, which is every point
   * today. It exists because the ground weight is a field, not a rectangle: a
   * foot landing across the sand-and-gravel boundary is partly on each, and the
   * step should be heard as both rather than as whichever side the boundary
   * test happened to fall on. The audio side crossfades the two takes; nothing
   * else needs to know the foot has a blend.
   */
  readonly blend?: { readonly surface: SurfaceType; readonly weight: number };
  /**
   * The ground the foot actually landed on, measured at the foot.
   *
   * A surface name says what the ground is made of; this says what it did under
   * this foot. Rippled sand is a metre-wide wave field 1.45 cm high, so one foot
   * lands on a crest and the next in a trough, and the step that goes down into
   * the trough is a different sound from the one that lands on top of a crest -
   * the same sand, a different step. It is measured from the collision world's
   * own height at the foot position rather than read from the ground's kind, so
   * a flattened patch of the same sand reads as flat.
   */
  readonly ground?: {
    /** How far this foot landed above (positive) or below the last one, in metres. */
    readonly dropM: number;
    /** That drop over the stride: the ground's own slope along the walk, in radians. */
    readonly slopeRad: number;
  };
}

/**
 * The footfall that ends a walk.
 *
 * A step that starts and never finishes is what makes a world feel mechanical:
 * weight is sold by the stop, not by the step. The audio side already carries
 * stop takes; nothing fired them, because the controller had no way to say "the
 * player has come to rest". This is that event, in the same shape as a footstep
 * so it travels the same path.
 */
export interface HaltEvent {
  readonly surface: SurfaceType;
  readonly position: readonly [number, number, number];
  readonly side: Foot;
  /** `audio.step.<surface>_stop`, the id the stop takes are registered under. */
  readonly eventId: string;
}

export interface PickResult {
  readonly interactionId: InteractionId;
  readonly distance: number;
}

export interface InteractableVolume {
  readonly interactionId: InteractionId;
  readonly center: readonly [number, number, number];
  readonly radius: number;
}

export interface PlayerSnapshot {
  readonly position: readonly [number, number, number];
  readonly eye: readonly [number, number, number];
  readonly yaw: number;
  readonly pitch: number;
  readonly stance: Stance;
  readonly speed: number;
  readonly onGround: boolean;
  /** 0..1 through the current step; 0 is a foot plant. Drives the walk cycle. */
  readonly phase: number;
  readonly planted: Foot;
}

export class PlayerController {
  private settings: PlayerSettings;
  private readonly world: CollisionWorld;
  private readonly interactables: readonly InteractableVolume[];

  private x: number;
  private y: number;
  private z: number;
  private velocityX = 0;
  private velocityZ = 0;
  private verticalVelocity = 0;
  private yaw = 0;
  private pitch = 0;
  private stance: Stance = "stand";
  private eyeHeight = EYE_HEIGHT_STAND;
  private travelled = 0;
  private strideAccumulator = 0;
  /** The ground height under the last foot that landed, for the next one to compare with. */
  private lastStepGroundY: number | null = null;
  /**
   * The stride length the current step is measured against, in metres.
   *
   * Kept as a field rather than recomputed at each reader, because the step and
   * the walk cycle must divide the accumulator by the same number: two readers of
   * one clock, not two clocks that agree today. It is the speed's stride scaled
   * by the surface under the feet.
   */
  private stride = strideFor(0, false);
  /** Seconds left of a plant taken because the heading reversed. */
  private turnHesitation = 0;
  private onGround = true;
  /** The foot that planted last; it is the one the walk cycle starts from. */
  private planted: Foot = "left";
  /** Time since the last step, so an idle figure breathes instead of freezing. */
  private sinceStep = 0;
  /** True while the player is moving, so the change to rest can be noticed once. */
  private wasMoving = false;
  /** The footfall that ended the last walk, until something reads it. */
  private pendingHalt: HaltEvent | null = null;

  constructor(options: {
    world: CollisionWorld;
    spawn: readonly [number, number, number];
    yaw?: number;
    settings?: Partial<PlayerSettings>;
    interactables?: readonly InteractableVolume[];
  }) {
    this.world = options.world;
    [this.x, this.y, this.z] = options.spawn;
    this.yaw = options.yaw ?? 0;
    this.settings = sanitizePlayerSettings(options.settings);
    this.interactables = options.interactables ?? [];
  }

  applySettings(settings: Partial<PlayerSettings>): void {
    this.settings = sanitizePlayerSettings({ ...this.settings, ...settings });
  }

  getSettings(): PlayerSettings {
    return this.settings;
  }

  snapshot(): PlayerSnapshot {
    const eyeY = this.y + this.eyeHeight;
    return {
      position: [this.x, this.y, this.z],
      eye: [this.x, eyeY, this.z],
      yaw: this.yaw,
      pitch: this.pitch,
      stance: this.stance,
      speed: Math.hypot(this.velocityX, this.velocityZ),
      onGround: this.onGround,
      phase: this.gaitPhase(),
      planted: this.planted,
    };
  }

  /** One fixed step. Returns the footstep produced this frame, if any. */
  update(deltaSeconds: number, input: PlayerInput): FootstepEvent | null {
    const dt = Math.min(deltaSeconds, 0.1);

    const look = applyLook({ yaw: this.yaw, pitch: this.pitch }, input.lookX, input.lookY, this.settings.mouseSensitivity, this.settings.invertY);
    this.yaw = look.yaw;
    this.pitch = look.pitch;

    const wantsCrouch = input.crouch;
    if (wantsCrouch && this.stance === "stand") this.stance = "crouch";
    if (!wantsCrouch && this.stance === "crouch" && this.hasHeadroom(EYE_HEIGHT_STAND)) this.stance = "stand";

    const targetEye = eyeHeightFor(this.stance);
    const eyeStep = CROUCH_TRANSITION_PER_SECOND * dt;
    this.eyeHeight += Math.max(-eyeStep, Math.min(eyeStep, targetEye - this.eyeHeight));

    const gait: Gait = input.jog && this.stance === "stand" ? "jog" : "walk";
    const target = desiredVelocity({ strafe: input.strafe, forward: input.forward, gait, stance: this.stance }, this.yaw);
    // Acceleration depends on how fast the body is already going (a push-off is
    // slow, a stride is not), and a turn of more than a right angle costs the
    // first tenth of a second to a plant rather than to travel.
    const speedNow = Math.hypot(this.velocityX, this.velocityZ);
    const stopping = target.x === 0 && target.z === 0;
    const turning = !stopping && this.hesitationFor(target.x, target.z, speedNow) > 0;
    const rate = stopping
      ? DECELERATION
      : accelerationAt(speedNow) * (turning ? TURN_HESITATION_SCALE : 1);
    if (!stopping) {
      // Count down the plant, and start a new one only when the heading really
      // has reversed: a stick held at 45 degrees is not a turn every frame.
      if (this.hesitationFor(target.x, target.z, speedNow) > 0 && this.turnHesitation <= 0) {
        this.turnHesitation = TURN_HESITATION_SECONDS;
      }
    }
    this.turnHesitation = Math.max(0, this.turnHesitation - dt);
    this.velocityX = approach(this.velocityX, target.x, rate, dt);
    this.velocityZ = approach(this.velocityZ, target.z, rate, dt);

    this.moveWithCollision(this.velocityX * dt, this.velocityZ * dt);

    const ground = this.world.supportHeight(this.x, this.z, PLAYER_RADIUS, this.y);
    if (this.y > ground + 0.001) {
      this.verticalVelocity += GRAVITY * dt;
      this.y += this.verticalVelocity * dt;
      this.onGround = false;
      if (this.y <= ground) {
        this.y = ground;
        this.verticalVelocity = 0;
        this.onGround = true;
      }
    } else {
      this.y = ground;
      this.verticalVelocity = 0;
      this.onGround = true;
    }

    // A slope steeper than the player can stand on: gravity wins and the body
    // slides down it. Without this, "walkable" would only be a word the ground
    // was checked against, and a player who stepped onto a steep face would
    // stand on it as if it were a floor.
    if (this.onGround && !this.world.isWalkable(this.x, this.z)) {
      const downhill = this.world.downhillAt(this.x, this.z);
      if (downhill !== null) {
        const slide = SLIDE_ACCELERATION * dt;
        this.velocityX += downhill.x * slide;
        this.velocityZ += downhill.z * slide;
      }
    }

    const speed = Math.hypot(this.velocityX, this.velocityZ);
    const distance = speed * dt;
    this.travelled += distance;

    // Coming to rest. `speed > 0.25` is the same threshold the step itself uses,
    // so the stop is the other end of the same condition rather than a second
    // idea of what moving means.
    if (this.wasMoving && speed <= 0.25) {
      const surface = this.world.surfaceAt(this.x, this.z, this.y);
      this.pendingHalt = {
        surface,
        position: this.footPosition(this.planted),
        side: this.planted,
        eventId: `audio.step.${surface}_stop`,
      };
    }
    this.wasMoving = speed > 0.25;

    // Stride length follows the speed, so the cadence stays a cadence a person
    // has instead of the feet spinning faster under a body that is barely moving.
    // It is then scaled by what the player is walking on: sand takes longer steps
    // than gravel, and the sound already knows the difference - this is the body
    // agreeing with it rather than contradicting it.
    this.stride = strideFor(speed, gait === "jog") * strideScaleFor(this.world.surfaceAt(this.x, this.z, this.y));
    this.strideAccumulator += distance;
    this.sinceStep += dt;
    if (speed > 0.25 && this.strideAccumulator >= this.stride) {
      this.strideAccumulator -= this.stride;
      this.sinceStep = 0;
      const surface = this.world.surfaceAt(this.x, this.z, this.y);
      const foot = this.planted;
      // The step is taken on the foot that is about to land, and then the other
      // foot is the next one: the cycle and the events are the same clock.
      this.planted = foot === "left" ? "right" : "left";
      const position = this.footPosition(foot);
      const ground = this.groundUnderFoot(position[0], position[2]);
      return {
        surface,
        noise: stepNoise(speed, this.stance),
        side: foot,
        position,
        eventId: footstepEvent(surface),
        ...(ground === null ? {} : { ground }),
      };
    }
    return null;
  }

  /**
   * The ground under a foot, and how far it moved since the last foot.
   *
   * The height comes from the collision world at the foot's own position, which
   * is where the ground is sampled for the collider too: the wave field under a
   * foot is the wave field the body stands on. The first step of a walk has no
   * previous foot to compare with and carries nothing, so a walk that starts on
   * a crest is not reported as a step that fell.
   */
  private groundUnderFoot(x: number, z: number): { readonly dropM: number; readonly slopeRad: number } | null {
    const height = this.world.heightAt(x, z, this.y + 1);
    const previous = this.lastStepGroundY;
    this.lastStepGroundY = height;
    if (previous === null) return null;
    const dropM = height - previous;
    return { dropM, slopeRad: Math.atan2(dropM, Math.max(this.stride, 0.1)) };
  }

  /**
   * Where the named foot is, in world space, at the instant it plants. The
   * lateral offset is the hip's half-width rotated by the yaw; the forward
   * offset is where a foot lands under a body that is moving.
   */
  private footPosition(foot: Foot): readonly [number, number, number] {
    const lateral = (foot === "right" ? 1 : -1) * 0.11;
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);
    return [this.x + rightX * lateral, this.y, this.z + rightZ * lateral];
  }

  /**
   * 0..1 through the current step. It is the stride accumulator itself rather
   * than a separate timer, so the walk cycle cannot drift from the footsteps it
   * is supposed to be making.
   */
  gaitPhase(): number {
    return Math.max(0, Math.min(1, this.strideAccumulator / this.stride));
  }

  /**
   * How far the heading being asked for is from the heading the body has, in
   * radians, when that is more than a right angle. Zero otherwise: a gentle
   * correction is not a plant.
   */
  private hesitationFor(targetX: number, targetZ: number, speed: number): number {
    if (speed < 0.4) return 0;
    const current = Math.atan2(this.velocityX, this.velocityZ);
    const wanted = Math.atan2(targetX, targetZ);
    let difference = Math.abs(wanted - current);
    if (difference > Math.PI) difference = Math.PI * 2 - difference;
    return difference > Math.PI / 2 ? difference : 0;
  }

  /** The camera's step: dip, sway, roll and the impact kick. */
  cameraStep(): StepCamera {
    return stepCamera(
      this.gaitPhase(),
      this.speed(),
      this.settings.headBob,
      this.stance,
      this.planted === "left" ? -1 : 1,
    );
  }

  /** Takes the footfall that ended the last walk, if there is one. */
  drainHalt(): HaltEvent | null {
    const halt = this.pendingHalt;
    this.pendingHalt = null;
    return halt;
  }

  /** The foot that will plant at the end of this step. */
  plantedFoot(): Foot {
    return this.planted;
  }

  /** Seconds since the last footstep; the figure uses it to settle when idle. */
  idleSeconds(): number {
    return this.sinceStep;
  }

  private speed(): number {
    return Math.hypot(this.velocityX, this.velocityZ);
  }

  /** Places the player without simulating movement. Used by capture tooling. */
  teleport(position: readonly [number, number, number], yawDegrees: number, pitchDegrees: number): void {
    this.x = position[0];
    this.y = position[1];
    this.z = position[2];
    this.velocityX = 0;
    this.velocityZ = 0;
    this.verticalVelocity = 0;
    this.yaw = (yawDegrees * Math.PI) / 180;
    this.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, (pitchDegrees * Math.PI) / 180));
  }

  /** Eye position including head bob; the renderer uses this, tests use snapshot(). */
  cameraEye(): readonly [number, number, number] {
    const step = this.cameraStep();
    return [this.x + step.dx, this.y + this.eyeHeight + step.dy, this.z];
  }

  /**
   * Nearest interactable in front of the player within `range` metres.
   *
   * `range` is reach *beyond the volume's own surface*, not from the eye to its
   * centre. It was the centre, and that made the reach a third shorter than it
   * read: a crate's volume sits 0.6 m above the floor, the eye is 1.7 m up, so
   * the 2.2 m sphere shrank to about 1.9 m of horizontal reach and a player
   * standing two metres from the recorder case got nothing at all. Measured on
   * the live build: the prompt appeared at 1.2 m and 1.6 m and vanished at 2.0 m
   * with the case in the middle of the frame. An object you can see across a
   * small room should be reachable.
   */
  pick(range = 2.2): PickResult | null {
    const [ex, ey, ez] = this.cameraEye();
    const forwardX = -Math.sin(this.yaw) * Math.cos(this.pitch);
    const forwardY = Math.sin(this.pitch);
    const forwardZ = -Math.cos(this.yaw) * Math.cos(this.pitch);

    let best: PickResult | null = null;
    for (const volume of this.interactables) {
      const dx = volume.center[0] - ex;
      const dy = volume.center[1] - ey;
      const dz = volume.center[2] - ez;
      const distance = Math.hypot(dx, dy, dz);
      if (distance - volume.radius > range) continue;
      const facing = (dx * forwardX + dy * forwardY + dz * forwardZ) / Math.max(distance, 0.0001);
      if (facing < 0.5) continue;
      if (best === null || distance < best.distance) best = { interactionId: volume.interactionId, distance };
    }
    return best;
  }

  private hasHeadroom(standingEyeHeight: number): boolean {
    return !this.world.blocked(this.x, this.z, PLAYER_RADIUS, this.y, standingEyeHeight);
  }

  /**
   * Whether the capsule may occupy a point at the current height.
   *
   * Two different questions, and they were one: a box in the way is an
   * obstacle, and ground too steep to stand on is a wall the player cannot
   * climb. The step height answers the first, the slope limit the second, and a
   * single `blocked` call could only answer the first — which is why a face in
   * the height field was as walkable as a floor.
   */
  private canEnter(x: number, z: number, height: number): boolean {
    if (this.world.blocked(x, z, PLAYER_RADIUS, this.y, height)) return false;
    if (this.world.isWalkable(x, z)) return true;
    const destination = this.world.supportHeight(x, z, PLAYER_RADIUS, this.y + STEP_HEIGHT);
    return destination <= this.y + 0.02;
  }

  /**
   * Axis-separated resolution: try X, then Z, then a single step-up. Moving into
   * a wall stops that axis and keeps the other, so the player slides along it
   * instead of sticking.
   */
  private moveWithCollision(dx: number, dz: number): void {
    const height = this.eyeHeight;
    if (this.canEnter(this.x + dx, this.z, height)) {
      this.x += dx;
    } else {
      const top = this.world.blockingTop(this.x + dx, this.z, PLAYER_RADIUS, this.y, height);
      if (
        top !== null &&
        top - this.y > 0 &&
        top - this.y <= STEP_HEIGHT &&
        !this.world.blocked(this.x + dx, this.z, PLAYER_RADIUS, top, height)
      ) {
        this.x += dx;
        this.y = top;
      }
    }
    if (this.canEnter(this.x, this.z + dz, height)) {
      this.z += dz;
    } else {
      const top = this.world.blockingTop(this.x, this.z + dz, PLAYER_RADIUS, this.y, height);
      if (
        top !== null &&
        top - this.y > 0 &&
        top - this.y <= STEP_HEIGHT &&
        !this.world.blocked(this.x, this.z + dz, PLAYER_RADIUS, top, height)
      ) {
        this.z += dz;
        this.y = top;
      }
    }
  }
}
