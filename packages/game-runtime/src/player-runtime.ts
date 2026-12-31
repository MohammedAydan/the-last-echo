/**
 * Binds the player controller to the DOM and to the PlayCanvas camera.
 *
 * Input policy: keyboard on window, mouse look only while the canvas holds the
 * pointer lock, and the lock is released on blur so Alt+Tab never leaves the
 * game holding the mouse or the keys down (plan Phase 1 acceptance).
 */
import type { Application, Entity } from "playcanvas";
import {
  PlayerController,
  IDLE_INPUT,
  FIXED_STEP_SECONDS,
  eyeHeightFor,
  planSteps,
  type PlayerInput,
  type PlayerSnapshot,
  type SurfaceType,
} from "@echo/gameplay";
import type { ResolvedLevel } from "@echo/level-loader";
import type { InteractionRegistry } from "@echo/gameplay";
import type { InteractionId } from "@echo/shared-contracts";
import { climbExit } from "@echo/support";
import { createPlayerRig, type PlayerRig } from "./visuals/player-rig.js";
import { buildPlayerWorld } from "./player/collision-world.js";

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
  /**
   * The closest the third-person camera may sit.
   *
   * 0.55 m is inside the character: at that range the lens is in the chest and the
   * frame is filled with the inside of a shirt. A third-person camera that cannot
   * find room backs off to here and no further; below this it changes mode instead.
   */
  minDistance: 1.2,
  /** How far the camera is lifted per try when the direct line is blocked. */
  liftStep: 0.35,
  /** How many lifts to try before giving up and going to the eyes. */
  liftTries: 4,
} as const;

export interface PlayerRuntime {
  readonly controller: PlayerController;
  readonly body: PlayerRig;
  readonly mode: ViewMode;
  setMode(mode: ViewMode): void;
  toggleMode(): void;
  /**
   * How far behind the player the third-person camera sits, in metres.
   *
   * The distance is a property of the camera, not of a capture tool: a frame that
   * has to be taken close is taken by moving the real camera, so what the picture
   * shows is what a player would see if they zoomed in.
   */
  setCameraDistance(distance: number): void;
  /**
   * Where the camera actually is, against where it was asked to be.
   *
   * The difference is what collision took away, and it is the only way to say how
   * close the third-person camera can get before the world pushes it back.
   */
  /** Ground height at a point, so a capture can put the player on the terrain. */
  groundHeight(x: number, z: number): number;
  cameraReport(): {
    asked: number;
    actual: number;
    eye: number[];
    camera: number[];
    mode: ViewMode;
    /** True when the camera's own position is inside collision geometry. */
    insideGeometry: boolean;
    /** Metres between the camera and the ground under it. */
    groundClearance: number;
  };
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
  /** Whether the rigged body loaded, and why not when it did not. */
  rigState(): { status: "pending" | "ok" | "failed"; reason: string | null };
  /**
   * Resolves when the rig has settled, so the boot can wait for the player
   * before it calls itself ready. The assets take about eight seconds and they
   * start late in the boot, which put the figure's arrival five seconds after
   * `ready` - and a capture that trusted `ready` photographed a world with no
   * player in it.
   */
  rigReady(): Promise<boolean>;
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

  // One place assembles the collision world, and the tests call the same
  // function: a test world built by hand is a test that can disagree with the
  // game and still pass.
  const built = buildPlayerWorld({
    structures: level.manifest.structures ?? [],
    colliders: level.manifest.colliders ?? [],
    props: level.entities.map((entity) => ({
      id: entity.id,
      assetId: entity.asset.assetId,
      position: entity.position,
      yaw: entity.yaw,
      scale: entity.scale ?? 1,
      ...(entity.asset.source !== "file" || entity.asset.bounds === undefined ? {} : { bounds: entity.asset.bounds }),
      ...(entity.asset.source !== "file" || entity.asset.boundsCentre === undefined ? {} : { boundsCentre: entity.asset.boundsCentre }),
      ...(entity.asset.source !== "file" || entity.asset.boundsParts === undefined ? {} : { boundsParts: entity.asset.boundsParts }),
    })),
    ground,
    ...(surface === undefined ? {} : { surface }),
  });
  const world = built.world;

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
  const body = createPlayerRig(app, app.root, camera);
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
    // Position, facing, speed and stance. The figure's own pose is the clip's
    // job now: the state graph picks idle, walk, run or a crouch and blends
    // between them, so nothing here bends a joint.
    body.update(snapshot.position, snapshot.yaw, snapshot.speed, {
      jogging: input.jog && snapshot.stance === "stand",
      crouch: snapshot.stance === "crouch",
    });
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

    // Walk out from the pivot and keep the last distance that was clear. The first
    // version broke out of this loop and used `minDistance` as the answer, so one
    // blocked sample collapsed the camera onto the player's chest - which is what
    // put it inside the character at four positions out of five.
    const clearAt = (t: number, lift: number): boolean => {
      const x = pivotX - forwardX * t;
      const y = pivotY - forwardY * t + lift;
      const z = pivotZ - forwardZ * t;
      if (world.blocked(x, z, 0.24, y - 0.24, 0.48)) return false;
      if (y < ground(x, z) + 0.2) return false;
      return true;
    };

    const steps = 10;
    let reach = 0;
    for (let index = steps; index >= 1; index -= 1) {
      const t = THIRD_PERSON.minDistance + (THIRD_PERSON.distance - THIRD_PERSON.minDistance) * (index / steps);
      if (clearAt(t, 0)) {
        reach = t;
        break;
      }
    }
    // Blocked everywhere along the line: lift before shortening. A camera that
    // rises over the obstruction keeps the player in frame, where a camera that
    // dives to the minimum puts the lens inside their back.
    let lift = 0;
    if (reach === 0) {
      for (let attempt = 1; attempt <= THIRD_PERSON.liftTries; attempt += 1) {
        const height = THIRD_PERSON.liftStep * attempt;
        if (clearAt(THIRD_PERSON.minDistance, height)) {
          reach = THIRD_PERSON.minDistance;
          lift = height;
          break;
        }
      }
    }
    // Nothing clear even lifted: the honest answer is the player's own eyes, not a
    // camera inside their body.
    const forcedFirstPerson = reach === 0;
    if (forcedFirstPerson) {
      camera.setPosition(eye[0], eye[1], eye[2]);
      camera.setEulerAngles((pitch * 180) / Math.PI, (yaw * 180) / Math.PI, 0);
      body.setFirstPerson(true);
      return;
    }
    // Pull in at once, ease back out: a camera that snaps back after a corner
    // is more noticeable than one that takes a moment to return.
    const rate = reach < cameraDistance ? 40 : 6;
    cameraDistance += Math.max(-rate * dt, Math.min(rate * dt, reach - cameraDistance));
    cameraDistance = Math.max(THIRD_PERSON.minDistance, cameraDistance);

    camera.setPosition(
      pivotX - forwardX * cameraDistance,
      pivotY - forwardY * cameraDistance + lift,
      pivotZ - forwardZ * cameraDistance,
    );
    camera.setEulerAngles((pitch * 180) / Math.PI, (yaw * 180) / Math.PI, 0);
    // The minimum is 1.2 m, so the body is drawn whenever the camera is behind it.
    body.setFirstPerson(false);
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
    // A paused game is a stopped game: the interface sets this flag while a
    // menu owns the input, and a player who can still walk behind a pause menu
    // is the loudest kind of unfinished.
    if (document.body.dataset["echoPaused"] === "true") return;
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
    // The step is a roll as well as a drop: a body leans onto the foot that is
    // carrying it, and the impact tips the head forward for a fraction of a
    // second. Both are small; both are the difference between a camera on rails
    // and a person walking.
    const step = controller.cameraStep();
    camera.setEulerAngles(
      ((snapshot.pitch + step.pitch) * 180) / Math.PI,
      (snapshot.yaw * 180) / Math.PI,
      (step.roll * 180) / Math.PI,
    );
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
    rigState: () => body.state(),
    rigReady: () => body.loaded,
    climb,
    body,
    get mode() {
      return mode;
    },
    setMode,
    toggleMode,
    groundHeight: (x, z) => ground(x, z),
    cameraReport: () => {
      const eye = controller.cameraEye();
      const cameraPosition = camera.getPosition();
      const dx = cameraPosition.x - eye[0];
      const dy = cameraPosition.y - eye[1];
      const dz = cameraPosition.z - eye[2];
      return {
        asked: cameraDistance,
        actual: Math.sqrt(dx * dx + dy * dy + dz * dz),
        eye: [eye[0], eye[1], eye[2]],
        camera: [cameraPosition.x, cameraPosition.y, cameraPosition.z],
        mode,
        insideGeometry: world.blocked(cameraPosition.x, cameraPosition.z, 0.05, cameraPosition.y - 0.05, 0.1),
        groundClearance: cameraPosition.y - ground(cameraPosition.x, cameraPosition.z),
      };
    },
    setCameraDistance: (distance) => {
      cameraDistance = Math.max(THIRD_PERSON.minDistance, Math.min(THIRD_PERSON.distance * 2, distance));
      if (mode === "third") placeThirdPerson(1);
    },
    setInput: (input) => {
      heldInput = input === null ? null : { ...IDLE_INPUT, ...input };
    },
    setView: (position, yawDegrees, pitchDegrees) => {
      controller.teleport(position, yawDegrees, pitchDegrees);
      poseBody(IDLE_INPUT);
      if (mode === "third") {
        // Not reset to the default: `setView` positions the player, and the
        // distance is the camera's own setting. Resetting it here silently undid
        // every `setCameraDistance` that came before a `setView`, which is why two
        // shots at 1.0 m and 0.55 m came back byte-identical.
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
