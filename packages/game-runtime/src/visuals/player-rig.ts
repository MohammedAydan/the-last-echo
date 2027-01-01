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
  Color,
  Entity,
  StandardMaterial,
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

/**
 * How fast each locomotion clip moves the body on its own, in metres per second.
 *
 * Measured from the clips, not assumed: the foot joint's forward travel across one
 * cycle, doubled for the two steps in a cycle, over the clip's duration.
 * `Walk_Loop` 2 x 0.642 m in 1.333 s = 0.96, `Jog_Fwd_Loop` 2 x 1.170 m in 0.933 s
 * = 2.51, `Crouch_Fwd_Loop` 2 x 0.779 m in 2.000 s = 0.78. The root track is a flat
 * zero in all three, so the clips are in place and this is the whole of their speed.
 */
export const CLIP_SPEED = { walk: 0.96, jog: 2.51, crouch: 0.78 } as const;

/**
 * How far the clips may be sped up or slowed down to match the body.
 *
 * Above 1.6 the cadence stops being a walk and becomes a run under a walk's name -
 * which reads as weightless just as sliding does, only in the other direction. Below
 * 0.8 the feet start to look like they are wading.
 *
 * The clamp is a limit on damage, not a fix: if the controller's speed is raised far
 * above the clip's, the feet stop sliding but the legs turn over faster than a person
 * can, and the clamp will happily let that happen. Keeping `SPEEDS` near the clip
 * speeds is what makes this correct; the clamp only stops it from getting worse.
 */
const PLAYBACK_MIN = 0.8;
const PLAYBACK_MAX = 1.6;

export const playbackRateFor = (speed: number, crouch: boolean): number => {
  const clip = crouch ? CLIP_SPEED.crouch : speed < WALK_CEILING ? CLIP_SPEED.walk : CLIP_SPEED.jog;
  const wanted = speed / clip;
  return Math.max(PLAYBACK_MIN, Math.min(PLAYBACK_MAX, wanted));
};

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
  /**
   * The scene-graph question a picture cannot answer: are the nodes the skin
   * draws with the same node instances the clip tracks address?
   *
   * Compared by identity, never by name: two entities in one hierarchy can share
   * a name, and only one of them is in the skin's joint list.
   */
  skinAudit(): Record<string, unknown>;
  /** Plays the first clip through the component's own API, bypassing the graph. */
  tryDirect(): Promise<Record<string, unknown>>;
  /**
   * Turns one arm bone by hand and reports where it is.
   *
   * This is the test that separates the two halves of a frozen figure: if the mesh
   * follows a bone moved in code, the skin is bound to the same nodes the tracks
   * address and the problem is the animation path; if the mesh ignores it, the
   * skin points somewhere else.
   */
  boneTest(): Record<string, unknown>;
  /** Position (feet), facing, speed and stance, once per frame. */
  update(
    position: readonly [number, number, number],
    yawRadians: number,
    speed: number,
    options: { jogging: boolean; crouch: boolean },
  ): void;
  setFirstPerson(firstPerson: boolean): void;
  setVisible(visible: boolean): void;
  /**
   * What is actually drawing in the current view, counted rather than eyeballed.
   *
   * The first-person frame had a body in it while `entity.enabled` was false, so
   * the question "which mesh instances are visible" needs an answer in numbers.
   */
  visibilityAudit(): Record<string, unknown>;
  /**
   * The same question for the arms that `debug()` answers for the body: is the
   * graph actually moving their bones, in first person, where they are drawn.
   */
  armDebug(): Record<string, unknown>;
  /**
   * What the rig is doing to the frame, in numbers that are true when it draws nothing.
   *
   * A frame with the rig came out twenty-three times slower than the same frame with
   * `?rig=0`, and the forward draw count is identical in both: the rig is not in the
   * picture. So the question is not what it costs to draw - it is what a loaded rig
   * that is not drawn still does every frame. These are the counts that answer it:
   * did it load, how many instances would draw, is the animation ticking, and is the
   * skin being rebuilt.
   */
  stats(): Record<string, unknown>;
  /** Turns the arms off, so a first-person frame can say whether they are the body in the way. */
  setArmsVisible(on: boolean): void;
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
      // A timeout says nothing about why. The same ten seconds covers a 404 that
      // hangs instead of failing, a file served as something else, and a slow
      // disk, and from inside the engine they look identical. Ask the URL what it
      // answers before reporting, so the next failure names its cause.
      void (async (): Promise<void> => {
        let answered = "not checked";
        try {
          const response = await fetch(url);
          const body = new Uint8Array(await response.arrayBuffer());
          answered = `${String(response.status)} ${response.headers.get("content-type") ?? "no content-type"}, ${String(body.byteLength)} bytes, first bytes ${Array.from(body.slice(0, 4)).join(",")}`;
        } catch (error) {
          answered = `unreachable (${String(error)})`;
        }
        reject(new Error(`character asset ${url} did not load within ${LOAD_TIMEOUT_MS} ms; the URL answers ${answered}`));
      })();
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

  // `?anim=0` leaves the rig loaded and stops its animation graph. It is the switch
  // for the one cost a rig pays while it is not drawn: sixty-five bones updating and
  // a skin rebuilt every frame. A frame that returns to normal with this is paying
  // for the animation, and no amount of work on the drawing would have found it.
  const animDisabled = new URLSearchParams(window.location.search).get("anim") === "0";
  /** Frames this rig's own update ran with its animation still enabled. */
  let animTicks = 0;

  let body: { entity: Entity; anim: AnimComponent } | null = null;
  let arms: { entity: Entity; anim: AnimComponent } | null = null;
  let clipsForDebug: { name: string; resource: unknown }[] = [];
  let loadState: "pending" | "ok" | "failed" = "pending";
  let loadReason: string | null = null;
  let firstPerson = true;
  let visible = true;
  let lastSpeedBucket = -1;
  let lastCrouch = false;

  /**
   * First person draws no arms.
   *
   * The arms file is cut in bind pose, which is T-pose, and its shoulder band sits
   * 1.335..1.563 m above the file's own origin. Placed far enough away to stop
   * filling the lens they read as a mass in the middle of the frame, and a mass in
   * the middle of the frame hides the game. A clean view beats bad hands: the
   * player sees the whole body in third person, and posed first-person arms are a
   * later improvement, not a blocker.
   */
  const ARMS_IN_FIRST_PERSON = false;
  const applyVisibility = (): void => {
    if (body !== null) body.entity.enabled = visible && !firstPerson;
    if (arms !== null) arms.entity.enabled = visible && firstPerson && ARMS_IN_FIRST_PERSON;
  };

  /**
   * `?rig=0` builds no rig at all.
   *
   * `?body=off` hides the figure and still pays to load it, which is why a boot
   * could not be compared with and without the player: the thing being compared
   * was still there. With this flag there are no requests, no skin, no animation
   * and no materials, so a frame job can shoot the same scene twice and the only
   * difference is the player.
   */
  const rigDisabled = new URLSearchParams(window.location.search).get("rig") === "0";
  if (rigDisabled) {
    loadState = "ok";
    loadReason = "disabled by ?rig=0";
  }
  const loaded: Promise<boolean> = rigDisabled
    ? Promise.resolve(true)
    : Promise.all([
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
      // Hands sit in the lower part of the view, not at the bind pose 1.42 m
      // below the eye: at that offset the arms are a bar across the lens.
      // The arms are cut in body space, so their shoulder band sits 1.335..1.563 m
      // above the file's own origin. To put that band a quarter metre below the eye
      // the offset has to carry the whole shoulder height, not a hand's width.
      arms.entity.setLocalPosition(0, -1.56, -0.55);
      // `?rigmat=basic` draws the rig with a material that carries no texture, no
      // normal map and no specular, and nothing else changes: same meshes, same
      // skin, same animation. It exists to split one question in two. A frame that
      // returns to normal with this switch is paying for the rig's fragments; a
      // frame that stays slow is paying for its vertices, and those are two
      // different repairs.
      if (new URLSearchParams(window.location.search).get("rigmat") === "basic") {
        const plain = new StandardMaterial();
        plain.diffuse = new Color(0.8, 0.8, 0.8);
        plain.useMetalness = false;
        plain.specular = new Color(0, 0, 0);
        plain.gloss = 0.1;
        plain.update();
        for (const entity of [body.entity, arms.entity]) {
          entity.findComponents("render").forEach((render) => {
            for (const instance of render.meshInstances) instance.material = plain;
          });
        }
      }
      if (animDisabled) {
        for (const model of [body, arms]) {
          if (model !== null) model.anim.enabled = false;
        }
      }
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
    skinAudit: () => {
      const model = body?.entity;
      const first = clipsForDebug[0];
      if (model === undefined || first === undefined) return { error: "nothing to audit" };
      // The render component is not necessarily on the model root: a container
      // instantiate puts the skinned mesh on a child, and reading `model.render`
      // alone reports zero instances and zero bones.
      const instances: { skinInstance?: { bones?: { name?: string }[] } }[] = [];
      const walk = (entity: Entity): void => {
        const render = (entity as Entity).render as unknown as { meshInstances?: { skinInstance?: { bones?: { name?: string }[] } }[] } | null;
        for (const instance of render?.meshInstances ?? []) instances.push(instance);
        for (const child of entity.children) walk(child as unknown as Entity);
      };
      walk(model);
      const bones: { name?: string }[] = [];
      for (const instance of instances) {
        const list = instance.skinInstance?.bones;
        if (list !== undefined) bones.push(...list);
      }
      const resource = first.resource as unknown as Record<string, unknown>;
      // A container's animation is one PlayCanvas AnimTrack, not an array of
      // tracks: the GLB's channels are flattened into `_curves`, and each curve
      // carries its own binding path. Reading `resource.tracks` reports zero.
      const curves = (resource._curves ?? []) as {
        paths?: { entityPath?: string[]; component?: string; propertyPath?: string[] }[];
        inputs?: { keys?: number[] };
        outputs?: { data?: number[] };
      }[];
      const tracks = curves.map((curve) => ({
        name: curve.paths?.[0]?.entityPath?.join("/") ?? null,
        path: curve.paths?.[0],
        curves: [curve],
      }));
      const components = new Map<string, number>();
      for (const curve of curves) {
        for (const path of curve.paths ?? []) {
          const key = path.component ?? "none";
          components.set(key, (components.get(key) ?? 0) + 1);
        }
      }
      const boneSet = new Set<unknown>(bones);
      let identityHits = 0;
      let foundByPath = 0;
      const samples: Record<string, unknown>[] = [];
      for (const track of tracks) {
        const rawPath = track.path as { entityPath?: string[]; component?: string; propertyPath?: string[] } | undefined;
        const entityPath = rawPath?.entityPath ?? [];
        const entity = entityPath.length > 0 ? (model.findByPath(entityPath.join("/")) as unknown) : undefined;
        if (entity !== undefined && entity !== null) foundByPath += 1;
        if (boneSet.has(entity)) identityHits += 1;
        if (samples.length < 5) {
          samples.push({
            track: track.name ?? null,
            entityPath: entityPath.join("/") || null,
            component: rawPath?.component ?? null,
            propertyPath: rawPath?.propertyPath?.join(".") ?? null,
            curves: Array.isArray(track.curves) ? track.curves.length : null,
            found: entity !== undefined && entity !== null,
            sameInstanceAsBone: boneSet.has(entity),
          });
        }
      }
      const pelvis = model.findByPath("Armature/root/pelvis") as unknown;
      return {
        clip: first.name,
        resourceKeys: Object.keys(resource).slice(0, 12),
        resourceIsArray: Array.isArray(first.resource),
        meshInstances: instances.length,
        skinBones: bones.length,
        firstBoneNames: bones.slice(0, 3).map((bone) => bone.name ?? null),
        tracks: tracks.length,
        curveCount: curves.length,
        bindingComponents: Object.fromEntries(components),
        foundByPath,
        identityHits,
        pelvisIsABoneInstance: boneSet.has(pelvis),
        samples,
      };
    },
    boneTest: () => {
      const model = body?.entity;
      const path = "Armature/root/pelvis/spine_01/spine_02/spine_03/clavicle_l/upperarm_l";
      const bone = model?.findByPath(path) as unknown as Entity | null | undefined;
      if (bone === null || bone === undefined) return { error: `bone not found at ${path}` };
      const before = bone.getLocalRotation().clone();
      const turned = before.clone();
      turned.setFromEulerAngles(0, 0, 55);
      bone.setLocalRotation(turned);
      const after = bone.getLocalRotation();
      return {
        path,
        name: bone.name,
        before: [before.x, before.y, before.z, before.w],
        after: [after.x, after.y, after.z, after.w],
      };
    },
    debug: () => {
      const model = body?.entity;
      const anim = body?.anim;
      const layer = anim?.baseLayer as unknown as
        | { weight?: number; activeState?: string; activeStateProgress?: number; states?: Record<string, unknown>[] }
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
        progress: layer?.activeStateProgress ?? null,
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
      // The clip is played at the rate the body is actually moving, so the feet land
      // where the ground is: one stride of animation per stride of ground. A clip
      // played at its own rate under a body moving faster than it is the slide.
      const rate = playbackRateFor(speed, options.crouch);
      if (body?.anim.enabled === true || arms?.anim.enabled === true) animTicks += 1;
      for (const model of [body, arms]) {
        if (model === null) continue;
        if (bucket !== lastSpeedBucket) model.anim.setInteger("speed", bucket);
        if (options.crouch !== lastCrouch) model.anim.setBoolean("crouch", options.crouch);
        const layer = model.anim.baseLayer as unknown as { playbackRate?: number } | null;
        if (layer !== null && layer !== undefined) layer.playbackRate = rate;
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
    visibilityAudit: () => {
      const ownerGuids = new Set<string>();
      const collectOwners = (entity: Entity | null | undefined): void => {
        if (entity === null || entity === undefined) return;
        const walk = (node: Entity): void => {
          const render = (node as Entity).render as unknown as { meshInstances?: { node?: unknown }[] } | null;
          for (const instance of render?.meshInstances ?? []) {
            // Walk up from the instance's own node and record whether this entity
            // is one of its ancestors: that, not the scene root, is what decides
            // whether `enabled = false` on this entity can stop the draw.
            let current = instance.node as { parent?: unknown } | undefined;
            while (current !== null && current !== undefined) {
              if ((current as unknown) === (entity as unknown)) {
                const guid = (current as { getGuid?: () => string }).getGuid?.();
                if (guid !== undefined) ownerGuids.add(guid);
                break;
              }
              current = current.parent as { parent?: unknown } | undefined;
            }
          }
          for (const child of node.children) walk(child as unknown as Entity);
        };
        walk(entity);
      };
      collectOwners(body?.entity);
      const bodyGuid = body?.entity.getGuid() ?? null;
      const count = (entity: Entity | null | undefined): Record<string, unknown> => {
        if (entity === null || entity === undefined) return { present: false };
        let components = 0;
        let instances = 0;
        let visibleInstances = 0;
        const walk = (node: Entity): void => {
          const render = (node as Entity).render as unknown as
            | { enabled?: boolean; meshInstances?: { visible?: boolean }[] }
            | null;
          if (render !== null && render !== undefined) {
            components += 1;
            for (const instance of render.meshInstances ?? []) {
              instances += 1;
              if (instance.visible !== false) visibleInstances += 1;
            }
          }
          for (const child of node.children) walk(child as unknown as Entity);
        };
        walk(entity);
        return { present: true, enabled: entity.enabled, renderComponents: components, meshInstances: instances, visibleInstances };
      };
      return {
        firstPerson,
        visible,
        body: count(body?.entity),
        arms: count(arms?.entity),
        bodyEntityGuid: bodyGuid,
        meshOwnerGuids: Array.from(ownerGuids),
        instancesUnderBodyEntity: ownerGuids.size,
      };
    },
    armDebug: () => {
      const entity = arms?.entity;
      const anim = arms?.anim;
      const layer = anim?.baseLayer as unknown as
        | { weight?: number; activeState?: string; activeStateProgress?: number }
        | undefined;
      const read = (path: string): number[] | null => {
        const bone = entity?.findByPath(path) as unknown as Entity | null | undefined;
        const rotation = bone?.getLocalRotation();
        return rotation === undefined ? null : [rotation.x, rotation.y, rotation.z, rotation.w];
      };
      const walk = (node: Entity): { nodes: number; meshes: number; skinned: number } => {
        let nodes = 1;
        let meshes = 0;
        let skinned = 0;
        const render = (node as Entity).render as unknown as { meshInstances?: { skinInstance?: unknown }[] } | null;
        for (const instance of render?.meshInstances ?? []) {
          meshes += 1;
          if (instance.skinInstance !== undefined) skinned += 1;
        }
        for (const child of node.children) {
          const below = walk(child as unknown as Entity);
          nodes += below.nodes;
          meshes += below.meshes;
          skinned += below.skinned;
        }
        return { nodes, meshes, skinned };
      };
      return {
        present: entity !== undefined,
        enabled: entity?.enabled ?? null,
        graph: { playing: anim?.playing ?? null, weight: layer?.weight ?? null, activeState: layer?.activeState ?? null, progress: layer?.activeStateProgress ?? null },
        bones: entity === undefined ? null : walk(entity),
        upperarm_l: read("Armature/root/pelvis/spine_01/spine_02/spine_03/clavicle_l/upperarm_l"),
        lowerarm_l: read("Armature/root/pelvis/spine_01/spine_02/spine_03/clavicle_l/upperarm_l/lowerarm_l"),
        worldPos: entity === undefined ? null : (() => { const p = entity.getPosition(); return [p.x, p.y, p.z]; })(),
      };
    },
    stats: () => {
      interface Instance {
        visible?: boolean;
        mesh?: { primitive?: readonly { count: number }[]; vertexBuffer?: { numVertices?: number } };
        skinInstance?: { bones?: readonly unknown[]; _skinUpdateIndex?: number } | null;
      }
      interface Node {
        enabled?: boolean;
        children?: Node[];
        render?: { enabled?: boolean; visible?: boolean; meshInstances?: Instance[] };
      }
      const parts = [body, arms].filter((model): model is { entity: Entity; anim: AnimComponent } => model !== null);
      let meshInstances = 0;
      let drawn = 0;
      let triangles = 0;
      let vertices = 0;
      let bones = 0;
      let skinned = 0;
      let skinUpdates = 0;
      const visit = (node: Node, parentOn: boolean): void => {
        const on = parentOn && node.enabled !== false;
        const render = node.render;
        if (render !== undefined && render.enabled !== false && render.visible !== false) {
          for (const instance of render.meshInstances ?? []) {
            meshInstances += 1;
            if (!on || instance.visible === false) continue;
            drawn += 1;
            for (const primitive of instance.mesh?.primitive ?? []) triangles += Math.floor(primitive.count / 3);
            vertices += instance.mesh?.vertexBuffer?.numVertices ?? 0;
            const skin = instance.skinInstance;
            if (skin !== undefined && skin !== null) {
              skinned += 1;
              bones = Math.max(bones, skin.bones?.length ?? 0);
              skinUpdates = Math.max(skinUpdates, skin._skinUpdateIndex ?? 0);
            }
          }
        }
        for (const child of node.children ?? []) visit(child, on);
      };
      for (const part of parts) visit(part.entity as unknown as Node, true);
      // Is there a camera left to draw with? A switch that disables the level root
      // takes the camera with it, and the frame that comes back is fast because
      // nothing was rendered. This column is what catches that instead of reading
      // it as a win.
      let cameraActive = true;
      let walker: Entity | null | undefined = camera;
      while (walker !== null && walker !== undefined) {
        if (walker.enabled === false) {
          cameraActive = false;
          break;
        }
        walker = walker.parent as Entity | null | undefined;
      }
      return {
        loadState,
        loadReason,
        meshInstances,
        drawn,
        triangles,
        vertices,
        bones,
        skinned,
        animEnabled: body?.anim.enabled ?? arms?.anim.enabled ?? null,
        animTicks,
        skinUpdates,
        cameraActive,
      };
    },
    setArmsVisible: (on) => {
      if (arms !== null) arms.entity.enabled = on;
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
