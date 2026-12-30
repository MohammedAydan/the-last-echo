/**
 * Adam, as a rigged body.
 *
 * The game had a camera and a figure built out of surfaces of revolution, posed
 * by hand-written gait functions. This replaces the figure with a sourced,
 * rigged character and, more importantly, replaces the pose code with the
 * engine's own animation state graph: the clips are states, the walk/run choice
 * is an integer parameter, and the blending between them is a transition with a
 * duration. There is no animation state machine in this file, because PlayCanvas
 * ships one (`AnimComponent.loadStateGraph`) and a second one would be a thing to
 * maintain that the engine already tests.
 *
 * ## Two bodies, one rig
 *
 * `adam_body.glb` is the whole person, drawn in third person. `adam_arms.glb` is
 * the same skin and the same skeleton with only the arm-dominated triangles kept,
 * drawn in first person and parented to the camera. Both play the same clips, so
 * the arms seen from inside the head are the arms of the person seen from behind.
 *
 * ## Where the speed comes from
 *
 * The controller already knows how fast the player is moving and whether they are
 * crouched; this file reads that and sets the graph's parameters. The bucket
 * thresholds are the controller's own speeds, not tuned numbers: a walk is under
 * the jog speed, a run is at or above it.
 */
import { Asset, Entity, type AnimComponent, type Application } from "playcanvas";

/** The registry paths of the three assets this needs. */
const BODY_URL = "assets/runtime/char/adam_body.glb";
const ARMS_URL = "assets/runtime/char/adam_arms.glb";
const CLIPS_URL = "assets/runtime/char/adam_clips.glb";

/**
 * The clip each state plays. The names on the left are the graph's states; the
 * names on the right are the clips in `adam_clips.glb`, which are Quaternius's.
 */
const CLIP_FOR_STATE: Readonly<Record<string, string>> = {
  Idle: "Idle_Loop",
  Walk: "Walk_Loop",
  Run: "Jog_Fwd_Loop",
  CrouchIdle: "Crouch_Idle_Loop",
  CrouchWalk: "Crouch_Fwd_Loop",
  Work: "Farm_Harvest",
};

/**
 * Idle / walk / run, driven by one integer and one boolean.
 *
 * The shape is the engine's own example graph (`gaussian-splatting/third-person`
 * in the engine repository), which is also the graph the shipped
 * `third-person-controller.mjs` fires its `speed` and `jump` events for. Keeping
 * the same parameter names means a future adoption of that controller drives this
 * graph without a translation layer.
 */
const STATE_GRAPH = {
  layers: [
    {
      name: "locomotion",
      states: [
        { name: "START" },
        { name: "Idle", speed: 1 },
        { name: "Walk", speed: 1 },
        { name: "Run", speed: 1 },
        { name: "CrouchIdle", speed: 1 },
        { name: "CrouchWalk", speed: 1 },
        { name: "Work", speed: 1 },
        { name: "END" },
      ],
      transitions: [
        { from: "START", to: "Idle", time: 0, priority: 0 },
        {
          from: "Idle",
          to: "Walk",
          time: 0.18,
          priority: 0,
          conditions: [{ parameterName: "speed", predicate: "GREATER_THAN", value: 0 }],
        },
        {
          from: "Walk",
          to: "Idle",
          time: 0.18,
          priority: 0,
          conditions: [{ parameterName: "speed", predicate: "LESS_THAN_EQUAL_TO", value: 0 }],
        },
        {
          from: "Walk",
          to: "Run",
          time: 0.15,
          priority: 0,
          conditions: [{ parameterName: "speed", predicate: "GREATER_THAN", value: 1 }],
        },
        {
          from: "Run",
          to: "Walk",
          time: 0.15,
          priority: 0,
          conditions: [{ parameterName: "speed", predicate: "LESS_THAN", value: 2 }],
        },
        {
          from: "ANY",
          to: "CrouchIdle",
          time: 0.2,
          priority: 1,
          conditions: [{ parameterName: "crouch", predicate: "EQUAL_TO", value: true }],
        },
        {
          from: "CrouchIdle",
          to: "CrouchWalk",
          time: 0.15,
          priority: 0,
          conditions: [{ parameterName: "speed", predicate: "GREATER_THAN", value: 0 }],
        },
        {
          from: "CrouchWalk",
          to: "CrouchIdle",
          time: 0.15,
          priority: 0,
          conditions: [{ parameterName: "speed", predicate: "LESS_THAN_EQUAL_TO", value: 0 }],
        },
        {
          from: "CrouchIdle",
          to: "Idle",
          time: 0.2,
          priority: 0,
          conditions: [{ parameterName: "crouch", predicate: "EQUAL_TO", value: false }],
        },
        {
          from: "CrouchWalk",
          to: "Walk",
          time: 0.2,
          priority: 0,
          conditions: [{ parameterName: "crouch", predicate: "EQUAL_TO", value: false }],
        },
        {
          from: "ANY",
          to: "Work",
          time: 0.2,
          priority: 2,
          conditions: [{ parameterName: "work", predicate: "EQUAL_TO", value: true }],
        },
        {
          from: "Work",
          to: "Idle",
          time: 0.25,
          priority: 0,
          exitTime: 0.9,
        },
      ],
    },
  ],
  parameters: {
    speed: { name: "speed", type: "INTEGER", value: 0 },
    crouch: { name: "crouch", type: "BOOLEAN", value: false },
    work: { name: "work", type: "TRIGGER", value: false },
  },
} as const;

/** The speeds that separate idle, walking and running, in metres per second. */
const WALK_CEILING = 3.2;

export interface PlayerRig {
  /** The entity the whole person hangs off. Its origin is the feet. */
  readonly root: Entity;
  /** True once the three assets have loaded and the graph is playing. */
  readonly loaded: Promise<boolean>;
  /** Position (feet), facing, speed and stance, once per frame. */
  update(
    position: readonly [number, number, number],
    yawRadians: number,
    speed: number,
    options: { jogging: boolean; crouch: boolean },
  ): void;
  setFirstPerson(firstPerson: boolean): void;
  setVisible(visible: boolean): void;
  dispose(): void;
}

const load = (app: Application, name: string, url: string): Promise<Asset> =>
  new Promise((resolve, reject) => {
    const asset = new Asset(name, "container", { url });
    asset.on("load", () => resolve(asset));
    asset.on("error", (error: string) => reject(new Error(`character asset ${url}: ${error}`)));
    app.assets.add(asset);
    app.assets.load(asset);
  });

/**
 * Instantiates one model from a container and puts the state graph on it.
 *
 * `animations` is the clip container's own list: PlayCanvas names each animation
 * in a GLB by the clip's name, so the state name and the clip name are joined by
 * the table above rather than by position in the array.
 */
const buildModel = (
  asset: Asset,
  clips: { name: string; resource: unknown }[],
): { entity: Entity; anim: AnimComponent } => {
  const container = asset.resource as { instantiateRenderEntity?: (options?: object) => Entity };
  if (typeof container.instantiateRenderEntity !== "function") {
    throw new Error("character container has no render entity");
  }
  const entity = container.instantiateRenderEntity({ castShadows: true });
  entity.addComponent("anim", { activate: true });
  const anim = entity.anim;
  if (anim === undefined) throw new Error("the anim component did not attach");
  anim.loadStateGraph(STATE_GRAPH as unknown as Parameters<AnimComponent["loadStateGraph"]>[0]);
  const layer = anim.baseLayer;
  if (layer === null) throw new Error("the state graph has no base layer");
  for (const [state, clip] of Object.entries(CLIP_FOR_STATE)) {
    const found = clips.find(
      (entry) => (entry.resource as { name?: string }).name === clip || entry.name === clip,
    );
    if (found === undefined) throw new Error(`the clip ${clip} is not in the character's clips`);
    layer.assignAnimation(state, found.resource as never);
  }
  return { entity, anim };
};

export const createPlayerRig = (app: Application, parent: Entity, camera: Entity): PlayerRig => {
  const root = new Entity("player-rig");
  parent.addChild(root);

  let body: { entity: Entity; anim: AnimComponent } | null = null;
  let arms: { entity: Entity; anim: AnimComponent } | null = null;
  let firstPerson = true;
  let visible = true;
  let lastSpeedBucket = -1;
  let lastCrouch = false;

  const applyVisibility = (): void => {
    if (body !== null) body.entity.enabled = visible && !firstPerson;
    if (arms !== null) arms.entity.enabled = visible && firstPerson;
  };

  const loaded = Promise.all([
    load(app, "char:adam-body", BODY_URL),
    load(app, "char:adam-arms", ARMS_URL),
    load(app, "char:adam-clips", CLIPS_URL),
  ])
    .then(([bodyAsset, armsAsset, clipAsset]) => {
      const clips = (clipAsset.resource as { animations: { name: string; resource: unknown }[] }).animations;
      // PlayCanvas names each animation in a container after the glTF animation,
      // but a container that holds one file's clips can also expose the clip's
      // own name on the resource. Match on either, and say what was found when
      // nothing matches, so a rename in the pack is a message and not a blank body.
      // A container names each animation after its own path inside the GLB
      // ("char:adam-clips/animation/3"), so the clip's real name lives on the
      // track itself. Match on that, and print both lists when one is missing.
      console.log(
        "character clips:",
        clips.map((entry) => `${entry.name} => ${(entry.resource as { name?: string }).name}`).join(", "),
      );
      body = buildModel(bodyAsset, clips);
      root.addChild(body.entity);
      arms = buildModel(armsAsset, clips);
      // The arms hang off the camera, because in first person the camera is the
      // head: anything parented to the world would slide out of the frame the
      // moment the player looks down.
      camera.addChild(arms.entity);
      // Far enough in front of the lens to be outside the near clip: at 5 cm the
      // arms were behind the near plane and drew nothing at all, which looks
      // exactly like a failed load.
      arms.entity.setLocalPosition(0, -0.25, -0.45);
      applyVisibility();
      return true;
    })
    .catch((error: unknown) => {
      console.error("player rig failed to load:", error);
      return false;
    });

  return {
    root,
    loaded,
    update: (position, yawRadians, speed, options) => {
      root.setPosition(position[0], position[1], position[2]);
      root.setEulerAngles(0, (yawRadians * 180) / Math.PI, 0);
      const bucket = speed < 0.15 ? 0 : speed < WALK_CEILING && !options.jogging ? 1 : 2;
      for (const model of [body, arms]) {
        if (model === null) continue;
        if (bucket !== lastSpeedBucket) model.anim.setInteger("speed", bucket);
        if (options.crouch !== lastCrouch) model.anim.setBoolean("crouch", options.crouch);
      }
      lastSpeedBucket = bucket;
      lastCrouch = options.crouch;
    },
    setFirstPerson: (next) => {
      firstPerson = next;
      applyVisibility();
    },
    setVisible: (next) => {
      visible = next;
      applyVisibility();
    },
    dispose: () => {
      body?.entity.destroy();
      arms?.entity.destroy();
      root.destroy();
    },
  };
};
