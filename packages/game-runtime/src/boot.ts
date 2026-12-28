/**
 * Runtime entry point shared by the browser dev build and the Tauri shell.
 * Boot order is fixed: data contract -> scene -> engine start. Nothing renders
 * before the level has passed validation.
 */
import { Application, Asset, Entity, EnvLighting, FILLMODE_FILL_WINDOW, RESOLUTION_AUTO, type StandardMaterial, type Texture } from "playcanvas";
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
  const pending: { readonly id: string; readonly asset: Asset }[] = [];
  for (const entity of level.entities) {
    if (entity.asset.status !== "ready") continue;
    if (entity.asset.kind !== "prop" && entity.asset.kind !== "env") continue;
    const asset = new Asset(`asset:${entity.asset.assetId}`, "container", { url: entity.asset.url });
    app.assets.add(asset);
    pending.push({ id: entity.id, asset });
  }
  // Every GLB is fetched at once and the boot waits for the slowest, not for
  // the sum. Loaded one after another, a level of a hundred props spent most of
  // its boot queueing, which on a software renderer is the difference between
  // a capture and a timeout.
  await Promise.all(
    pending.map(
      ({ id, asset }) =>
        new Promise<void>((resolve, reject) => {
          asset.once("load", () => resolve());
          asset.once("error", (error: unknown) => reject(new GameBootError(`could not load entity "${id}" (${asset.name}): ${String(error)}`, [])));
          app.assets.load(asset);
        }),
    ),
  );
  for (const { id, asset } of pending) {
    const container = asset.resource as { instantiateRenderEntity?: () => Entity };
    if (typeof container.instantiateRenderEntity !== "function") {
      throw new GameBootError(`asset ${asset.name} is not a scene container`, []);
    }
    instances.set(id, container.instantiateRenderEntity());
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
  ground: "mat.ground.dirt_01",
  cut: "mat.ground.dirt_01",
  // The floor's second pass: the same scan turned ninety degrees, laid over the
  // first at 40 per cent. One scan tiled across a floor reads as a printed
  // pattern; two passes that never line up read as ground.
  groundSecond: "mat.ground.dirt_02",
  // The cut faces are rock, not sand: Giza is a limestone plateau and the walls
  // of every hole in it are pale stone. This set is a bare rock face with no
  // bedding and no block courses, and it ships a displacement map the build
  // bakes the normal, the occlusion and the mesh relief from.
  stone: "mat.stone.sandstone_01",
  // The camp's own surfaces: sun-bleached planks, jute canvas, hessian, rusty
  // steel and coir. Procedural maps gave these one flat colour each, which is
  // what made a tent read as a painted box.
  timber: "mat.timber.weathered_01",
  canvas: "mat.fabric.canvas_01",
  tarp: "mat.fabric.tarp_01",
  steel: "mat.steel.rusty_01",
  rope: "mat.rope.coir_01",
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
}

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
  const skybox = EnvLighting.generateSkyboxCubemap(equirect);
  const lighting = EnvLighting.generateLightingSource(equirect);
  const atlas = EnvLighting.generateAtlas(lighting, { size: 512 });
  return { skybox, atlas };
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

  const instances = await loadEntityAssets(app, data.value.level);
  const structureInstances = await loadStructureAssets(app, data.value.level, data.value.registry);
  const materialOverrides = await loadMaterialAssets(app, data.value.registry);
  const skyTextures = await loadSkyTextures(app, data.value.level, data.value.registry);
  const scene = buildScene(app, data.value.level, instances, structureInstances, materialOverrides, skyTextures);

  app.on("update", () => {
    status.frameCount += 1;
  });

  // Per-frame cost, recorded from the first frame. Measurement only: it reads
  // engine counters and the browser's resource timing, and draws nothing.
  const cost: CostProbe = attachCostProbe(app);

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
    status,
    dispose: () => {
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
