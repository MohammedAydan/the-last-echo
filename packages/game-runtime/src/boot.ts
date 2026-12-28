/**
 * Runtime entry point shared by the browser dev build and the Tauri shell.
 * Boot order is fixed: data contract -> scene -> engine start. Nothing renders
 * before the level has passed validation.
 */
import { ADDRESS_CLAMP_TO_EDGE, ADDRESS_REPEAT, Application, Asset, Entity, EnvLighting, FILTER_NEAREST, FILLMODE_FILL_WINDOW, PIXELFORMAT_RGBA8, RESOLUTION_AUTO, TEXTURETYPE_RGBE, Texture, type Material, type StandardMaterial } from "playcanvas";
import { createInitialStoryState, type AssetRegistry, type ContractIssue } from "@echo/shared-contracts";
import type { SaveStore } from "@echo/persistence";
import type { ResolvedLevel } from "@echo/level-loader";
import { loadRuntimeData, createResolver } from "./level-source.js";
import { createDefaultInteractions } from "@echo/gameplay";
import { buildScene, type SceneHandle } from "./scene.js";
import { installBenchApi, type BenchApi } from "./bench/harness.js";
import { createPlayerRuntime, type PlayerRuntime } from "./player-runtime.js";
import { createInteractionRuntime, type InteractionRuntime } from "./interaction-runtime.js";
import { createThreatRuntime, type ThreatRuntime } from "./threat-runtime.js";
import { createSaveRuntime, SaveLoadError, type SaveRuntime } from "./save-runtime.js";
import { createHostSaveStore } from "./save-stores.js";
import { captureEnvironment } from "./bench/collector.js";
import { attachCostProbe, type CostProbe } from "./bench/cost.js";
import { createLodController, type LodController, type LodObject, type LodTier } from "./visuals/lod.js";
import { createShadowBudget } from "./visuals/shadow-budget.js";
import { createAudioRuntime, type AudioRuntime } from "./audio-runtime.js";
import { createRecorderRuntime, type RecorderRuntime } from "./recorder-runtime.js";
import { createMusicRuntime, type MusicRuntime } from "./music-runtime.js";
import type { AssetId } from "@echo/shared-contracts";

export interface AppStatus {
  readonly state: "booting" | "ready" | "error";
  readonly levelId: string | null;
  readonly entityCount: number;
  readonly frameCount: number;
  readonly issues: readonly ContractIssue[];
  readonly warnings: readonly ContractIssue[];
  readonly glRenderer: string | null;
}

/** The live object behind window.__ECHO_APP__; one reference, mutated in place. */
interface MutableAppStatus {
  state: "booting" | "ready" | "error";
  levelId: string | null;
  entityCount: number;
  frameCount: number;
  issues: readonly ContractIssue[];
  warnings: readonly ContractIssue[];
  glRenderer: string | null;
}

export class GameBootError extends Error {
  constructor(
    message: string,
    readonly issues: readonly ContractIssue[],
  ) {
    super(message);
    this.name = "GameBootError";
  }
}

export interface BootOptions {
  readonly canvas: HTMLCanvasElement;
  /** Path inside data/levels/, default giza/GIZA_FIELD_BASE.level.json. */
  readonly levelFile?: string;
  /** Release builds set this so a pending asset fails the boot. */
  readonly requireReadyAssets?: boolean;
  /** Chapter name written into a save, default "prologue". */
  readonly chapter?: string;
  /** Where saves go. Defaults to the host store: Rust on desktop, localStorage in a browser. */
  readonly saveStore?: SaveStore;
  /** Slot to load right after the level is ready. */
  readonly resumeSlot?: string;
}

export interface GameHandle {
  readonly app: Application;
  readonly player: PlayerRuntime | null;
  readonly interaction: InteractionRuntime | null;
  readonly threat: ThreatRuntime | null;
  readonly audio: AudioRuntime;
  readonly recorder: RecorderRuntime | null;
  readonly music: MusicRuntime;
  readonly save: SaveRuntime;
  readonly level: ResolvedLevel;
  readonly scene: SceneHandle;
  readonly bench: BenchApi;
  readonly cost: CostProbe;
  readonly lod: LodController;
  readonly status: AppStatus;
  dispose(): void;
}

const publishStatus = (status: MutableAppStatus): void => {
  window.__ECHO_APP__ = status;
};

/**
 * Loads a GLB for every placed entity whose asset is ready. Pending assets are
 * left to the scene builder, which draws a stand-in volume instead.
 */
const loadEntityAssets = async (app: Application, level: ResolvedLevel): Promise<Map<string, Entity>> => {
  const instances = new Map<string, Entity>();
  for (const entity of level.entities) {
    if (entity.asset.status !== "ready") continue;
    if (entity.asset.kind !== "prop" && entity.asset.kind !== "env") continue;

    const asset = new Asset(`asset:${entity.asset.assetId}`, "container", { url: entity.asset.url });
    await new Promise<void>((resolve, reject) => {
      asset.once("load", () => resolve());
      asset.once("error", (error: unknown) => reject(new GameBootError(`could not load ${entity.asset.url}: ${String(error)}`, [])));
      app.assets.add(asset);
      app.assets.load(asset);
    });
    const container = asset.resource as { instantiateRenderEntity?: () => Entity };
    if (typeof container.instantiateRenderEntity !== "function") {
      throw new GameBootError(`asset ${entity.asset.assetId} is not a scene container`, []);
    }
    instances.set(entity.id, container.instantiateRenderEntity());
  }
  return instances;
};


/**
 * Loads a GLB for every structure that names a model, before the scene is
 * built, so a structure never exists as a collider without a body and nothing
 * pops in after the first frame. A model that passed validation but fails to
 * load is a hard error naming the structure: falling back to procedural
 * geometry would ship a box where a tent belongs and nobody would notice.
 */
const loadStructureAssets = async (
  app: Application,
  level: ResolvedLevel,
  registry: AssetRegistry,
): Promise<Map<string, Entity>> => {
  const instances = new Map<string, Entity>();
  const resolver = createResolver(registry);
  for (const structure of level.manifest.structures ?? []) {
    if (structure.model === undefined) continue;
    const resolved = resolver.resolve(structure.model as AssetId, { requireReady: true });
    if (!resolved.ok) {
      throw new GameBootError(`structure "${structure.id}": ${resolved.error.message}`, []);
    }
    const asset = new Asset(`asset:${structure.model}`, "container", { url: resolved.value.url });
    await new Promise<void>((resolve, reject) => {
      asset.once("load", () => resolve());
      asset.once("error", (error: unknown) =>
        reject(new GameBootError(`structure "${structure.id}": could not load ${resolved.value.url}: ${String(error)}`, [])),
      );
      app.assets.add(asset);
      app.assets.load(asset);
    });
    const container = asset.resource as { instantiateRenderEntity?: () => Entity };
    if (typeof container.instantiateRenderEntity !== "function") {
      throw new GameBootError(`structure "${structure.id}": ${resolved.value.url} is not a scene container`, []);
    }
    instances.set(structure.id, container.instantiateRenderEntity());
  }
  return instances;
};


/** The material quads the library ships: a 1 m plane carrying one PBR set. */
const MATERIAL_SLOTS = {
  ground: "mat.sand.desert_01",
  cut: "mat.sand.excavated_01",
} as const;

export type MaterialOverrides = Partial<Record<keyof typeof MATERIAL_SLOTS, StandardMaterial>>;

/**
 * Loads a PBR set from the library by taking the material off its 1 m quad.
 * Absent from the registry means the procedural material stays, so a tree
 * without the library still draws exactly as it did.
 */
const loadMaterialAssets = async (app: Application, registry: AssetRegistry): Promise<MaterialOverrides> => {
  const overrides: MaterialOverrides = {};
  const resolver = createResolver(registry);
  for (const [slot, assetId] of Object.entries(MATERIAL_SLOTS) as [keyof typeof MATERIAL_SLOTS, string][]) {
    const resolved = resolver.resolve(assetId as AssetId, { requireReady: true });
    if (!resolved.ok) continue;
    const asset = new Asset(`asset:${assetId}`, "container", { url: resolved.value.url });
    await new Promise<void>((resolve, reject) => {
      asset.once("load", () => resolve());
      asset.once("error", (error: unknown) => reject(new GameBootError(`material ${assetId}: could not load: ${String(error)}`, [])));
      app.assets.add(asset);
      app.assets.load(asset);
    });
    const container = asset.resource as { instantiateRenderEntity?: () => Entity };
    if (typeof container.instantiateRenderEntity !== "function") {
      throw new GameBootError(`material ${assetId}: not a scene container`, []);
    }
    const quad = container.instantiateRenderEntity();
    const source = quad.render?.meshInstances[0]?.material;
    if (source !== undefined && source !== null) overrides[slot] = source as unknown as StandardMaterial;
    quad.destroy();
  }
  return overrides;
};


export interface SkyTextures {
  /** Cubemap the skybox draws. */
  readonly skybox: Texture;
  /** Pre-filtered environment atlas the scene lights against. */
  readonly atlas: Texture;
  /**
   * Power of two the skybox cubemap was divided by before the bake, so the
   * scene can multiply it back. 1 means the sky fitted in range as it was.
   */
  readonly exposure: number;
}

/**
 * The engine bakes the skybox into an 8-bit RGBA cubemap, so every radiance
 * above 1.0 clips at bake time: the sun arrives as a flat white disc and the
 * dawn glow loses its falloff. Dimming the sky afterwards, which is what the
 * scene used to do, cannot bring back values that were already destroyed.
 *
 * The HDR is stored as RGBE, where the fourth byte is a shared exponent, so
 * dividing the whole map by a power of two is a byte operation on that
 * exponent: nothing is decoded, nothing is re-quantised, and every value keeps
 * its exact ratio to the others. The factor goes back to the scene as
 * `skyboxIntensity`, so the sky reaches the frame at its true radiance with the
 * gradient intact.
 *
 * The copy matters: the atlas is built from this texture too, so the original
 * stays untouched for anything that reads it later.
 */
const preExposedSky = (source: Texture, device: unknown): { texture: Texture; exposure: number } => {
  const level = source.lock() as unknown;
  if (!(level instanceof Uint8Array) || level.length < 4) {
    source.unlock();
    return { texture: source, exposure: 1 };
  }
  const copy = new Uint8Array(level.length);
  copy.set(level);
  source.unlock();
  let maxExponent = 0;
  for (let i = 3; i < copy.length; i += 4) {
    const exponent = copy[i] as number;
    if (exponent > maxExponent) maxExponent = exponent;
  }
  // value = (mantissa / 256) * 2 ** (exponent - 128), so an exponent of 136
  // puts the largest mantissa just under 1.0. The map is only divided as far as
  // it must be: every stop of division spends a stop of the 8-bit range, and
  // dividing by the sun's own 1024 leaves the glow band with a handful of codes
  // and rings it. Three stops of headroom above 1.0 keep the sun and its
  // immediate glare and leave the rest of the sky its precision.
  const HEADROOM_STOPS = 3;
  const shift = Math.max(0, maxExponent - (136 + HEADROOM_STOPS));
  if (shift > 0) {
    for (let i = 3; i < copy.length; i += 4) {
      const exponent = (copy[i] as number) - shift;
      copy[i] = exponent > 0 ? exponent : 0;
    }
  }
  const texture = new Texture(device as never, {
    name: "sky-equirect-pre-exposed",
    width: source.width,
    height: source.height,
    levels: [copy],
    format: PIXELFORMAT_RGBA8,
    type: TEXTURETYPE_RGBE,
    srgb: false,
    mipmaps: false,
    addressU: ADDRESS_REPEAT,
    addressV: ADDRESS_CLAMP_TO_EDGE,
    minFilter: FILTER_NEAREST,
    magFilter: FILTER_NEAREST,
  });
  texture.upload();
  return { texture, exposure: 2 ** shift };
};

/**
 * The level's sky, if it names one. The HDR loads as an equirectangular
 * texture; the engine reprojects it into a cubemap for the skybox and a
 * pre-filtered atlas for image-based lighting, which is what gives cloth and
 * metal their reflections and the ground its bounce. A manifest without an
 * `environment` block keeps the procedural dome.
 */
const loadSkyTextures = async (
  app: Application,
  level: ResolvedLevel,
  registry: AssetRegistry,
): Promise<SkyTextures | null> => {
  const environment = level.manifest.environment;
  if (environment === undefined || environment.skyAsset === null) return null;
  const resolver = createResolver(registry);
  const resolved = resolver.resolve(environment.skyAsset as AssetId, { requireReady: true });
  if (!resolved.ok) return null;
  const asset = new Asset(`asset:${environment.skyAsset}`, "texture", { url: resolved.value.url });
  await new Promise<void>((resolve, reject) => {
    asset.once("load", () => resolve());
    asset.once("error", (error: unknown) => reject(new GameBootError(`sky ${environment.skyAsset}: ${String(error)}`, [])));
    app.assets.add(asset);
    app.assets.load(asset);
  });
  const equirect = asset.resource as Texture | undefined;
  if (equirect === undefined) return null;
  // The atlas first: it is a float format and keeps the true radiance, so it
  // must not see the pre-exposed texture.
  // Both products come from the pre-exposed texture. The engine scales the
  // environment sample by `skyboxIntensity` too (`processEnvironment` is shared
  // by the skybox and the image-based lighting), so the two have to sit on the
  // same scale or the world is lit 1024 times too hard.
  const pre = preExposedSky(equirect, app.graphicsDevice);
  const skybox = EnvLighting.generateSkyboxCubemap(pre.texture);
  const lighting = EnvLighting.generateLightingSource(pre.texture);
  const atlas = EnvLighting.generateAtlas(lighting, { size: 512 });
  return { skybox, atlas, exposure: pre.exposure };
};


/**
 * Loads the lighter variants of every placed asset that has them and hands the
 * set to the switch. Variants are siblings of the placed entity, at the same
 * transform, disabled until the switch asks for them: the level places one
 * object and the runtime chooses which copy of it to draw.
 */
const loadLodVariants = async (
  app: Application,
  level: ResolvedLevel,
  instances: ReadonlyMap<string, Entity>,
  root: Entity,
): Promise<LodObject[]> => {
  const objects: LodObject[] = [];
  const radiusOf = (entity: Entity): number => {
    let radius = 0;
    entity.forEach((node) => {
      const render = (node as Entity & { render?: { meshInstances: { aabb: { halfExtents: { x: number; y: number; z: number } } }[] } }).render;
      if (render === undefined) return;
      for (const instance of render.meshInstances) {
        const half = instance.aabb.halfExtents;
        radius = Math.max(radius, Math.hypot(half.x, half.y, half.z));
      }
    });
    return radius;
  };

  for (const entity of level.entities) {
    const lods = entity.asset.lods ?? [];
    const l0 = instances.get(entity.id);
    if (l0 === undefined || lods.length === 0) continue;

    const variants: { level: LodTier; entity: Entity }[] = [];
    for (const lod of lods) {
      const asset = new Asset(`lod:${entity.asset.assetId}:${lod.level}`, "container", { url: lod.url });
      try {
        await new Promise<void>((resolve, reject) => {
          asset.once("load", () => resolve());
          asset.once("error", (error: unknown) => reject(new Error(String(error))));
          app.assets.add(asset);
          app.assets.load(asset);
        });
      } catch {
        // A variant that will not load is not a reason to fail the level: the
        // object simply stays at full detail, which is the correct fallback.
        continue;
      }
      const container = asset.resource as { instantiateRenderEntity?: () => Entity };
      if (typeof container.instantiateRenderEntity !== "function") continue;
      const variant = container.instantiateRenderEntity();
      // A variant GLB carries its own copy of the material textures. Drawing
      // with L0's materials instead keeps the variant at L0's texture cost
      // instead of adding a second copy of every map to VRAM, and the swap
      // happens before the variant is ever enabled, so its own textures are
      // never uploaded.
      const l0Materials: Material[] = [];
      l0.forEach((node) => {
        const render = (node as Entity & { render?: { meshInstances?: { material: Material | null }[] } }).render;
        for (const instance of render?.meshInstances ?? []) {
          if (instance.material !== null) l0Materials.push(instance.material);
        }
      });
      let materialIndex = 0;
      variant.forEach((node) => {
        const render = (node as Entity & { render?: { meshInstances?: { material: Material | null }[] } }).render;
        for (const instance of render?.meshInstances ?? []) {
          const material = l0Materials[materialIndex % l0Materials.length];
          if (l0Materials.length === 0 || material === undefined) continue;
          instance.material = material;
          materialIndex += 1;
        }
      });
      variant.setPosition(l0.getPosition());
      variant.setEulerAngles(l0.getEulerAngles());
      const scale = entity.scale ?? 1;
      variant.setLocalScale(scale, scale, scale);
      variant.forEach((node) => {
        const renderable = node as Entity & { render?: { castShadows: boolean; receiveShadows: boolean } };
        if (renderable.render !== undefined) {
          renderable.render.castShadows = true;
          renderable.render.receiveShadows = true;
        }
      });
      root.addChild(variant);
      variants.push({ level: lod.level as LodTier, entity: variant });
    }
    if (variants.length === 0) continue;
    objects.push({ id: entity.id, l0, radius: Math.max(0.1, radiusOf(l0)), variants });
  }
  return objects;
};

export const mountGame = async (options: BootOptions): Promise<GameHandle> => {
  const status: MutableAppStatus = {
    state: "booting",
    levelId: null,
    entityCount: 0,
    frameCount: 0,
    issues: [],
    warnings: [],
    glRenderer: null,
  };
  publishStatus(status);

  // Where boot time goes. Each mark is a wall-clock timestamp; the capture
  // tools read them and report the stages, so "boot is slow" is never a guess.
  const bootMarks: Array<{ stage: string; atMs: number }> = [];
  const mark = (stage: string): void => {
    bootMarks.push({ stage, atMs: Math.round(performance.now()) });
  };
  mark("start");

  const interactions = createDefaultInteractions();
  const data = await loadRuntimeData({
    levelFile: options.levelFile ?? "giza/GIZA_FIELD_BASE.level.json",
    interactions,
    ...(options.requireReadyAssets === undefined ? {} : { requireReadyAssets: options.requireReadyAssets }),
  });

  if (!data.ok) {
    status.state = "error";
    status.issues = data.error;
    throw new GameBootError(
      `level data failed validation: ${data.error.map((problem) => `${problem.path} ${problem.code}`).join("; ")}`,
      data.error,
    );
  }

  // Capture mode (?capture=1) keeps the drawing buffer so a screenshot tool can
  // read pixels after the frame. It is off for normal play.
  const captureMode = new URLSearchParams(window.location.search).has("capture");
  const app = new Application(options.canvas, {
    graphicsDeviceOptions: { preserveDrawingBuffer: captureMode },
  });
  app.setCanvasFillMode(FILLMODE_FILL_WINDOW);
  app.setCanvasResolution(RESOLUTION_AUTO);
  window.addEventListener("resize", () => app.resizeCanvas());

  mark("level-data");
  const instances = await loadEntityAssets(app, data.value.level);
  mark("entity-assets");
  const structureInstances = await loadStructureAssets(app, data.value.level, data.value.registry);
  mark("structure-assets");
  const materialOverrides = await loadMaterialAssets(app, data.value.registry);
  mark("material-assets");
  const skyTextures = await loadSkyTextures(app, data.value.level, data.value.registry);
  mark("sky");
  const scene = buildScene(app, data.value.level, instances, structureInstances, materialOverrides, skyTextures);
  mark("scene-build");

  app.on("update", () => {
    status.frameCount += 1;
  });

  // Per-frame cost, recorded from the first frame. Measurement only: it reads
  // engine counters and the browser's resource timing, and draws nothing.
  const cost: CostProbe = attachCostProbe(app);

  // Level of detail: the variants are loaded here, once, and the switch decides
  // per frame which copy each object draws.
  const lodObjects = await loadLodVariants(app, data.value.level, instances, scene.root);
  mark("lod-variants");
  const lod = createLodController({
    camera: scene.camera,
    viewportHeight: () => app.graphicsDevice.height,
    fov: scene.camera.camera?.fov ?? 68,
    objects: lodObjects,
  });
  app.on("update", () => lod.update());

  // Shadow casters by distance: the probe had 589 of 1,144 draw calls in the
  // shadow pass, every mesh in the level casting into a map with no resolution
  // for most of them.
  // Data-driven, not tuned for this camp: the level says how far shadows reach
  // and how small a caster may be, and the registry may override either per
  // asset. A rebuilt scene inherits the mechanism, not the numbers.
  const overrides = new Map<string, boolean>();
  for (const entity of data.value.level.entities) {
    if (entity.asset.shadowCaster !== undefined) overrides.set(entity.id, entity.asset.shadowCaster);
  }
  const shadows = createShadowBudget({
    root: scene.root,
    camera: scene.camera,
    distance: data.value.level.manifest.environment?.shadowDistance ?? 45,
    minExtent: data.value.level.manifest.environment?.shadowMinExtent ?? 0.6,
    overrides,
  });
  // Once, not per frame: changing casters every frame invalidates the shadow
  // map and forces it to re-render, which measured worse than leaving every
  // caster on (1,345 draw calls against 1,144). The level is static, so the
  // decision is static too.
  shadows.update();

  app.start();

  status.glRenderer = captureEnvironment(app, options.canvas).glRenderer;
  // Capture mode exposes the engine so a capture tool can inspect what the
  // renderer actually did (shadow map state, draw counts) instead of guessing.
  if (captureMode) {
    (window as unknown as Record<string, unknown>)["__ECHO_ENGINE__"] = app;
  }

  const player =
    (data.value.level.manifest.colliders ?? []).length > 0
      ? createPlayerRuntime({
          app,
          canvas: options.canvas,
          level: data.value.level,
          camera: scene.camera,
          interactions,
        })
      : null;

  const interaction =
    player === null
      ? null
      : createInteractionRuntime({
          app,
          player,
          interactions,
          levelId: data.value.level.manifest.levelId,
          promptElement: document.getElementById("echo-prompt"),
        });

  const threat =
    player === null || interaction === null
      ? null
      : createThreatRuntime({
          app,
          story: interaction.story,
          playerPosition: () => player.snapshot().position,
        });

  // The recorder and any later station write story events through this hook.
  if (interaction !== null) window.__ECHO_STORY__ = interaction.story;

  const resolver = createResolver(data.value.registry);
  const audio = createAudioRuntime({
    app,
    level: data.value.level,
    assetUrl: (assetId: string) => {
      const resolved = resolver.resolve(assetId as AssetId);
      return resolved.ok ? resolved.value.url : null;
    },
    listener: () => ({
      position: [scene.camera.getPosition().x, scene.camera.getPosition().y, scene.camera.getPosition().z] as const,
      forward: [scene.camera.forward.x, scene.camera.forward.y, scene.camera.forward.z] as const,
    }),
  });
  options.canvas.addEventListener("click", () => {
    void audio.unlock();
  });
  window.addEventListener("pointerdown", () => {
    void audio.unlock();
  });

  const recorder =
    player === null
      ? null
      : createRecorderRuntime({
          app,
          level: data.value.level,
          audio,
          player,
        });

  // Music is one voice, directed by the beats the player causes. Nothing here
  // layers a cue under a cue; the level theme is the only thing left running.
  const music = createMusicRuntime({ app, audio });

  const startedAt = performance.now();
  const save = createSaveRuntime({
    levelId: data.value.level.manifest.levelId,
    chapter: options.chapter ?? "prologue",
    player,
    story: () => (interaction === null ? createInitialStoryState() : interaction.state()),
    restoreStory: (state) => {
      interaction?.story.restore(state);
    },
    evidence: () => (interaction === null ? [] : interaction.history()),
    recorder:
      recorder === null
        ? undefined
        : {
            capture: () => recorder.clips(),
            restore: (clips, selected) => {
              recorder.restore(clips, selected);
            },
          },
    playtimeSeconds: () => (performance.now() - startedAt) / 1000,
    store: options.saveStore ?? createHostSaveStore(),
  });

  // One autosave per completed interaction: a safe point the player reached
  // rather than a timer that fires while they are mid-sentence.
  app.on("echo:interaction", () => {
    void save.autosave();
  });

  const resumeSlot = options.resumeSlot ?? new URLSearchParams(window.location.search).get("load") ?? undefined;
  const resumeIssues: ContractIssue[] = [];
  if (resumeSlot !== undefined && resumeSlot.length > 0) {
    try {
      const restored = await save.load(resumeSlot);
      resumeIssues.push(...restored.warnings);
    } catch (error) {
      if (error instanceof SaveLoadError) resumeIssues.push(...error.issues);
      else throw error;
    }
  }

  window.__ECHO_SAVE__ = save;
  window.__ECHO_MUSIC__ = music;

  const bench = installBenchApi({
    app,
    canvas: options.canvas,
    levelId: data.value.level.manifest.levelId,
    entityCount: data.value.level.entities.length,
  });

  mark("ready");
  (globalThis as { __ECHO_BOOT__?: unknown }).__ECHO_BOOT__ = bootMarks;
  status.state = "ready";
  status.levelId = data.value.level.manifest.levelId;
  status.entityCount = data.value.level.entities.length;
  status.warnings = [...data.value.warnings, ...resumeIssues];

  return {
    app,
    player,
    interaction,
    threat,
    audio,
    music,
    recorder,
    save,
    level: data.value.level,
    scene,
    bench,
    cost,
    lod,
    status,
    dispose: () => {
      lod.dispose();
      cost.stop();
      recorder?.dispose();
      music.dispose();
      audio.dispose();
      threat?.dispose();
      app.destroy();
      scene.dispose();
    },
  };
};
