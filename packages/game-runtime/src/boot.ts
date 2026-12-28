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
import { decodeHeightField, type HeightField, type TerrainAssets } from "./visuals/terrain.js";
import type { ScatterPiece } from "./visuals/scatter.js";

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
  ground: "mat.ground.sand_ripples_01",
  apron: "mat.ground.gravel_01",
  mud: "mat.ground.mud_crust_01",
  dust: "mat.ground.dusty_soil_01",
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


/** Far ground: the three rings and the height fields that go with them. */
const TERRAIN_ASSET = "env.terrain.plateau";
const TERRAIN_FIELDS = ["env.terrain.collider_fine", "env.terrain.collider_coarse"] as const;

const instantiateContainer = (asset: Asset, label: string): Entity => {
  const container = asset.resource as { instantiateRenderEntity?: () => Entity };
  if (typeof container.instantiateRenderEntity !== "function") {
    throw new GameBootError(`${label} is not a scene container`, []);
  }
  return container.instantiateRenderEntity();
};

const loadTerrainAssets = async (app: Application, registry: AssetRegistry): Promise<TerrainAssets | null> => {
  const entry = registry.assets.find((candidate) => candidate.assetId === TERRAIN_ASSET);
  if (entry === undefined || entry.status !== "ready") return null;
  const resolver = createResolver(registry);
  const resolved = resolver.resolve(TERRAIN_ASSET as AssetId, { requireReady: true });
  if (!resolved.ok) return null;

  // One mesh, one URL. The far ground used to be three rings; they overlapped
  // and read as pale strips, so the asset is a single variable-density surface.
  const urls = [resolved.value.url];

  const rings: Entity[] = [];
  for (const [index, url] of urls.entries()) {
    const asset = new Asset(`asset:terrain-lod${index}`, "container", { url });
    await new Promise<void>((resolve, reject) => {
      asset.once("load", () => resolve());
      asset.once("error", (error: unknown) => reject(new GameBootError(`terrain ring ${index}: could not load ${url}: ${String(error)}`, [])));
      app.assets.add(asset);
      app.assets.load(asset);
    });
    const ring = instantiateContainer(asset, `terrain ring ${index} (${url})`);
    ring.name = `terrain-ring-${index}`;
    rings.push(ring);
  }

  const fields: (HeightField | null)[] = [];
  for (const assetId of TERRAIN_FIELDS) {
    const fieldUrl = resolver.resolve(assetId as AssetId, { requireReady: true });
    if (!fieldUrl.ok) {
      fields.push(null);
      continue;
    }
    const asset = new Asset(`asset:${assetId}`, "json", { url: fieldUrl.value.url });
    await new Promise<void>((resolve, reject) => {
      asset.once("load", () => resolve());
      asset.once("error", (error: unknown) => reject(new GameBootError(`${assetId}: could not load: ${String(error)}`, [])));
      app.assets.add(asset);
      app.assets.load(asset);
    });
    fields.push(decodeHeightField(asset.resource));
  }
  return { rings, fields };
};

/** The 8 scatter pieces, kept as containers so each instance is a fresh clone. */
const SCATTER_PIECES: readonly { readonly assetId: AssetId; readonly name: string; readonly sizeMetres: number; readonly zone: "rim" | "spoil" | "camp"; readonly count: number }[] = [
  { assetId: "env.scatter.pebble_01" as AssetId, name: "pebble_01", sizeMetres: 0.038, zone: "rim", count: 900 },
  { assetId: "env.scatter.pebble_02" as AssetId, name: "pebble_02", sizeMetres: 0.075, zone: "rim", count: 600 },
  { assetId: "env.scatter.pebble_03" as AssetId, name: "pebble_03", sizeMetres: 0.026, zone: "rim", count: 600 },
  { assetId: "env.scatter.pebble_04" as AssetId, name: "pebble_04", sizeMetres: 0.102, zone: "rim", count: 300 },
  { assetId: "env.scatter.shard_01" as AssetId, name: "shard_01", sizeMetres: 0.131, zone: "spoil", count: 140 },
  { assetId: "env.scatter.shard_02" as AssetId, name: "shard_02", sizeMetres: 0.17, zone: "spoil", count: 80 },
  { assetId: "env.scatter.twig_01" as AssetId, name: "twig_01", sizeMetres: 0.38, zone: "camp", count: 60 },
  { assetId: "env.scatter.twig_02" as AssetId, name: "twig_02", sizeMetres: 0.26, zone: "camp", count: 30 },
];

const loadScatterPieces = async (app: Application, registry: AssetRegistry): Promise<ScatterPiece[]> => {
  const resolver = createResolver(registry);
  const pieces: ScatterPiece[] = [];
  for (const spec of SCATTER_PIECES) {
    const resolved = resolver.resolve(spec.assetId, { requireReady: true });
    if (!resolved.ok) continue;
    const asset = new Asset(`asset:${spec.assetId}`, "container", { url: resolved.value.url });
    await new Promise<void>((resolve, reject) => {
      asset.once("load", () => resolve());
      asset.once("error", (error: unknown) => reject(new GameBootError(`${spec.assetId}: could not load: ${String(error)}`, [])));
      app.assets.add(asset);
      app.assets.load(asset);
    });
    const container = asset.resource as { instantiateRenderEntity?: () => Entity };
    const instantiate = container.instantiateRenderEntity;
    if (typeof instantiate !== "function") {
      throw new GameBootError(`${spec.assetId}: not a scene container`, []);
    }
    pieces.push({
      name: spec.name,
      instantiate: () => instantiate.call(container),
      count: spec.count,
      sizeMetres: spec.sizeMetres,
      zone: spec.zone,
    });
  }
  return pieces;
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
  // The skybox and the light come from two files on purpose. The HDR was shot
  // in a landscape and its lower half IS that landscape: drawn as a skybox it
  // reads as fields and shrubs under the horizon, past the end of the terrain.
  // The skybox asset has that half replaced by the horizon band; the unmodified
  // HDR still lights the scene, so the bounce and the reflections are the ones
  // the shot actually had.
  let skyboxSource = equirect;
  const skyboxAsset = environment.skyboxAsset;
  if (skyboxAsset !== null && skyboxAsset !== undefined && skyboxAsset !== environment.skyAsset) {
    const skyResolved = resolver.resolve(skyboxAsset as AssetId, { requireReady: true });
    if (skyResolved.ok) {
      const skyboxTexture = new Asset(`asset:${skyboxAsset}`, "texture", { url: skyResolved.value.url });
      await new Promise<void>((resolve, reject) => {
        skyboxTexture.once("load", () => resolve());
        skyboxTexture.once("error", (error: unknown) => reject(new GameBootError(`skybox ${skyboxAsset}: ${String(error)}`, [])));
        app.assets.add(skyboxTexture);
        app.assets.load(skyboxTexture);
      });
      const loaded = skyboxTexture.resource as Texture | undefined;
      if (loaded !== undefined) skyboxSource = loaded;
    }
  }
  const skybox = EnvLighting.generateSkyboxCubemap(skyboxSource);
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
  const terrainAssets = await loadTerrainAssets(app, data.value.registry);
  const scatterPieces = await loadScatterPieces(app, data.value.registry);
  const scene = buildScene(app, data.value.level, instances, structureInstances, materialOverrides, skyTextures, terrainAssets, scatterPieces);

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
