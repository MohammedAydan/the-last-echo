/**
 * Binds the player controller to the DOM and to the PlayCanvas camera.
 *
 * Input policy: keyboard on window, mouse look only while the canvas holds the
 * pointer lock, and the lock is released on blur so Alt+Tab never leaves the
 * game holding the mouse or the keys down (plan Phase 1 acceptance).
 */
import type { Application, Entity } from "playcanvas";
import { CollisionWorld, PlayerController, IDLE_INPUT, type PlayerInput, type PlayerSnapshot, type SurfaceType } from "@echo/gameplay";
import type { ResolvedLevel } from "@echo/level-loader";
import type { InteractionRegistry } from "@echo/gameplay";
import type { InteractionId } from "@echo/shared-contracts";
import { climbExit, temporaryAccess, wallColliders } from "@echo/support";

export interface PlayerRuntime {
  readonly controller: PlayerController;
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

  const authored = (level.manifest.colliders ?? []).map((collider) => ({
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
  // The colliders are obstacles: authored ones, the walls of every cut, and the
  // temporary way in. What is under the feet when nothing is blocking is the
  // ground, and it comes from the scene so the player walks on the same surface
  // the props rest on.
  const world = new CollisionWorld([...authored, ...walls, ...access], ground, surface);

  // The volume a gaze can hit, in world space. The manifest's y is an offset
  // above the surface the prop stands on - the same rule the props are placed
  // by - so it is not a height: a chest on the trench floor is authored at 0
  // like a chest on the plateau, and taking the number literally put its
  // interaction volume 2.4 m above the chest, where nothing could ever reach it.
  const interactables = level.entities
    .filter((entity) => entity.interactive && entity.interactionId !== undefined)
    .map((entity) => ({
      interactionId: entity.interactionId as InteractionId,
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

  const pressed = new Set<string>();
  let lookX = 0;
  let lookY = 0;
  let locked = false;

  const onKeyDown = (event: KeyboardEvent): void => {
    pressed.add(event.code);
    if (event.code === "Escape") document.exitPointerLock?.();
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
    return input;
  };

  let viewFree = false;

  app.on("update", (dt: number) => {
    // A paused game is a stopped game: the interface sets this flag while a
    // menu owns the input, and a player who can still walk behind a pause menu
    // is the loudest kind of unfinished.
    if (document.body.dataset["echoPaused"] === "true") return;
    const input = readInput();
    const step = controller.update(dt, input);
    if (step !== null) {
      // Phase 2 turns this into audio; the event is already the audio contract's.
      app.fire("echo:footstep", step);
    }
    if (viewFree) return;
    const eye = controller.cameraEye();
    camera.setPosition(eye[0], eye[1], eye[2]);
    const snapshot = controller.snapshot();
    camera.setEulerAngles((snapshot.pitch * 180) / Math.PI, (snapshot.yaw * 180) / Math.PI, 0);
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

  const api: PlayerRuntime = {
    controller,
    climb,
    setView: (position, yawDegrees, pitchDegrees) => {
      controller.teleport(position, yawDegrees, pitchDegrees);
      camera.setPosition(position[0], position[1] + 1.7, position[2]);
      camera.setEulerAngles(pitchDegrees, yawDegrees, 0);
    },
    setViewFree: (position, yawDegrees, pitchDegrees) => {
      viewFree = true;
      camera.setPosition(position[0], position[1] + 1.7, position[2]);
      camera.setEulerAngles(pitchDegrees, yawDegrees, 0);
    },
    setEye: (eye, yawDegrees, pitchDegrees) => {
      viewFree = true;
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
      void IDLE_INPUT;
    },
  };

  window.__ECHO_PLAYER__ = api;
  return api;
};
