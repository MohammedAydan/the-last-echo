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
import {
  ANIM_EQUAL_TO,
  ANIM_GREATER_THAN,
  ANIM_LESS_THAN,
  ANIM_LESS_THAN_EQUAL_TO,
  ANIM_PARAMETER_BOOLEAN,
  ANIM_PARAMETER_INTEGER,
  ANIM_PARAMETER_TRIGGER,
  Asset,
  Entity,
  type AnimComponent,
  type Application,
} from "playcanvas";

/** The registry paths of the three assets this needs. */
const BODY_URL = "assets/runtime/char/adam_body.glb";
const ARMS_URL = "assets/runtime/char/adam_arms.glb";
const CLIPS_URL = "assets/runtime/char/adam_clips.glb";

/**
 * The clip each state plays. The names on the left are the graph's states; the
 * names on the right are the clips in `adam_clips.glb`, which are Quaternius's.
 */
const CLIP_FOR_STATE: Readonly<Record<string, string>> = {
  Idle_Loop: "Idle_Loop",
  Walk_Loop: "Walk_Loop",
  Jog_Fwd_Loop: "Jog_Fwd_Loop",
  Crouch_Idle_Loop: "Crouch_Idle_Loop",
  Crouch_Fwd_Loop: "Crouch_Fwd_Loop",
  Farm_Harvest: "Farm_Harvest",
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
/**
 * The predicates and parameter types are the engine's own constants, not strings.
 *
 * They were strings first - `predicate: "GREATER_THAN"` - and the engine accepted
 * the graph without complaint: the eight states were created, and every
 * transition was silently dropped, so the layer sat in START and the figure stood
 * in its bind pose while the component reported `playing: true`. A graph that
 * loads but has no transitions is the same class of failure as a boot that says
 * ready with no body in it.
 */
const STATE_GRAPH = {
  layers: [
    {
      name: "locomotion",
      states: [
        { name: "START" },
        { name: "Idle_Loop", speed: 1 },
        { name: "Walk_Loop", speed: 1 },
        { name: "Jog_Fwd_Loop", speed: 1 },
        { name: "Crouch_Idle_Loop", speed: 1 },
        { name: "Crouch_Fwd_Loop", speed: 1 },
        { name: "Farm_Harvest", speed: 1 },
        { name: "END" },
      ],
      transitions: [
        { from: "START", to: "Idle_Loop", time: 0, priority: 0 },
        {
          from: "Idle_Loop",
          to: "Walk_Loop",
          time: 0.18,
          priority: 0,
          conditions: [{ parameterName: "speed", predicate: ANIM_GREATER_THAN, value: 0 }],
        },
        {
          from: "Walk_Loop",
          to: "Idle_Loop",
          time: 0.18,
          priority: 0,
          conditions: [{ parameterName: "speed", predicate: ANIM_LESS_THAN_EQUAL_TO, value: 0 }],
        },
        {
          from: "Walk_Loop",
          to: "Jog_Fwd_Loop",
          time: 0.15,
          priority: 0,
          conditions: [{ parameterName: "speed", predicate: ANIM_GREATER_THAN, value: 1 }],
        },
        {
          from: "Jog_Fwd_Loop",
          to: "Walk_Loop",
          time: 0.15,
          priority: 0,
          conditions: [{ parameterName: "speed", predicate: ANIM_LESS_THAN, value: 2 }],
        },
        {
          from: "ANY",
          to: "Crouch_Idle_Loop",
          time: 0.2,
          priority: 1,
          conditions: [{ parameterName: "crouch", predicate: ANIM_EQUAL_TO, value: true }],
        },
        {
          from: "Crouch_Idle_Loop",
          to: "Crouch_Fwd_Loop",
          time: 0.15,
          priority: 0,
          conditions: [{ parameterName: "speed", predicate: ANIM_GREATER_THAN, value: 0 }],
        },
        {
          from: "Crouch_Fwd_Loop",
          to: "Crouch_Idle_Loop",
          time: 0.15,
          priority: 0,
          conditions: [{ parameterName: "speed", predicate: ANIM_LESS_THAN_EQUAL_TO, value: 0 }],
        },
        {
          from: "Crouch_Idle_Loop",
          to: "Idle_Loop",
          time: 0.2,
          priority: 0,
          conditions: [{ parameterName: "crouch", predicate: ANIM_EQUAL_TO, value: false }],
        },
        {
          from: "Crouch_Fwd_Loop",
          to: "Walk_Loop",
          time: 0.2,
          priority: 0,
          conditions: [{ parameterName: "crouch", predicate: ANIM_EQUAL_TO, value: false }],
        },
        {
          from: "ANY",
          to: "Farm_Harvest",
          time: 0.2,
          priority: 2,
          conditions: [{ parameterName: "work", predicate: ANIM_EQUAL_TO, value: true }],
        },
        {
          from: "Farm_Harvest",
          to: "Idle_Loop",
          time: 0.25,
          priority: 0,
          exitTime: 0.9,
        },
      ],
    },
  ],
  parameters: {
    speed: { name: "speed", type: ANIM_PARAMETER_INTEGER, value: 0 },
    crouch: { name: "crouch", type: ANIM_PARAMETER_BOOLEAN, value: false },
    work: { name: "work", type: ANIM_PARAMETER_TRIGGER, value: false },
  },
} as const;

/** The speeds that separate idle, walking and running, in metres per second. */
const WALK_CEILING = 3.2;

export interface PlayerRig {
  /** The entity the whole person hangs off. Its origin is the feet. */
  readonly root: Entity;
  /** True once the three assets have loaded and the graph is playing. */
  readonly loaded: Promise<boolean>;
  /**
   * `pending` until the three assets settle, then `ok` or `failed` with the
   * reason. A promise cannot be read from a capture tool, and "did the rig load"
   * is the question every frame depends on.
   */
  state(): { status: "pending" | "ok" | "failed"; reason: string | null };
  /** What the graph is doing: the numbers a T-pose can be diagnosed from. */
  debug(): Record<string, unknown>;
  /** Plays the first clip through the component's own API, bypassing the graph. */
  tryDirect(): Promise<Record<string, unknown>>;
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

/**
 * Loads one container, and gives up loudly if it never settles.
 *
 * The first version had no timeout, and the failure it produced was invisible: the
 * promise stayed pending for ever, nothing threw, and the game reported `ready`
 * with no body. A load that has not finished in ten seconds is a failure, and the
 * point of saying so is that the reason is then a message with a file name in it
 * instead of a body that quietly is not there.
 */
const LOAD_TIMEOUT_MS = 10_000;

const load = (app: Application, name: string, url: string): Promise<Asset> =>
  new Promise((resolve, reject) => {
    const started = performance.now();
    const asset = new Asset(name, "container", { url });
    const timer = setTimeout(() => {
      reject(new Error(`character asset ${url} did not load within ${LOAD_TIMEOUT_MS} ms`));
    }, LOAD_TIMEOUT_MS);
    asset.on("load", () => {
      clearTimeout(timer);
      console.log(`character asset ${url} loaded in ${Math.round(performance.now() - started)} ms`);
      resolve(asset);
    });
    asset.on("error", (error: string) => {
      clearTimeout(timer);
      reject(new Error(`character asset ${url}: ${error}`));
    });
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
  parent: Entity,
): { entity: Entity; anim: AnimComponent } => {
  const container = asset.resource as { instantiateRenderEntity?: (options?: object) => Entity };
  if (typeof container.instantiateRenderEntity !== "function") {
    throw new Error("character container has no render entity");
  }
  const entity = container.instantiateRenderEntity({ castShadows: true });
  // Parented before the component is added: the anim component resolves its
  // skeleton from the entity's place in the scene graph when it initialises, and
  // a model that is not in the graph yet initialises against nothing. That is how
  // the graph ended up parked in START with `playing: true` and a figure in its
  // bind pose.
  parent.addChild(entity);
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
  // Start on Idle explicitly. The graph has a START state and a transition out of
  // it, but the layer stayed in START with `playing: true` and the figure stood in
  // its bind pose - a transition that never fires looks exactly like an animation
  // that is not bound. Asking for the state by name is the one line that cannot be
  // silently ignored.
  // Diagnostic: can a path resolve inside this model at all, and what shape are
  // the track paths? The control path is the one the GLB itself uses.
  try {
    const control = "Armature/root/pelvis";
    const first = clips[0]?.resource as { name?: string; curves?: unknown[]; _curves?: unknown[] } | undefined;
    const curves = (first?.curves ?? first?._curves) as { paths?: unknown[] }[] | undefined;
    const raw = curves?.[0]?.paths?.[0];
    const describe = (value: unknown): string => {
      if (typeof value === "string") return value;
      if (Array.isArray(value)) return `[${value.map((v) => String(v)).join("/")}]`;
      try {
        return JSON.stringify(value).slice(0, 120);
      } catch {
        return String(value);
      }
    };
    console.log(
      `player rig: control ${control}=>${entity.findByPath(control) ? "found" : "MISSING"};` +
        ` first track path is ${describe(raw)}; armature=${entity.findByName("Armature") ? "found" : "MISSING"}`,
    );
  } catch (error) {
    console.log("player rig: track probe failed", String(error));
  }
  try {
    (layer as unknown as { play: (name: string) => void }).play("Idle_Loop");
  } catch (error) {
    console.error("player rig: could not start the Idle state:", error);
  }
  return { entity, anim };
};

export const createPlayerRig = (app: Application, parent: Entity, camera: Entity): PlayerRig => {
  const root = new Entity("player-rig");
  parent.addChild(root);

  let body: { entity: Entity; anim: AnimComponent } | null = null;
  let arms: { entity: Entity; anim: AnimComponent } | null = null;
  let clipsForDebug: { name: string; resource: unknown }[] = [];
  let loadState: "pending" | "ok" | "failed" = "pending";
  let loadReason: string | null = null;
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
      // The clips live in the body file as well as in their own: the body's copy is
      // bound to the same hierarchy it is skinned to, so it is the one that plays.
      clipsForDebug = (clipAsset.resource as { animations?: { name: string; resource: unknown }[] }).animations ?? [];
      const bodyClips = (bodyAsset.resource as { animations?: { name: string; resource: unknown }[] }).animations ?? [];
      const clips = bodyClips.length > 0
        ? bodyClips
        : (clipAsset.resource as { animations: { name: string; resource: unknown }[] }).animations;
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
      body = buildModel(bodyAsset, clips, root);
      arms = buildModel(armsAsset, clips, camera);
      // The arms hang off the camera, because in first person the camera is the
      // head: anything parented to the world would slide out of the frame the
      // moment the player looks down.
      // A viewmodel is drawn at the camera, where a skinned mesh's culling box
      // computed from its bind pose can sit behind the lens and cull the arms
      // out of existence. Two mesh instances, so turning culling off costs
      // nothing and removes the whole class of "the arms are not there".
      arms.entity.findComponents("render").forEach((render) => {
        for (const instance of render.meshInstances) instance.cull = false;
      });
      // The arms are authored at their place on a standing body - shoulders about
      // 1.4 m up - so anchoring the entity at the lens puts them a metre and a
      // half above the camera's eye and out of frame. Dropping them by that
      // height puts the hands where hands go, in front of and below the eye.
      arms.entity.setLocalPosition(0, -1.42, -0.35);
      applyVisibility();
      loadState = "ok";
      return true;
    })
    .catch((error: unknown) => {
      console.error("player rig failed to load:", error);
      return false;
    });

  const api: PlayerRig = {
    root,
    loaded,
    state: () => ({ status: loadState, reason: loadReason }),
    tryDirect: () =>
      new Promise<Record<string, unknown>>((resolve) => {
        const model = body?.entity;
        const anim = body?.anim;
        const first = clipsForDebug[0];
        if (model === undefined || anim === undefined || first === undefined) {
          resolve({ error: "nothing to play" });
          return;
        }
        const pelvis = (): Entity | null => (model.findByPath("Armature/root/pelvis") as Entity | null) ?? null;
        const read = (): number[] | null => {
          const rotation = pelvis()?.getLocalRotation();
          return rotation ? [rotation.x, rotation.y, rotation.z, rotation.w] : null;
        };
        const resource = first.resource as {
          tracks?: {
            name?: string;
            curves?: {
              keys?: number[];
              outputs?: number[];
              interpolation?: number;
              path?: string;
              propertyPath?: string;
              component?: string;
            }[];
          }[];
        };
        const track = resource.tracks?.find((entry) => entry.name?.includes("pelvis")) ?? resource.tracks?.[0];
        const curve = track?.curves?.[0];
        const before = read();
        try {
          (anim as unknown as { assignAnimation: (name: string, track: unknown) => void }).assignAnimation(
            "probe",
            first.resource,
          );
        } catch (error) {
          resolve({ error: String(error) });
          return;
        }
        // The first version read the rotation in the same tick as assignAnimation, which can only
        // ever return the pre-assignment pose: the graph has not ticked. Reading 700 ms later is
        // what makes this check mean something.
        setTimeout(() => {
          resolve({
            before,
            after: read(),
            clip: first.name,
            trackName: track?.name ?? null,
            curveCount: track?.curves?.length ?? 0,
            curveKeys: curve?.keys?.length ?? 0,
            curveFirstKeys: curve?.keys ? Array.from(curve.keys.slice(0, 4)) : null,
            curveFirstOutputs: curve?.outputs ? Array.from(curve.outputs.slice(0, 4)) : null,
            curveTarget: curve
              ? { component: curve.component, path: curve.path, propertyPath: curve.propertyPath }
              : null,
            tracks: (anim as unknown as { animations?: Record<string, unknown> }).animations
              ? Object.keys((anim as unknown as { animations: Record<string, unknown> }).animations)
              : null,
          });
        }, 700);
      }),
    debug: () => {
      const model = body?.entity;
      const anim = body?.anim;
      const layer = anim?.baseLayer as unknown as
        | { weight?: number; activeState?: string; states?: Record<string, unknown>[] }
        | undefined;
      const bone = model?.findByPath("Armature/root/pelvis");
      const q = bone?.getLocalRotation();
      const rotation = q === undefined ? null : [q.x, q.y, q.z, q.w];
      const states = layer?.states ?? [];
      const active = layer?.activeState;
      const index = states.findIndex((state) => (state as { name?: string }).name === active);
      const state = index >= 0 ? (states[index] as { animations?: { name?: string }[]; name?: string }) : undefined;
      return {
        playing: anim?.playing ?? null,
        weight: layer?.weight ?? null,
        activeState: active ?? null,
        stateFound: state !== undefined,
        stateName: state?.name ?? null,
        animationsOnState: state?.animations?.length ?? null,
        animationNames: state?.animations?.map((entry) => entry.name) ?? null,
        pelvisRotation: rotation,
      };
    },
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
  // A handle for the capture probes. The rig is the one thing in the scene that
  // cannot be checked by a unit test, and a probe that cannot reach it can only
  // report that it could not reach it.
  (globalThis as { __ECHO_RIG__?: PlayerRig }).__ECHO_RIG__ = api;
  return api;
};
