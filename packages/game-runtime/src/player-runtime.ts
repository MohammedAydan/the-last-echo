/**
 * Binds the player controller to the DOM and to the PlayCanvas camera.
 *
 * Input policy: keyboard on window, mouse look only while the canvas holds the
 * pointer lock, and the lock is released on blur so Alt+Tab never leaves the
 * game holding the mouse or the keys down (plan Phase 1 acceptance).
 */
import type { Application, Entity } from "playcanvas";
import {
  CollisionWorld,
  PlayerController,
  IDLE_INPUT,
  FIXED_STEP_SECONDS,
  eyeHeightFor,
  firstPersonArms,
  gaitPose,
  planSteps,
  type PlayerInput,
  type PlayerSnapshot,
  type SurfaceType,
} from "@echo/gameplay";
import type { ResolvedLevel } from "@echo/level-loader";
import type { InteractionRegistry } from "@echo/gameplay";
import type { InteractionId } from "@echo/shared-contracts";
import { climbExit, propBoxColliders, restingY, structureColliders, supersededColliders, temporaryAccess, wallColliders } from "@echo/support";
import { createPlayerBody, type PlayerBody } from "./visuals/player-body.js";

/**
 * How the game is seen. First person is the game (the story bible calls it
 * first-person horror); third person exists so the body can be seen at all, and
 * so a capture can show a person walking rather than an empty landscape.
 */
export type ViewMode = "first" | "third";

/** Where the over-the-shoulder camera sits, in metres. */
const THIRD_PERSON = {
  distance: 3.1,
  /** Offset to the right so the figure sits left of centre, not behind the reticle. */
  shoulder: 0.32,
  /** The pivot is a little below the eye: the eye is inside the head. */
  pivotDrop: 0.12,
  minDistance: 0.55,
} as const;

export interface PlayerRuntime {
  readonly controller: PlayerController;
  readonly body: PlayerBody;
  readonly mode: ViewMode;
  setMode(mode: ViewMode): void;
  toggleMode(): void;
  /**
   * Capture-only: hold a movement input so a clip shows the figure walking.
   * `null` releases it back to the keyboard.
   */
  setInput(input: Partial<PlayerInput> | null): void;
  setView(position: readonly [number, number, number], yawDegrees: number, pitchDegrees: number): void;
  /**
   * Capture-only. Same argument semantics as setView (a FOOT position, eye
   * height added), but the per-frame camera sync is suspended, so the picture
   * is of the scene rather than of the movement code. The controller still
   * simulates; nothing reads its eye until clearViewFree() is called.
   */
  setViewFree(position: readonly [number, number, number], yawDegrees: number, pitchDegrees: number): void;
  /**
   * Capture-only. Sets the camera to an absolute world eye position and
   * suspends the per-frame camera sync. No eye height is added here: the caller
   * owns the height, so the capture path has exactly one convention and it is
   * metres above the surface under the point.
   */
  setEye(eye: readonly [number, number, number], yawDegrees: number, pitchDegrees: number): void;
  /** The surface under a point, from the same function the props and the player rest on. */
  groundAt(x: number, z: number): number;
  clearViewFree(): void;
  snapshot(): PlayerSnapshot;
  prompt(): { ar: string; en: string; interactionId: InteractionId } | null;
  /**
   * Mounts the ladder behind this interaction: the player ends up on the rim of
   * the cut it stands in. Returns false when there is nothing to climb, so the
   * caller can say so instead of pretending something happened.
   */
  climb(interactionId: InteractionId): boolean;
  dispose(): void;
}

const KEY_BINDINGS = {
  forward: ["KeyW", "ArrowUp"],
  back: ["KeyS", "ArrowDown"],
  left: ["KeyA", "ArrowLeft"],
  right: ["KeyD", "ArrowRight"],
  jog: ["ShiftLeft", "ShiftRight"],
  crouch: ["KeyC", "ControlLeft"],
} as const;

export const createPlayerRuntime = (options: {
  app: Application;
  canvas: HTMLCanvasElement;
  level: ResolvedLevel;
  camera: Entity;
  interactions: InteractionRegistry;
  /** The surface under a point: the one the props are placed on. */
  ground: (x: number, z: number) => number;
  /**
   * What the ground is made of at a point: the same four surfaces the renderer
   * draws. A footstep asks this, so gravel sounds like gravel.
   */
  surface?: (x: number, z: number) => SurfaceType;
}): PlayerRuntime => {
  const { app, canvas, level, camera, interactions, ground, surface } = options;

  // The level's structures are the colliders: a centre, three half extents and
  // the rotation they were drawn at, generated from the manifest rather than
  // authored beside it. Twelve hand-written boxes covered this level's pit, its
  // trench and one tent that had moved; twenty-seven structures and a hundred and
  // nineteen props were walk-through geometry.
  const structures = level.manifest.structures ?? [];
  const structureCollision = structureColliders(structures);

  // An authored box that a structure's footprint covers is a stale copy of that
  // structure, not a second opinion: `tent_a_body` sits over the trench while
  // `tent_a` is three metres away, so keeping both puts a wall where there is no
  // tent and leaves the tent itself walkable. Whatever survives the audit is
  // something no structure describes - a prop's own box, the pit rim - and it
  // stays.
  const audit = supersededColliders(structures, level.manifest.colliders ?? []);
  const authored = audit.kept.map((collider) => ({
    id: collider.id,
    min: collider.min,
    max: collider.max,
    surface: collider.surface,
  }));
  // A cut is a hole with a floor and sides. The floor comes from the structure
  // rectangle through the ground function; the sides are generated from the same
  // rectangle here, so a new excavation cannot be dug without walls.
  const walls = wallColliders(level.manifest.structures ?? []).map((box) => ({
    id: box.id,
    min: box.min,
    max: box.max,
    surface: "stone" as const,
  }));
  // A temporary way down into the excavation until the stone stairs land. It is
  // generated from the level's own structure rectangle and it disappears on its
  // own the moment the level contains the real stairs.
  const access = temporaryAccess(level.manifest.structures ?? []).map((box) => ({
    id: box.id,
    min: box.min,
    max: box.max,
    surface: "stone" as const,
  }));
  // Props are colliders too, from the size each asset's GLB was measured at by
  // `build:prop-bounds` and carried on its registry entry. The base of a prop is
  // the surface it stands on, not the manifest's y, which is an offset above it:
  // the same rule the renderer places them by.
  const propCollision = propBoxColliders(
    level.entities.map((entity) => ({
      id: entity.id,
      assetId: entity.asset.assetId,
      position: [
        entity.position[0],
        restingY(entity.position[1], ground(entity.position[0], entity.position[2])),
        entity.position[2],
      ] as const,
      yaw: entity.yaw,
      scale: entity.scale ?? 1,
      ...(entity.asset.source !== "file" || entity.asset.bounds === undefined ? {} : { bounds: entity.asset.bounds }),
      ...(entity.asset.source !== "file" || entity.asset.boundsCentre === undefined ? {} : { boundsCentre: entity.asset.boundsCentre }),
    })),
  );

  // The colliders are obstacles: the level's structures, whatever the manifest
  // still authors that no structure describes, the walls of every cut, and the
  // temporary way in. The one shape that is not an obstacle is a heap: a spoil
  // slope is ground you can climb, and it is passed as a ramp rather than as a
  // box that would make it a wall.
  const world = new CollisionWorld(
    [...structureCollision.boxes, ...propCollision.boxes, ...authored, ...walls, ...access],
    ground,
    surface,
    { ramps: structureCollision.ramps },
  );

  const interactables = level.entities
    .filter((entity) => entity.interactive && entity.interactionId !== undefined)
    .map((entity) => ({
      interactionId: entity.interactionId as InteractionId,
      // The manifest's y is an offset above the surface the prop stands on, not a
      // height: a chest on the trench floor is authored at 0 like a chest on the
      // plateau, and taking the number literally put its interaction volume 2.4 m
      // above it, where nothing could reach it.
      center: [
        entity.position[0],
        entity.position[1] + ground(entity.position[0], entity.position[2]) + 0.6,
        entity.position[2],
      ] as const,
      radius: 0.6,
    }));

  const controller = new PlayerController({
    world,
    spawn: level.manifest.spawn.position,
    yaw: (level.manifest.spawn.rotationY * Math.PI) / 180,
    interactables,
  });

  // The body is the point: without it the game is a camera, and a camera is not
  // a person. It hangs off the scene root and follows the controller each frame.
  const body = createPlayerBody(app, app.root);
  // `?body=off` hides the figure and nothing else, so a capture can shoot the
  // same viewpoint twice and the difference between the two frames is exactly
  // the player. `?player=off` is not that: it removes the runtime, and with it
  // the camera control the capture needs, so the two frames would differ by the
  // viewpoint as well as by the body.
  const bodyHidden = new URLSearchParams(window.location.search).get("body") === "off";
  if (bodyHidden) body.setVisible(false);

  // Declared before the key handler that toggles it, and used by the api below:
  // one function, so a key press and a capture cannot disagree about the mode.
  let mode: ViewMode = "first";
  /** Current boom length, smoothed so a corner does not snap the camera. */
  let cameraDistance: number = THIRD_PERSON.distance;
  const setMode = (next: ViewMode): void => {
    mode = next;
    cameraDistance = THIRD_PERSON.distance;
    body.setFirstPerson(next === "first");
  };
  const toggleMode = (): void => setMode(mode === "first" ? "third" : "first");

  const pressed = new Set<string>();
  let lookX = 0;
  let lookY = 0;
  let locked = false;

  const onKeyDown = (event: KeyboardEvent): void => {
    pressed.add(event.code);
    if (event.code === "Escape") document.exitPointerLock?.();
    if (event.code === "KeyV") toggleMode();
  };
  const onKeyUp = (event: KeyboardEvent): void => {
    pressed.delete(event.code);
  };
  const onBlur = (): void => {
    pressed.clear();
    lookX = 0;
    lookY = 0;
  };
  const onMouseMove = (event: MouseEvent): void => {
    if (!locked) return;
    lookX += event.movementX;
    lookY += event.movementY;
  };
  const onPointerLockChange = (): void => {
    locked = document.pointerLockElement === canvas;
  };
  const onClick = (): void => {
    if (!locked) void canvas.requestPointerLock?.();
  };

  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", onBlur);
  document.addEventListener("mousemove", onMouseMove);
  document.addEventListener("pointerlockchange", onPointerLockChange);
  canvas.addEventListener("click", onClick);

  let viewFree = false;
  /** A capture can hold a movement input; the keyboard is ignored while it does. */
  let heldInput: PlayerInput | null = null;

  const readInput = (): PlayerInput => {
    const axis = (positive: readonly string[], negative: readonly string[]): number => {
      const up = positive.some((code) => pressed.has(code)) ? 1 : 0;
      const down = negative.some((code) => pressed.has(code)) ? 1 : 0;
      return up - down;
    };
    const input: PlayerInput = {
      forward: axis(KEY_BINDINGS.forward, KEY_BINDINGS.back),
      strafe: axis(KEY_BINDINGS.right, KEY_BINDINGS.left),
      jog: KEY_BINDINGS.jog.some((code) => pressed.has(code)),
      crouch: KEY_BINDINGS.crouch.some((code) => pressed.has(code)),
      lookX,
      lookY,
    };
    lookX = 0;
    lookY = 0;
    if (heldInput === null) return input;
    return {
      forward: heldInput.forward,
      strafe: heldInput.strafe,
      jog: heldInput.jog,
      crouch: heldInput.crouch,
      // The held input drives movement only; the mouse still looks.
      lookX: input.lookX,
      lookY: input.lookY,
    };
  };

  /**
   * The figure follows the controller: position, facing, and the walk cycle.
   * The cycle reads the controller's own stride accumulator, so the feet land on
   * the same instants the footsteps fire on. Two clocks that agree by tuning
   * drift apart; one clock cannot.
   */
  const poseBody = (input: PlayerInput): void => {
    const snapshot = controller.snapshot();
    body.root.setPosition(snapshot.position[0], snapshot.position[1], snapshot.position[2]);
    body.root.setEulerAngles(0, (snapshot.yaw * 180) / Math.PI, 0);
    const pose = gaitPose({
      phase: snapshot.phase,
      planted: snapshot.planted,
      speed: snapshot.speed,
      stance: snapshot.stance,
      jogging: input.jog && snapshot.stance === "stand",
      idleSeconds: controller.idleSeconds(),
    });
    // First person: the arms come up into a hold, because at the sides they are
    // outside the frustum and the player sees no part of their own body at all.
    // Third person: they hang and swing with the walk, which is where they read
    // as a person rather than as a mannequin.
    body.update(mode === "first" ? firstPersonArms(pose) : pose);
  };

  /**
   * Third person: the camera backs away along the look direction until the way
   * is blocked. A camera that ignores geometry ends up inside a wall, which
   * reads as a hole in the level rather than as a camera fault.
   */
  const placeThirdPerson = (dt: number): void => {
    const snapshot = controller.snapshot();
    const eye = controller.cameraEye();
    const pitch = snapshot.pitch;
    const yaw = snapshot.yaw;
    const cosPitch = Math.cos(pitch);
    const forwardX = -Math.sin(yaw) * cosPitch;
    const forwardY = Math.sin(pitch);
    const forwardZ = -Math.cos(yaw) * cosPitch;
    const rightX = Math.cos(yaw);
    const rightZ = -Math.sin(yaw);
    const pivotX = eye[0] + rightX * THIRD_PERSON.shoulder;
    const pivotY = eye[1] - THIRD_PERSON.pivotDrop;
    const pivotZ = eye[2] + rightZ * THIRD_PERSON.shoulder;

    let reach: number = THIRD_PERSON.minDistance;
    const steps = 10;
    for (let index = 1; index <= steps; index += 1) {
      const t = THIRD_PERSON.minDistance + (THIRD_PERSON.distance - THIRD_PERSON.minDistance) * (index / steps);
      const x = pivotX - forwardX * t;
      const y = pivotY - forwardY * t;
      const z = pivotZ - forwardZ * t;
      if (world.blocked(x, z, 0.24, y - 0.24, 0.48)) break;
      if (y < ground(x, z) + 0.2) break;
      reach = t;
    }
    // Pull in at once, ease back out: a camera that snaps back after a corner
    // is more noticeable than one that takes a moment to return.
    const rate = reach < cameraDistance ? 40 : 6;
    cameraDistance += Math.max(-rate * dt, Math.min(rate * dt, reach - cameraDistance));

    camera.setPosition(
      pivotX - forwardX * cameraDistance,
      pivotY - forwardY * cameraDistance,
      pivotZ - forwardZ * cameraDistance,
    );
    camera.setEulerAngles((pitch * 180) / Math.PI, (yaw * 180) / Math.PI, 0);
    // Close in and the head fills the frame: hide it, exactly as first person does.
    body.setFirstPerson(cameraDistance < 1.1);
  };

  /**
   * Simulation time is elapsed time, not frames.
   *
   * The frame's delta is spent on as many fixed steps as it buys (see
   * `planSteps`), so a renderer drawing at 1 fps still walks the player the
   * distance the clock says it walked, and one drawing at 144 fps behaves
   * identically. The mouse delta is applied on the first step only: it is a
   * movement since the last frame, not since the last step.
   */
  let accumulator = 0;

  app.on("update", (dt: number) => {
    const input = readInput();
    const plan = planSteps(accumulator, dt);
    accumulator = plan.remaining;
    for (let index = 0; index < plan.steps; index += 1) {
      const stepInput = index === 0 ? input : { ...input, lookX: 0, lookY: 0 };
      const step = controller.update(FIXED_STEP_SECONDS, stepInput);
      if (step !== null) {
        // Phase 2 turns this into audio; the event is already the audio contract's.
        app.fire("echo:footstep", step);
      }
      const halt = controller.drainHalt();
      // A separate channel, not a footstep with a flag: the audio side has stop
      // takes registered under their own ids, and a step that ended is not a
      // step that happened.
      if (halt !== null) app.fire("echo:footstep.stop", halt);
    }
    poseBody(input);
    if (viewFree) return;
    if (mode === "third") {
      placeThirdPerson(dt);
      return;
    }
    const eye = controller.cameraEye();
    camera.setPosition(eye[0], eye[1], eye[2]);
    const snapshot = controller.snapshot();
    camera.setEulerAngles((snapshot.pitch * 180) / Math.PI, (snapshot.yaw * 180) / Math.PI, 0);
    body.setFirstPerson(true);
  });

  const climb = (interactionId: InteractionId): boolean => {
    const volume = interactables.find((entry) => entry.interactionId === interactionId);
    if (volume === undefined) return false;
    const exit = climbExit(level.manifest.structures ?? [], level.manifest.worldBounds, volume.center[0], volume.center[2]);
    if (exit === null) return false;
    // Face the way out, and put the player on the rim rather than at the top of
    // the ladder, which is over the hole.
    const yaw = (Math.atan2(-(exit.x - volume.center[0]), -(exit.z - volume.center[2])) * 180) / Math.PI;
    controller.teleport([exit.x, exit.y, exit.z], yaw, 0);
    camera.setPosition(exit.x, exit.y + 1.7, exit.z);
    camera.setEulerAngles(0, yaw, 0);
    app.fire("echo:climb", { interactionId, to: [exit.x, exit.y, exit.z] });
    return true;
  };

  /**
   * Put the body under the eye the capture asked for.
   *
   * The capture tools place the camera by absolute eye position (`setEye`) and
   * suspend the per-frame camera sync, which is right for a still. But the body
   * is placed from the controller, and the controller was not being moved — so
   * the camera went to the viewpoint and the figure stayed where it was. At the
   * player's own spawn that put the lens inside the figure's own arms: two
   * forearms at enormous scale filling the lower half of the frame, which is
   * what a first-person shot of your own shoulder looks like.
   *
   * The eye and the feet now come from the same request: the controller is
   * teleported to the eye minus the current eye height, and the ground function
   * it snaps to on the next update is the same one `groundAt` reported, so the
   * body and the camera agree instead of agreeing by luck.
   */
  const followEye = (x: number, eyeY: number, z: number, yawDegrees: number, pitchDegrees: number): void => {
    const eyeHeight = eyeHeightFor(controller.snapshot().stance);
    controller.teleport([x, eyeY - eyeHeight, z], yawDegrees, pitchDegrees);
  };

  const api: PlayerRuntime = {
    controller,
    climb,
    body,
    get mode() {
      return mode;
    },
    setMode,
    toggleMode,
    setInput: (input) => {
      heldInput = input === null ? null : { ...IDLE_INPUT, ...input };
    },
    setView: (position, yawDegrees, pitchDegrees) => {
      controller.teleport(position, yawDegrees, pitchDegrees);
      poseBody(IDLE_INPUT);
      if (mode === "third") {
        cameraDistance = THIRD_PERSON.distance;
        placeThirdPerson(1);
        return;
      }
      // Same rule as the free path: the stance decides the eye height, so a
      // crouched capture and a standing one differ by the crouch and not by a
      // constant.
      camera.setPosition(position[0], position[1] + eyeHeightFor(controller.snapshot().stance), position[2]);
      camera.setEulerAngles(pitchDegrees, yawDegrees, 0);
    },
    setViewFree: (position, yawDegrees, pitchDegrees) => {
      viewFree = true;
      // The eye is the stance's eye, not 1.70: a foot position plus a hard-coded
      // standing height puts a crouched player's camera 0.65 m above their own
      // head, which is the same defect the body placement had.
      const eye = position[1] + eyeHeightFor(controller.snapshot().stance);
      followEye(position[0], eye, position[2], yawDegrees, pitchDegrees);
      camera.setPosition(position[0], eye, position[2]);
      camera.setEulerAngles(pitchDegrees, yawDegrees, 0);
    },
    setEye: (eye, yawDegrees, pitchDegrees) => {
      viewFree = true;
      followEye(eye[0], eye[1], eye[2], yawDegrees, pitchDegrees);
      camera.setPosition(eye[0], eye[1], eye[2]);
      camera.setEulerAngles(pitchDegrees, yawDegrees, 0);
    },
    groundAt: (x, z) => ground(x, z),
    clearViewFree: () => {
      viewFree = false;
    },
    snapshot: () => controller.snapshot(),
    prompt: () => {
      const pick = controller.pick();
      if (pick === null) return null;
      const interactable = interactions.get(pick.interactionId);
      if (interactable === undefined) return null;
      const prompt = interactable.getPrompt({ levelId: level.manifest.levelId, storyFlags: {}, inventory: [] });
      return { ...prompt, interactionId: pick.interactionId };
    },
    dispose: () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("pointerlockchange", onPointerLockChange);
      canvas.removeEventListener("click", onClick);
      body.dispose();
    },
  };

  window.__ECHO_PLAYER__ = api;
  return api;
};
