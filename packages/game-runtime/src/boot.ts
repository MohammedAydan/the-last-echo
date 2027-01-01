/**
 * Runtime entry point shared by the browser dev build and the Tauri shell.
 * Boot order is fixed: data contract -> scene -> engine start. Nothing renders
 * before the level has passed validation.
 */
import { ADDRESS_CLAMP_TO_EDGE, ADDRESS_REPEAT, Application, Asset, Entity, EnvLighting, FILLMODE_FILL_WINDOW, FILTER_LINEAR, FILTER_LINEAR_MIPMAP_LINEAR, FILTER_NEAREST, PIXELFORMAT_RGBA8, RESOLUTION_AUTO, TEXTURETYPE_RGBE, Texture, type StandardMaterial } from "playcanvas";
import { createInitialStoryState, type AssetRegistry, type ContractIssue } from "@echo/shared-contracts";
import type { SaveStore } from "@echo/persistence";
import { requireFile, type ResolvedLevel } from "@echo/level-loader";
import { loadRuntimeData, createResolver } from "./level-source.js";
import { generatedAssetIds } from "@echo/masonry";
import { createDefaultInteractions } from "@echo/gameplay";
import { buildScene, type SceneHandle } from "./scene.js";
import { SURFACE_URLS } from "./visuals/surfaces.generated.js";
import type { SurfaceSource, SurfaceSources } from "./visuals/materials.js";
import { installBenchApi, type BenchApi } from "./bench/harness.js";
import { mountDebugOverlay, type DebugOverlay } from "./bench/debug-overlay.js";
import { createPlayerRuntime, type PlayerRuntime } from "./player-runtime.js";
import { createInteractionRuntime, type InteractionRuntime } from "./interaction-runtime.js";
import { createThreatRuntime, type ThreatRuntime } from "./threat-runtime.js";
import { createSaveRuntime, SaveLoadError, type SaveRuntime } from "./save-runtime.js";
import { createHostSaveStore } from "./save-stores.js";
import { captureEnvironment } from "./bench/collector.js";
import { attachCostProbe, type CostProbe } from "./bench/cost.js";
import { attachOverdrawProbe } from "./bench/overdraw.js";
import { createShadowBudget } from "./visuals/shadow-budget.js";
import { bakeSunIntoEquirect, compressSkyHighlights, compositeCirrus, gradeSky, parseRadiance, parseRadianceRgbe, prepareLightingSky, sampleHorizon, sampleSun, scaleRadiance, type HorizonSample, type LinearRgb } from "./visuals/atmosphere.js";
import { SUN_AZIMUTH_DEG, SUN_ELEVATION_DEG, SUN_SHADOW_DISTANCE, sunDirectionAt, type SunAngles } from "./visuals/site.js";
import { createAudioRuntime, type AudioRuntime } from "./audio-runtime.js";
import { createRecorderRuntime, type RecorderRuntime } from "./recorder-runtime.js";
import { createMusicRuntime, type MusicRuntime } from "./music-runtime.js";
import { installAudioGate } from "./audio-gate.js";
import type { AssetId } from "@echo/shared-contracts";
import { decodeHeightField, type HeightField, type TerrainAssets } from "./visuals/terrain.js";
import type { ScatterPiece } from "./visuals/scatter.js";
import { readGlbGeometry, type GlbGeometry } from "./visuals/valley.js";

export interface AppStatus {
  readonly state: "booting" | "ready" | "error";
  readonly levelId: string | null;
  readonly entityCount: number;
  readonly frameCount: number;
  readonly issues: readonly ContractIssue[];
  readonly warnings: readonly ContractIssue[];
  readonly glRenderer: string | null;
  /**
   * The exposure the scene was rendered at, published so a capture can prove it.
   *
   * It is here because of a real failure: the exposure was applied only when the
   * post stack was built, so every capture on a software rasteriser - which is
   * every capture the CI takes - rendered at the engine default instead, 43%
   * brighter than the game, and nothing in the frame or the report said so.
   */
  readonly exposure: number | null;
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
  exposure: number | null;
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

/**
 * Tell the status the outside checks read that the boot failed.
 *
 * A throw during boot used to show the error panel and leave `__ECHO_APP__.state`
 * at "booting" for ever, so a harness waiting for ready-or-error waited out its
 * whole timeout and reported a hang. The cause was in the console and the symptom
 * was a clock, which is the worst pair to debug: every later step blamed the wait.
 * The one catch that sees every boot failure calls this, so a failed boot is a
 * named failure wherever it happened.
 */
export const reportBootFailure = (error: unknown): void => {
  const status = (globalThis as { __ECHO_APP__?: MutableAppStatus }).__ECHO_APP__;
  if (status === undefined) return;
  status.state = "error";
  if (error instanceof GameBootError && error.issues.length > 0) status.issues = error.issues;
};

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
    // A kit piece is built from parameters, not fetched. There is no file to
    // load, and `requireFile` would throw here by design if one slipped through.
    if (entity.asset.source !== "file") continue;
    const asset = new Asset(`asset:${entity.asset.assetId}`, "container", { url: requireFile(entity.asset).url });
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
  const resolver = createResolver(registry, generatedAssetIds());
  for (const structure of level.manifest.structures ?? []) {
    if (structure.model === undefined) continue;
    const resolved = resolver.resolve(structure.model as AssetId, { requireReady: true });
    if (!resolved.ok) {
      throw new GameBootError(`structure "${structure.id}": ${resolved.error.message}`, []);
    }
    const asset = new Asset(`asset:${structure.model}`, "container", { url: requireFile(resolved.value).url });
    await new Promise<void>((resolve, reject) => {
      asset.once("load", () => resolve());
      asset.once("error", (error: unknown) =>
        reject(new GameBootError(`structure "${structure.id}": could not load ${requireFile(resolved.value).url}: ${String(error)}`, [])),
      );
      app.assets.add(asset);
      app.assets.load(asset);
    });
    const container = asset.resource as { instantiateRenderEntity?: () => Entity };
    if (typeof container.instantiateRenderEntity !== "function") {
      throw new GameBootError(`structure "${structure.id}": ${requireFile(resolved.value).url} is not a scene container`, []);
    }
    instances.set(structure.id, container.instantiateRenderEntity());
  }
  return instances;
};


/** The material quads the library ships: a 1 m plane carrying one PBR set. */
const MATERIAL_SLOTS = {
  // The plateau is terrain now, and its surface is chosen per cell: wind
  // ripples away from the dig, gravel inside the cuts, dust where the camp
  // stands. Those are main's slots and main's work.
  ground: "mat.ground.sand_ripples_01",
  apron: "mat.ground.gravel_01",
  mud: "mat.ground.mud_crust_01",
  dust: "mat.ground.dusty_soil_01",
  cut: "mat.sand.excavated_01",
  // The plateau's bare rock: limestone blocks, not the bedded sandstone the cut
  // faces use. The plateau is exposed limestone and its quarries were cut into
  // it, so the surface a player walks on where the sand has gone is this.
  rock: "mat.limestone.block_01",
  // The pit floor is a different surface from the plateau: it is dirt that has
  // been dug, walked on and swept, and it takes its own scan. The second entry
  // is the same scan turned ninety degrees, laid over the first at forty per
  // cent so the two passes never line up.
  floor: "mat.ground.dirt_01",
  floorSecond: "mat.ground.dirt_02",
  // The cut faces are bedded sandstone: horizontal layers, uniform beige grain,
  // no veins, and the UVs run the layers with the horizon.
  stone: "mat.stone.sandstone_01",
  // The camp's own surfaces: sun-bleached planks, jute canvas, hessian, rusty
  // steel and coir. Procedural maps gave these one flat colour each, which is
  // what made a tent read as a painted box.
  timber: "mat.timber.weathered_01",
  canvas: "mat.fabric.canvas_01",
  tarp: "mat.fabric.tarp_01",
  steel: "mat.steel.rusty_01",
  rope: "mat.rope.coir_01"
} as const;

export type MaterialOverrides = Partial<Record<keyof typeof MATERIAL_SLOTS, StandardMaterial>>;

/**
 * Loads a PBR set from the library by taking the material off its 1 m quad.
 * Absent from the registry means the procedural material stays, so a tree
 * without the library still draws exactly as it did.
 */
const loadMaterialAssets = async (app: Application, registry: AssetRegistry): Promise<MaterialOverrides> => {
  const overrides: MaterialOverrides = {};
  const resolver = createResolver(registry, generatedAssetIds());
  for (const [slot, assetId] of Object.entries(MATERIAL_SLOTS) as [keyof typeof MATERIAL_SLOTS, string][]) {
    const resolved = resolver.resolve(assetId as AssetId, { requireReady: true });
    if (!resolved.ok) continue;
    const asset = new Asset(`asset:${assetId}`, "container", { url: requireFile(resolved.value).url });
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
  const resolver = createResolver(registry, generatedAssetIds());
  const resolved = resolver.resolve(TERRAIN_ASSET as AssetId, { requireReady: true });
  if (!resolved.ok) return null;

  // One mesh, one URL. The far ground used to be three rings; they overlapped
  // and read as pale strips, so the asset is a single variable-density surface.
  const urls = [requireFile(resolved.value).url];

  const rings: Entity[] = [];
  const geometry: (GlbGeometry | null)[] = [];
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
    // The valley is cut on the file's own vertex data: reading it back out of the
    // uploaded mesh costs about a hundred and thirty microseconds a vertex.
    const bytes = await fetch(url).then((response) => response.arrayBuffer());
    const parsed = readGlbGeometry(bytes);
    if (parsed === null) {
      throw new GameBootError(`terrain ring ${index}: ${url} has no readable POSITION and NORMAL, so the valley cannot be cut on it`, []);
    }
    geometry.push(parsed);
  }

  const fields: (HeightField | null)[] = [];
  for (const assetId of TERRAIN_FIELDS) {
    const fieldUrl = resolver.resolve(assetId as AssetId, { requireReady: true });
    if (!fieldUrl.ok) {
      fields.push(null);
      continue;
    }
    const asset = new Asset(`asset:${assetId}`, "json", { url: requireFile(fieldUrl.value).url });
    await new Promise<void>((resolve, reject) => {
      asset.once("load", () => resolve());
      asset.once("error", (error: unknown) => reject(new GameBootError(`${assetId}: could not load: ${String(error)}`, [])));
      app.assets.add(asset);
      app.assets.load(asset);
    });
    fields.push(decodeHeightField(asset.resource));
  }
  return { rings, fields, geometry };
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
  const resolver = createResolver(registry, generatedAssetIds());
  const pieces: ScatterPiece[] = [];
  for (const spec of SCATTER_PIECES) {
    const resolved = resolver.resolve(spec.assetId, { requireReady: true });
    if (!resolved.ok) continue;
    const asset = new Asset(`asset:${spec.assetId}`, "container", { url: requireFile(resolved.value).url });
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
  /**
   * Power of two the skybox cubemap was divided by before the bake, so the
   * scene can multiply it back. 1 means the sky fitted in range as it was.
   */
  readonly exposure: number;
  /**
   * The sun the file that lights the scene carries, in degrees. The scene aims
   * its directional light at this, so the sky's sun and the shadows are the
   * same sun; null when the file was not read and the level's own angles stand.
   */
  readonly sun: SunAngles | null;
  /**
   * The horizon band of the file that is actually drawn, in linear radiance.
   * The air takes its colour from this, so a fogged silhouette converges on
   * the sky above it instead of on a colour someone remembered.
   */
  readonly horizon: HorizonSample | null;
  /**
   * The sun's measured radiance from the file that lights the scene. The glow
   * is scaled from it, because the file that is drawn may not contain the sun.
   */
  readonly sunRadiance: LinearRgb | null;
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
/**
 * Radiance above which a texel of the lighting source is the sun's disc.
 *
 * Measured on `qwantani_sunrise_puresky`: the sky's own 99.9th percentile is
 * 8.1 and the disc peaks at 1050, so 12 keeps every bit of sky and takes the
 * disc down by two orders of magnitude. The disc's energy is carried by the
 * directional light; leaving it in the ambient gives every reflective surface
 * a second sun twenty degrees from the one casting its shadow.
 */
const SUN_CLAMP_RADIANCE = 12;

/**
 * Whether a texture is a sky, or the empty placeholder the asset layer hands
 * back when a parser declined the file.
 *
 * `HdrParser`'s flat path returns nothing for a Radiance file whose payload is
 * not exactly `width * height * 4` bytes, and the asset layer then resolves
 * "successfully" with a default 4x4 texture full of zeros. Nothing throws,
 * nothing is logged, and the sky draws black. The RLE path has no such
 * requirement, so a set of skies can have one file that works and one that does
 * not, which is exactly how this was found: a packaged build whose lighting HDR
 * loaded and whose drawn sky did not.
 *
 * What is measured: a copy of the file padded by one byte makes the parse
 * return nothing, and the asset resolves to the 4x4. What is NOT measured: that
 * the file the app receives has the wrong length. On disk the drawn sky is 50
 * header bytes plus exactly 1024x512x4, so it is not over-length there, and the
 * reason the packaged build's copy fails is still open - `sky-probe-3` records
 * the response the app actually gets. Until that line exists, do not say the
 * file is a byte over. The guard below does not depend on which it is.
 *
 * And now measured: the file the app receives is 2,097,206 bytes where the file
 * on disk is 2,097,202. Its header carries four line feeds, and a host that
 * serves the file as text converts them to CRLF - four extra bytes, a flat
 * payload no longer exactly width*height*4, and a parser that returns nothing.
 * That is why this file failed and its RLE sibling did not: the RLE path never
 * compares a length.
 *
 * A sky is therefore checked for being a sky rather than for being present:
 * real dimensions, a full level 0, and something in it that is not zero.
 * `tests/integration/sky-assets.test.ts` applies the same test to every
 * registered sky in CI, where the failure is a line of output instead of a
 * photograph of a black window.
 */
const isUsableSky = (texture: Texture | null | undefined): texture is Texture => {
  if (texture === null || texture === undefined) return false;
  if (texture.width < 64 || texture.height < 32) return false;
  const level = (texture as unknown as { _levels?: (Uint8Array | undefined)[] })._levels?.[0];
  if (!(level instanceof Uint8Array) || level.length === 0) return false;
  return level.some((value) => value !== 0);
};

/**
 * The sky file, read by this runtime instead of by the engine. **Fallback only.**
 *
 * This is a second reader for a format the engine already reads, so it must
 * never run on the normal path: if both read the same file the level is being
 * decoded two different ways and a difference between them becomes a bug with
 * no owner. Its single caller is the branch where the engine's texture is
 * already known to be unusable. The engine's HDR
 * reader accepts a flat payload only when its length is exactly
 * `width * height * 4` and otherwise returns nothing at all, so a file that is
 * one byte longer than expected - or served with anything appended - becomes a
 * 4x4 zero texture with no error. This reader takes the pixels it needs and
 * ignores the rest, and returns null instead of throwing because its caller is
 * already handling a failure.
 */
const decodeSkyFileAsFallback = async (url: string, device: unknown): Promise<Texture | null> => {
  try {
    const parsed = await readSkyFile(url);
    if (parsed === null) return null;
    const texture = new Texture(device as never, {
      name: "sky-from-file",
      width: parsed.width,
      height: parsed.height,
      levels: [parsed.bytes],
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
    return texture;
  } catch {
    return null;
  }
};

/**
 * The Radiance bytes behind a sky texture, read once per URL.
 *
 * The sky used to take its pixels from `Texture.lock()`, which made the whole
 * drawn-sky path - the fold, the grade, the cirrus, the baked disc and the
 * clamp - depend on two things that are not guarantees: that the texture's CPU
 * copy is still resident after `smoothSky` uploads it with mipmaps, and that the
 * texture is RGBA8. `lock()` never returns nothing - it allocates a zero-filled
 * level when the data is gone - so a texture that lost its copy reads as a sky
 * of zeros, and a float texture fails the `Uint8Array` guard and reads as an
 * empty one. Both arrived as "the drawn sky is not drawn".
 *
 * The file is the source of truth for the file, so it is read from the file.
 * One fetch per URL, shared by both skies and by the fallback decoder.
 */
const skyFileCache = new Map<string, Promise<{ bytes: Uint8Array; width: number; height: number; maxExponent: number } | null>>();

const readSkyFile = (url: string): Promise<{ bytes: Uint8Array; width: number; height: number; maxExponent: number } | null> => {
  const cached = skyFileCache.get(url);
  if (cached !== undefined) return cached;
  const pending = (async () => {
    try {
      const response = await fetch(url);
      if (!response.ok) return null;
      const parsed = parseRadianceRgbe(new Uint8Array(await response.arrayBuffer()));
      if (parsed === null) return null;
      let maxExponent = 0;
      for (let index = 3; index < parsed.rgbe.length; index += 4) {
        const exponent = parsed.rgbe[index] as number;
        if (exponent > maxExponent) maxExponent = exponent;
      }
      return { bytes: parsed.rgbe, width: parsed.width, height: parsed.height, maxExponent };
    } catch {
      return null;
    }
  })();
  skyFileCache.set(url, pending);
  return pending;
};

const preExposedSky = async (
  source: Texture,
  url: string | null,
  device: unknown,
): Promise<{ texture: Texture; exposure: number; bytes: Uint8Array; width: number; height: number }> => {
  // What the texture's own CPU copy says, recorded and not used. It is the
  // answer to "which of the two faults was it" - a level that is absent reads
  // as zeros here, a level of the wrong type reads as its own type name - and
  // the next capture can tell the two apart from the probe alone.
  let lockedType = "not read";
  let lockedLength = -1;
  let lockedMaxExponent = -1;
  try {
    const level = source.lock() as unknown;
    if (level instanceof Uint8Array) {
      lockedType = "Uint8Array";
      lockedLength = level.length;
      for (let index = 3; index < level.length; index += 4) {
        const exponent = level[index] as number;
        if (exponent > lockedMaxExponent) lockedMaxExponent = exponent;
      }
    } else {
      lockedType = Object.prototype.toString.call(level);
      lockedLength = (level as { length?: number }).length ?? -1;
    }
    source.unlock();
  } catch (error) {
    lockedType = `threw ${String(error)}`;
  }
  const fromFile = url === null ? null : await readSkyFile(url);
  const width = source.width;
  const height = source.height;
  let copy: Uint8Array | null = null;
  let source0 = "texture";
  if (fromFile !== null && fromFile.width === width && fromFile.height === height) {
    copy = new Uint8Array(fromFile.bytes);
    source0 = "file";
  } else if (lockedType === "Uint8Array" && lockedLength === width * height * 4) {
    // The file was unreachable or did not match the texture; the old path
    // still works when the texture kept its copy, so it is kept, loudly.
    const level = source.lock() as Uint8Array;
    copy = new Uint8Array(level);
    source.unlock();
    console.warn(`sky: could not read ${String(url)}; took the texture's own copy instead (${String(lockedLength)} bytes)`);
  }
  if (copy === null) {
    console.warn(`sky: no pixels for ${String(url)} - the file answered nothing usable and the texture has ${lockedType} of ${String(lockedLength)} bytes`);
    return { texture: source, exposure: 1, bytes: new Uint8Array(0), width, height };
  }
  (globalThis as { __ECHO_SKY_BYTES__?: unknown }).__ECHO_SKY_BYTES__ = {
    url,
    source: source0,
    width,
    height,
    bytes: copy.length,
    lockedType,
    lockedLength,
    lockedMaxExponent,
    fileMaxExponent: fromFile?.maxExponent ?? null,
  };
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
  /** Radiance above which a texel of the lighting source is the sun's disc.
   *  Measured on `qwantani_sunrise_puresky`: the sky's own 99.9th percentile is
   *  8.1 and the disc peaks at 1050, so 12 keeps every bit of sky and takes the
   *  disc down by two orders of magnitude. */
  const shift = Math.max(0, maxExponent - (136 + HEADROOM_STOPS));
  // Dither, applied to the mantissa before the shift - and only when a shift
  // actually spends range. Two things were wrong with the first version of
  // this: it ran on every file, including the drawn skybox, whose shift is
  // zero and whose gradient therefore needed no help; and it used a 4x4 Bayer
  // block, which is a pattern with a pitch. Four texels of a 1024-wide
  // equirect is 1.4 degrees of azimuth, which a magnified skybox resolves as
  // stripes - the same defect this was meant to remove, at a different scale.
  // The dither is now a per-texel hash, which has no period to resolve.
  const hashDither = (index: number): number => {
    let n = (index * 374761393) | 0;
    n = (n ^ (n >>> 13)) * 1274126177;
    n = n ^ (n >>> 16);
    return ((n >>> 0) % 1024) / 1024 - 0.5;
  };
  if (shift > 0) {
    for (let pixel = 0; pixel < copy.length / 4; pixel += 1) {
      const offset = pixel * 4;
      if (copy[offset + 3] === 0) continue;
      const bias = hashDither(pixel);
      for (let channel = 0; channel < 3; channel += 1) {
        const value = (copy[offset + channel] as number) + bias;
        copy[offset + channel] = value < 0 ? 0 : value > 255 ? 255 : Math.round(value);
      }
    }
  }
  if (shift > 0) {
    for (let i = 3; i < copy.length; i += 4) {
      const exponent = (copy[i] as number) - shift;
      copy[i] = exponent > 0 ? exponent : 0;
    }
  }
  const texture = new Texture(device as never, {
    name: "sky-equirect-pre-exposed",
    width,
    height,
    levels: [copy],
    format: PIXELFORMAT_RGBA8,
    type: TEXTURETYPE_RGBE,
    srgb: false,
    mipmaps: false,
    addressU: ADDRESS_REPEAT,
    addressV: ADDRESS_CLAMP_TO_EDGE,
    // Linear, not nearest. This texture is the source of the cubemap bake, so
    // its filtering is the filtering of the sky: with nearest, the reprojection
    // samples a gradient at single texels and every texel boundary that crosses
    // a cube face becomes a step, which is the vertical banding across the
    // horizon. `smoothSky` above already made this point for the loaded file,
    // and then this copy, which is what the bake actually reads, threw it away.
    minFilter: FILTER_LINEAR,
    magFilter: FILTER_LINEAR,
  });
  texture.upload();
  return { texture, exposure: 2 ** shift, bytes: copy, width, height };
};

/**
 * The level's sky, if it names one. The HDR loads as an equirectangular
 * texture; the engine reprojects it into a cubemap for the skybox and a
 * pre-filtered atlas for image-based lighting, which is what gives cloth and
 * metal their reflections and the ground its bounce. A manifest without an
 * `environment` block keeps the procedural dome.
 */
/** One baked map, decoded and ready for `Texture.setSource`. */
const decodeSurfaceMap = (url: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = "async";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`could not load the baked surface map ${url}`));
    image.src = url;
  });

/**
 * The baked surface maps, decoded before the scene is built.
 *
 * The twelve surfaces cost 35.4 s of a 46 s boot when they are generated, and
 * they are pure functions of a hash, so the build bakes them and the runtime
 * loads the files. The URLs come through `surfaces.generated.ts` rather than a
 * fixed path, because a fixed path is only right if that directory is served as
 * a static root, which is true in neither the dev server nor the desktop bundle.
 *
 * An empty result is not an error: it means generate. A build with no baked
 * files, a checkout without them, and the tests all take that path, and drawing
 * untextured ground would be a worse answer than spending the seconds.
 */
const loadSurfaceSources = async (): Promise<SurfaceSources> => {
  const sources: Record<string, SurfaceSource> = {};
  for (const [key, urls] of Object.entries(SURFACE_URLS)) {
    const [colour, normal, gloss] = await Promise.all([
      decodeSurfaceMap(urls.colour as string),
      decodeSurfaceMap(urls.normal as string),
      decodeSurfaceMap(urls.gloss as string),
    ]);
    sources[key] = { colour, normal, gloss };
  }
  return sources as SurfaceSources;
};

const loadSkyTextures = async (
  app: Application,
  level: ResolvedLevel,
  registry: AssetRegistry,
): Promise<SkyTextures | null> => {
  const environment = level.manifest.environment;
  if (environment === undefined || environment.skyAsset === null) return null;
  const resolver = createResolver(registry, generatedAssetIds());
  const resolved = resolver.resolve(environment.skyAsset as AssetId, { requireReady: true });
  if (!resolved.ok) return null;
  const asset = new Asset(`asset:${environment.skyAsset}`, "texture", { url: requireFile(resolved.value).url });
  await new Promise<void>((resolve, reject) => {
    asset.once("load", () => resolve());
    asset.once("error", (error: unknown) => reject(new GameBootError(`sky ${environment.skyAsset}: ${String(error)}`, [])));
    app.assets.add(asset);
    app.assets.load(asset);
  });
  const equirect = asset.resource as Texture | undefined;
  if (!isUsableSky(equirect)) {
    // A level that names a sky it cannot use keeps the procedural dome. That is
    // a sky with a known shape, not a black hole where one should be.
    console.warn(`sky ${environment.skyAsset}: the loaded texture is not usable as a sky; drawing the procedural dome`);
    return null;
  }
  // The HDR parser leaves an equirect texture on nearest filtering with no mip
  // chain, and nearest is what draws the thin vertical lines in the sky: the
  // cubemap conversion samples a gradient at single texels, so every texel
  // boundary that crosses a face edge becomes a step. Linear filtering with a
  // mip chain removes the step without touching what the sky looks like, and
  // the wrap at u = 0/1 stays on repeat because the source is seamless there.
  const smoothSky = (texture: Texture): Texture => {
    try {
      texture.magFilter = FILTER_LINEAR;
      texture.minFilter = FILTER_LINEAR_MIPMAP_LINEAR;
      texture.mipmaps = true;
      texture.addressU = ADDRESS_REPEAT;
      texture.addressV = ADDRESS_CLAMP_TO_EDGE;
      texture.upload();
    } catch {
      texture.magFilter = FILTER_LINEAR;
      texture.minFilter = FILTER_LINEAR;
      texture.upload();
    }
    return texture;
  };
  smoothSky(equirect);
  // The skybox and the light come from two files on purpose. The HDR was shot
  // in a landscape and its lower half IS that landscape: drawn as a skybox it
  // reads as fields and shrubs under the horizon, past the end of the terrain.
  // The skybox asset has that half replaced by the horizon band; the unmodified
  // HDR still lights the scene, so the bounce and the reflections are the ones
  // the shot actually had.
  let skyboxSource = equirect;
  let skyboxUrl: string | null = null;
  const skyboxAsset = environment.skyboxAsset;
  if (skyboxAsset !== null && skyboxAsset !== undefined && skyboxAsset !== environment.skyAsset) {
    const skyResolved = resolver.resolve(skyboxAsset as AssetId, { requireReady: true });
    if (skyResolved.ok) {
      skyboxUrl = requireFile(skyResolved.value).url;
      const skyboxTexture = new Asset(`asset:${skyboxAsset}`, "texture", { url: skyboxUrl });
      await new Promise<void>((resolve, reject) => {
        skyboxTexture.once("load", () => resolve());
        skyboxTexture.once("error", (error: unknown) => reject(new GameBootError(`skybox ${skyboxAsset}: ${String(error)}`, [])));
        app.assets.add(skyboxTexture);
        app.assets.load(skyboxTexture);
      });
      const loaded = skyboxTexture.resource as Texture | undefined;
      const loadedWidth = loaded?.width ?? 0;
      const loadedHeight = loaded?.height ?? 0;
      if (isUsableSky(loaded)) {
        skyboxSource = smoothSky(loaded);
      } else {
        const recovered = await decodeSkyFileAsFallback(String(skyboxUrl), app.graphicsDevice);
        if (recovered !== null) {
          // The file is fine; the engine's reader declined it. Drawing our own
          // decode is the whole picture at the right exposure, so it wins over
          // the lighting file.
          console.warn(
            `skybox ${skyboxAsset}: the engine's HDR parser declined ${String(skyboxUrl)} (texture ${loadedWidth}x${loadedHeight}); drew it with this runtime's own reader (${recovered.width}x${recovered.height})`,
          );
          skyboxSource = smoothSky(recovered);
        } else {
        // The drawn sky is unusable, so the file that lights the scene is drawn
        // instead. It is the wrong picture - it has its own landscape under the
        // horizon - but it is a sky, at the right exposure, and the alternative
        // is a black one. Loud, because this is a broken asset and not a
        // preference.
        //
        // What the URL answers is part of the message. An unusable texture has
        // three very different causes - a file that is not there, a file served
        // as something else (a single-page host answers a missing path with
        // index.html and a 200), and a file that is present but not Radiance -
        // and from the texture alone they look identical. The first frame that
        // showed this cost a Windows run to tell them apart.
        let answered = "not checked";
        try {
          const response = await fetch(String(skyboxUrl));
          const body = new Uint8Array(await response.arrayBuffer());
          answered = `${String(response.status)} ${response.headers.get("content-type") ?? "no content-type"}, ` +
            `${String(body.byteLength)} bytes, first bytes ${Array.from(body.slice(0, 8)).join(",")}`;
        } catch (error) {
          answered = `unreachable (${String(error)})`;
        }
          console.warn(
            `skybox ${skyboxAsset}: ${String(skyboxUrl)} is not a usable sky - the texture is ${loadedWidth}x${loadedHeight} and the URL answered ${answered}. Drawing ${environment.skyAsset} for the skybox instead.`,
          );
        }
      }
    }
  }
  // Both products come from the pre-exposed texture. The engine scales the
  // environment sample by `skyboxIntensity` too (`processEnvironment` is shared
  // by the skybox and the image-based lighting), so the two have to sit on the
  // same scale or the world is lit 1024 times too hard.
  const pre = await preExposedSky(equirect, requireFile(resolved.value).url, app.graphicsDevice);
  // The skybox may be a different file from the one that lights the scene; it
  // gets the same exposure trim so the two agree on scale.
  const skyboxPre = skyboxSource === equirect ? pre : await preExposedSky(skyboxSource, skyboxUrl, app.graphicsDevice);
  // The drawn sky is baked into an 8-bit cubemap, so anything above 1.0 in the
  // file becomes a flat plateau: measured, this file's horizon band peaks at
  // 8.3, which is why its glow arrives with no falloff at all. Folded in before
  // the bake, monotonically, so the shape survives and the level is left to
  // skyboxIntensity.
  // One intensity, two files. The skybox and the lighting file are trimmed by
  // their own peaks, so they arrive on two different scales; putting the drawn
  // sky on the lighting file's scale here means the single `skyboxIntensity`
  // restores both, instead of restoring one and doubling the other.
  // The sun is measured from the file that lights the scene, because that is
  // the sun the shadows agree with and the drawn file may not have one at all. It is read first, before anything is
  // composed from it, because the whole sky is aimed with the answer.
  let sunRadiance: LinearRgb | null = null;
  let sunAzimuthDeg = SUN_AZIMUTH_DEG;
  let sunElevationDeg = SUN_ELEVATION_DEG;
  // Whether the file's sun was read at all. Without this the angles below keep
  // their defaults on a parse failure and are returned as a measured sun, so a
  // scene aimed at the fallback is indistinguishable from one aimed at the sky.
  let sunMeasured = false;
  try {
    const sun = sampleSun(parseRadiance(new Uint8Array(await (await fetch(requireFile(resolved.value).url)).arrayBuffer())));
    sunRadiance = sun.radiance;
    sunAzimuthDeg = sun.azimuthDeg;
    sunElevationDeg = sun.elevationDeg;
    sunMeasured = true;
  } catch {
    sunRadiance = null;
  }
  (globalThis as { __ECHO_SKY_SUN_MEASURED__?: unknown }).__ECHO_SKY_SUN_MEASURED__ = {
    measured: sunMeasured,
    elevationDeg: sunElevationDeg,
    azimuthDeg: sunAzimuthDeg,
  };
  const skyboxScale = pre.exposure === 0 ? 1 : skyboxPre.exposure / pre.exposure;
  const skyboxBytes = skyboxPre === pre ? skyboxPre.bytes : scaleRadiance(skyboxPre.bytes, skyboxScale);
  (globalThis as { __ECHO_SKY_SCALE__?: unknown }).__ECHO_SKY_SCALE__ = {
    skyboxExposure: skyboxPre.exposure,
    lightingExposure: pre.exposure,
    scale: skyboxScale,
  };
  const folded = skyboxBytes.length === skyboxPre.width * skyboxPre.height * 4
    ? compressSkyHighlights(skyboxBytes, skyboxPre.width, skyboxPre.height)
    : null;
  // The sun goes into the sky rather than in front of it: a disc with limb
  // darkening and a continuous aureole, baked before the cubemap exists, so the
  // falloff is a curve by construction and the brightest thing in the frame is
  // subject to the same fold and the same compose pass as the rest of it.
  // Hue that changes with altitude, and the sun's glow spread along the
  // horizon: both edits to the linear texture, both before the cubemap exists.
  const graded = folded === null
    ? null
    : gradeSky(folded.bytes, skyboxPre.width, skyboxPre.height, { direction: sunDirectionAt(sunAzimuthDeg, sunElevationDeg) });
  // Cirrus over the drawn sky: multiplicative, masked away from the horizon,
  // and carrying no colour of its own, so it is lit by whatever hour the sky is.
  const cloudy = graded === null
    ? null
    : compositeCirrus(graded.bytes, skyboxPre.width, skyboxPre.height);
  (globalThis as { __ECHO_SKY_CIRRUS__?: unknown }).__ECHO_SKY_CIRRUS__ = cloudy === null
    ? null
    : {
        detailBefore: cloudy.detailBefore,
        detailAfter: cloudy.detailAfter,
        stepsBefore: cloudy.stepsBefore,
        stepsAfter: cloudy.stepsAfter,
      };
  const sunlit = cloudy === null
    ? null
    : bakeSunIntoEquirect(cloudy.bytes, skyboxPre.width, skyboxPre.height, {
        direction: sunDirectionAt(sunAzimuthDeg, sunElevationDeg),
        horizonLuminance: 0.88,
      });
  const skyboxTexture = sunlit === null ? skyboxPre.texture : new Texture(app.graphicsDevice, {
    name: "sky-drawn-folded",
    width: skyboxPre.width,
    height: skyboxPre.height,
    levels: [sunlit.bytes],
    format: PIXELFORMAT_RGBA8,
    // Linear 8-bit, already folded: no RGBE decode on the way in, which is
    // the default type for an RGBA8 texture.
    srgb: false,
    mipmaps: false,
    addressU: ADDRESS_REPEAT,
    addressV: ADDRESS_CLAMP_TO_EDGE,
    minFilter: FILTER_LINEAR,
    magFilter: FILTER_LINEAR,
  });
  skyboxTexture?.upload();
  // 512, not the default quarter of the source width (256). A 256 face is 0.35
  // degrees per texel and 5.6 pixels at the shipping camera, which is a visible
  // grid in a smooth gradient: the sky is magnified across the whole upper half
  // of the frame, so its texel pitch is a screen-space artefact. 512 halves
  // that to 2.8 pixels for 6 MB of VRAM.
  const skybox = EnvLighting.generateSkyboxCubemap(skyboxTexture ?? skyboxPre.texture, 512);
  (globalThis as { __ECHO_SKY_FOLD__?: unknown }).__ECHO_SKY_FOLD__ = folded === null
    ? null
    : { peakBefore: folded.peakBefore, peakAfter: folded.peakAfter, aboveOne: folded.aboveOne };
  // The ambient is prepared apart from the sky: its sun is turned to the
  // light's azimuth and its disc is clamped, so the scene is lit by one sun in
  // one place rather than by three in three.
  // How much of the sky's fill the world gets, as distinct from how bright the
  // sky is drawn. The shadow side's light is the atlas, 0.700 of it against the
  // sun's 0.373 and the fill light's 0.028, so the ground stood at a
  // lit-to-shadow of 1.51 where a 22 degree sun puts flat sand near 4 to 5.
  // Scaling the atlas by 0.504 takes the shadow side to 0.367, and the sun
  // takes back what the fill lost (see `buildLighting`), which puts the ratio at
  // 3.00 with the lit side at exactly the radiance it had - so the exposure, the
  // drawn sky, the fog and the sunlit sand all stay where they are and only the
  // shadow side moves.
  //
  // Not `scene.skyboxIntensity`: that scales the drawn skybox and the
  // environment sample together, so it cannot move one without the other.
  const ATLAS_FILL_GAIN = 0.504;
  const prepared = pre.bytes.length === pre.width * pre.height * 4
    ? prepareLightingSky(pre.bytes, pre.width, pre.height, {
        // No shift: the light is aimed at the file's own sun instead, so the
        // atlas and the sky both already sit where the shadows come from.
        azimuthShiftDeg: 0,
        clampRadiance: SUN_CLAMP_RADIANCE,
        fillGain: ATLAS_FILL_GAIN,
      })
    : null;
  const lightingTexture = prepared === null ? null : new Texture(app.graphicsDevice, {
    name: "sky-lighting-prepared",
    width: pre.width,
    height: pre.height,
    levels: [prepared.bytes],
    format: PIXELFORMAT_RGBA8,
    type: TEXTURETYPE_RGBE,
    srgb: false,
    mipmaps: false,
    addressU: ADDRESS_REPEAT,
    addressV: ADDRESS_CLAMP_TO_EDGE,
    minFilter: FILTER_LINEAR,
    magFilter: FILTER_LINEAR,
  });
  lightingTexture?.upload();
  const lighting = EnvLighting.generateLightingSource(lightingTexture ?? pre.texture);
  (globalThis as { __ECHO_SKY_PREP__?: unknown }).__ECHO_SKY_PREP__ = prepared === null
    ? null
    : { shiftedDegrees: prepared.shiftedDegrees, clampedTexels: prepared.clampedTexels, sunAzimuthDeg, fillGain: ATLAS_FILL_GAIN };
  const atlas = EnvLighting.generateAtlas(lighting, { size: 512 });
  // What the atlas actually is, not what it was meant to be.
  //
  // The environment contributes about two per cent of what the sky file should
  // deliver, and the suspicion is a format: `generateAtlas` builds an RGBA8
  // texture in `TEXTURETYPE_RGBP` when the device has no float render target,
  // and a value read as a plain byte instead of through that encoding is off by
  // two orders of magnitude. Published here so the frame can say the format and
  // the type instead of the code being read for what it probably does.
  (globalThis as { __ECHO_ATLAS__?: unknown }).__ECHO_ATLAS__ = {
    atlasFormat: atlas.format,
    atlasType: atlas.type,
    atlasWidth: atlas.width,
    atlasHeight: atlas.height,
    lightingFormat: lighting.format,
    lightingType: lighting.type,
    preparedFormat: lightingTexture?.format ?? null,
    preparedType: lightingTexture?.type ?? null,
    preparedWidth: lightingTexture?.width ?? null,
    fillGain: ATLAS_FILL_GAIN,
  };
  // What the air is. The fog colour has to equal the sky it sits under, and
  // the only honest source for that is the file that is drawn: its horizon
  // band, read in linear radiance, sampled here because this is where the URL
  // is known. A parse failure is not fatal - the air falls back to the
  // procedural haze colour - but it is recorded, because a silent fallback is
  // how a seam comes back without anyone noticing.
  // ...and it is read from the texture that is actually drawn, not from the
  // file on disk. The two are not the same colour. The file's horizon band is
  // 2.311 in linear radiance; the drawn sky at the horizon is that band after
  // the highlight fold, 0.612, a factor of 3.77 darker. That never showed while
  // the fog was too thin to reach the far ground: a fog that does not arrive
  // hides a fog colour that is wrong, and fixing either one alone gives a
  // horizon with a bright band on it. So the sample is taken from the composed
  // bytes - folded, graded, cirrus and sun in - and scaled by the exposure the
  // pre-bake divided out, which is the radiance the skybox is drawn at.
  let horizon: HorizonSample | null = null;
  if (sunlit !== null) {
    const count = skyboxPre.width * skyboxPre.height;
    const data = new Float32Array(count * 3);
    for (let pixel = 0; pixel < count; pixel += 1) {
      for (let channel = 0; channel < 3; channel += 1) {
        // The byte alone, with no exposure trim: `app.scene.skyboxIntensity`
        // already carries `skyTextures.exposure` (scene.ts multiplies it in),
        // and configureAir scales the fog colour by that same intensity. Putting
        // the trim on both sides would square it - inert on a file whose shift
        // is zero, silently wrong on the first one that is not.
        data[pixel * 3 + channel] = (sunlit.bytes[pixel * 4 + channel] as number) / 255;
      }
    }
    horizon = sampleHorizon({ width: skyboxPre.width, height: skyboxPre.height, data }, {
      sunAzimuthDeg,
    });
  } else if (skyboxUrl !== null) {
    // No composed bytes means nothing was drawn; fall back to the file, and say
    // so, because a silent fallback is how a seam comes back unnoticed.
    try {
      const response = await fetch(skyboxUrl);
      if (response.ok) {
        horizon = sampleHorizon(parseRadiance(new Uint8Array(await response.arrayBuffer())), {
          sunAzimuthDeg: SUN_AZIMUTH_DEG,
        });
      }
    } catch {
      horizon = null;
    }
  }
  return { skybox, atlas, exposure: pre.exposure, horizon, sunRadiance, sun: { azimuthDeg: sunAzimuthDeg, elevationDeg: sunElevationDeg } };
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
    exposure: null,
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
  const query = new URLSearchParams(window.location.search);
  const captureMode = query.has("capture");
  // A sky override for captures, and only for captures. Two skies compared on
  // one build, one camera and one level: the alternative is a second manifest,
  // which also changes the build. It is refused outside capture mode, and it is
  // refused for an id the registry does not name, because a sky that silently
  // falls back to the procedural dome would look like a sky that came out black.
  // `?sky=off` is the budget flag that removes the sky, and the capture override
  // reads the same key: treating "off" as an asset id made a request to switch
  // the sky off throw "not a registered sky asset" and stop the boot. The flag
  // and the override are two different things on one key, so the flag wins.
  const skyOverride = captureMode && query.get("sky") !== "off" ? query.get("sky") : null;
  if (skyOverride !== null) {
    const registered = (data.value.registry.assets ?? []).some((entry) => entry.assetId === skyOverride && entry.kind === "sky");
    if (!registered) throw new GameBootError(`?sky=${skyOverride} is not a registered sky asset`, []);
    const manifest = data.value.level.manifest as { environment?: { skyAsset?: string | null; skyboxAsset?: string | null } };
    manifest.environment = { ...(manifest.environment ?? {}), skyAsset: skyOverride, skyboxAsset: skyOverride };
  }
  const app = new Application(options.canvas, {
    // `?aa=0` takes multisampling off the backbuffer.
    //
    // The engine turns it on by default, and on a software rasteriser four samples
    // is four times the fragment work for a softer edge nobody in a measurement is
    // looking at. `?post=1` was coming out 23% *faster* than the frame it was
    // supposed to make more expensive, because the post stack renders the scene into
    // a single-sample target and the antialiasing went away with it. This is the
    // switch that separates the two.
    graphicsDeviceOptions: { preserveDrawingBuffer: captureMode, antialias: query.get("aa") !== "0" },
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
  mark("sky-textures");
  const terrainAssets = await loadTerrainAssets(app, data.value.registry);
  mark("terrain-assets");
  const scatterPieces = await loadScatterPieces(app, data.value.registry);
  mark("scatter-assets");
  const surfaceSources = await loadSurfaceSources().catch((error: unknown) => {
    // Recorded, not swallowed: a build that quietly regenerates every surface
    // looks exactly like a build with no baked files, and the difference is the
    // thirty-five seconds this exists to remove.
    console.warn("baked surfaces did not load; generating them instead", error);
    return {} as SurfaceSources;
  });
  mark("surface-maps");
  const scene = buildScene(
    app,
    data.value.level,
    instances,
    structureInstances,
    materialOverrides,
    skyTextures,
    terrainAssets,
    scatterPieces,
    surfaceSources,
    // The build reports its own stages. Without this, `scene-build` is one number
    // covering the ground, the structures, the props and the tier loads, and the
    // only way to find out which of them was expensive is to guess.
    mark,
  );
  mark("scene-build");

  // `?hide=<text>` switches off every entity whose name contains the text, and
  // counts what it removed.
  //
  // A frame of 2686 ms at 272 draw calls is not explained by a ranking taken from a
  // different measurement: the way to say which part of the scene the frame is spent
  // on is to take one part out and measure the same frame. The count is published
  // with the switch, because a category name that matches nothing would otherwise
  // report a full frame as the cost of that category.
  const hide = new URLSearchParams(window.location.search).get("hide");
  if (hide !== null && hide.trim() !== "") {
    const patterns = hide
      .split(",")
      .map((entry) => entry.trim())
      .filter((entry) => entry !== "");
    let hiddenEntities = 0;
    let hiddenMeshes = 0;
    const countMeshes = (node: Entity): number => {
      const render = (node as Entity).render as unknown as { meshInstances?: unknown[] } | null;
      let total = render?.meshInstances?.length ?? 0;
      for (const child of node.children) total += countMeshes(child as unknown as Entity);
      return total;
    };
    const hideWalk = (node: Entity): void => {
      const name = typeof node.name === "string" ? node.name : "";
      if (patterns.some((pattern) => name.includes(pattern))) {
        hiddenEntities += 1;
        hiddenMeshes += countMeshes(node);
        node.enabled = false;
        return;
      }
      for (const child of node.children) hideWalk(child as unknown as Entity);
    };
    for (const child of scene.root.children) hideWalk(child as unknown as Entity);
    (globalThis as { __ECHO_HIDDEN__?: { patterns: string[]; entities: number; meshes: number } }).__ECHO_HIDDEN__ = {
      patterns,
      entities: hiddenEntities,
      meshes: hiddenMeshes,
    };
    mark(`hide:${hide}`);
  }

  app.on("update", () => {
    status.frameCount += 1;
  });

  // Per-frame cost, recorded only when a capture asked for it. Measurement only:
  // it reads engine counters and the browser's resource timing and draws nothing,
  // but it reads them every frame, so leaving it on in play is a cost the player
  // pays for a number nobody reads. `?cost=1` is a person profiling by hand.
  const costWanted = captureMode || new URLSearchParams(window.location.search).has("cost");
  const cost: CostProbe = attachCostProbe(app, { enabled: costWanted });
  // Overdraw, on request only: it reads every vertex of every visible mesh, so
  // it is a measurement someone asked for and not a tax on every boot.
  if (new URLSearchParams(window.location.search).has("overdraw")) {
    attachOverdrawProbe(app as unknown as Parameters<typeof attachOverdrawProbe>[0]);
  }

  // Shadow casters by distance: the probe had 589 of 1,144 draw calls in the
  // shadow pass, every mesh in the level casting into a map with no resolution
  // for most of them.
  // Data-driven, not tuned for this camp: the level says how far shadows reach
  // and how small a caster may be, and the registry may override either per
  // asset. A rebuilt scene inherits the mechanism, not the numbers.
  const overrides = new Map<string, boolean>();
  for (const entity of data.value.level.entities) {
    if (entity.asset.source === "file" && entity.asset.shadowCaster !== undefined) overrides.set(entity.id, entity.asset.shadowCaster);
  }
  // The size the budget falls back to when a caster has no instance bound yet.
  // The registry measured each asset's bounds from the shipped GLB's POSITION
  // accessors, so this is a measurement of the file, not a guess; the placement's
  // own scale is applied because the bound is in the asset's frame.
  const extents = new Map<string, number>();
  for (const entity of data.value.level.entities) {
    if (entity.asset.source !== "file") continue;
    const entry = data.value.registry.assets.find((candidate) => candidate.assetId === entity.asset.assetId);
    const bounds = entry?.bounds;
    if (bounds === undefined) continue;
    const smallest = Math.min(bounds[0], bounds[1], bounds[2]) * entity.scale;
    if (smallest > 0) extents.set(entity.id, smallest);
  }
  const shadows = createShadowBudget({
    root: scene.root,
    camera: scene.camera,
    // Never past the map: the sun's shadow map covers SUN_SHADOW_DISTANCE, so a
    // caster beyond it is a draw into a map with no pixels out there. The
    // level's own number wins when it sets one, because a level may move the
    // sun; the fallback is the map's own reach, not a larger guess.
    distance: data.value.level.manifest.environment?.shadowDistance ?? SUN_SHADOW_DISTANCE,
    minExtent: data.value.level.manifest.environment?.shadowMinExtent ?? 0.6,
    // One texel of the sun's map, in metres of ground: the map covers the view
    // out to its own reach, so its ortho box is about 2 * reach * tan(fov/2)
    // across for a 16:9 frame. Published as an option rather than derived here
    // so a test can state the rule without a renderer.
    shadowTexelMetres:
      (2 * (data.value.level.manifest.environment?.shadowDistance ?? SUN_SHADOW_DISTANCE) * Math.tan((60 * Math.PI) / 360) * (16 / 9)) /
      2048,
    minTexels: 2,
    // Six screen pixels, not two. A shadow a couple of pixels across is not a
    // shadow anyone reads, and the number is what makes the rule distance-aware:
    // a 0.15 m part casts within 19 m and stops beyond it, a 0.25 m part stops
    // at 32 m, which is the edge of the map anyway. Two pixels would have put
    // both thresholds past the map's own reach, where the rule never fires.
    minScreenPixels: 6,
    viewportHeight: app.graphicsDevice.height,
    fovDegrees: 60,
    overrides,
    extents,
  });
  // The tier switch hands a tier the base's caster decision node by node; this
  // is the budget re-deciding afterwards, so the rule is not undone by the
  // switch and left until the camera next moves.
  scene.setTierSwitchHandler(() => shadows.update());
  // Not per frame: changing casters every frame invalidates the shadow map and
  // forces it to re-render, which measured worse than leaving every caster on
  // (1,345 draw calls against 1,144). Not once either: a budget computed at the
  // spawn point leaves the whole scene without shadows from the edge of the
  // plateau. It is recomputed when the camera has moved far enough for the
  // answer to be different, which is a handful of times in a session.
  shadows.update();
  // A mesh's bounds are computed on first use, so the boot pass measures nothing
  // it has not drawn yet and the size rule cannot fire: every unrendered part
  // reports an empty box. One more pass after the first frame, when every visible
  // mesh has a real AABB, is what makes the rule apply at all. It costs one
  // shadow map invalidation, once.
  app.once("frameend", () => shadows.update());
  let budgetCentre = scene.camera.getPosition().clone();
  app.on("update", () => {
    const position = scene.camera.getPosition();
    // Five metres, not twenty. The screen-pixel rule's shortest threshold is
    // 19 m - a 0.15 m part at six pixels - so a 20 m re-solve interval would be
    // as coarse as the distance it is judging: a part that should have stopped
    // casting at 19 m would keep casting until the camera had moved 20 m, and
    // the rule would fire at an arbitrary point in that band instead of where it
    // was designed to. The two numbers are coupled: raise a threshold, and this
    // interval has to stay well under the smallest one. It is a comparison per
    // part, not a rebuild, so five metres costs nothing worth measuring.
    if (Math.hypot(position.x - budgetCentre.x, position.z - budgetCentre.z) < 5) return;
    budgetCentre = position.clone();
    shadows.update();
  });

  // The row switches are the cheapest thing in the frame: one distance to the
  // nearest bag per row, and a change only when the answer flips.
  app.on("update", () => {
    const position = scene.camera.getPosition();
    for (const row of scene.rowSwitches) row.update(position);
  });

  app.start();

  status.glRenderer = captureEnvironment(app, options.canvas).glRenderer;
  // Capture mode exposes the engine so a capture tool can inspect what the
  // renderer actually did (shadow map state, draw counts) instead of guessing.
  if (captureMode) {
    (window as unknown as Record<string, unknown>)["__ECHO_ENGINE__"] = app;
  }

  // `?debug=1` puts the two numbers a frame-rate report cannot be argued with
  // on screen: the rasteriser the browser actually chose, and the size it chose
  // to draw into. Nothing else mounts it, so play and every capture are the
  // build they were.
  const debugOverlay: DebugOverlay | null = new URLSearchParams(window.location.search).has("debug")
    ? mountDebugOverlay(app, options.canvas)
    : null;

  // `?player=off` is a measurement switch: the player runtime owns the camera, so
  // a capture from a pose nobody walks to needs it out of the way. It is off in
  // play; only a capture tool asks for it.
  const measurementCamera = new URLSearchParams(window.location.search).get("player") === "off";
  const player =
    !measurementCamera && (data.value.level.manifest.colliders ?? []).length > 0
      ? createPlayerRuntime({
          app,
          canvas: options.canvas,
          level: data.value.level,
          camera: scene.camera,
          interactions,
          ground: scene.ground,
          surface: scene.surface,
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

  const resolver = createResolver(data.value.registry, generatedAssetIds());
  // What the registry measured about each file: the loop flag, the event it
  // belongs to, and the level correction for a footstep take. Read from the
  // registry rather than typed, so a replaced take carries a new number.
  const audioMetaById = new Map(
    data.value.registry.assets.map((entry) => [
      entry.assetId as string,
      {
        ...(entry.audio?.loop === undefined ? {} : { loop: entry.audio.loop }),
        ...(entry.audio?.eventId == null ? {} : { eventId: entry.audio.eventId }),
        ...(entry.audio?.gainDb === undefined ? {} : { gainDb: entry.audio.gainDb }),
      },
    ]),
  );
  // What each profile's bed measured, and the trim the mix needed to keep it
  // under the footsteps. Measured by audio:refresh, never typed.
  const profileTrimById = new Map(
    Object.entries(data.value.registry.ambienceProfiles ?? {}).map(([profileId, level]) => [profileId, level.trimDb]),
  );
  const audio = createAudioRuntime({
    app,
    level: data.value.level,
    audioMeta: (assetId: string) => audioMetaById.get(assetId),
    profileTrimDb: (profileId: string) => profileTrimById.get(profileId),
    assetUrl: (assetId: string) => {
      const resolved = resolver.resolve(assetId as AssetId);
      return resolved.ok && resolved.value.source === "file" ? resolved.value.url : null;
    },
    listener: () => ({
      position: [scene.camera.getPosition().x, scene.camera.getPosition().y, scene.camera.getPosition().z] as const,
      forward: [scene.camera.forward.x, scene.camera.forward.y, scene.camera.forward.z] as const,
    }),
  });
  // Any gesture turns the sound on, not only a click on the canvas: a player
  // who starts with the keyboard must hear the game too.
  const audioGate = installAudioGate({ app, audio, document });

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
  window.__ECHO_AUDIO_GATE__ = audioGate;

  const bench = installBenchApi({
    app,
    canvas: options.canvas,
    levelId: data.value.level.manifest.levelId,
    entityCount: data.value.level.entities.length,
  });

  // The player is part of the world, so a boot that has not got one is not ready.
  // Waiting here costs about eight seconds of a boot that already takes a minute,
  // and it turns "ready" into a word a capture can trust.
  if (player !== null) await player.rigReady();
  mark("ready");
  (globalThis as { __ECHO_BOOT__?: unknown }).__ECHO_BOOT__ = bootMarks;
  // A failure earlier in the boot is terminal. A later stage finishing does not
  // make the boot a success, and overwriting the state is exactly how a body that
  // never loaded reported `ready`: the rig's own failure set `error`, and this
  // line quietly replaced it two hundred milliseconds later.
  if (status.state !== "error") status.state = "ready";
  status.levelId = data.value.level.manifest.levelId;
  status.entityCount = data.value.level.entities.length;
  status.warnings = [...data.value.warnings, ...resumeIssues];
  status.exposure = app.scene.exposure;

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
      debugOverlay?.dispose();
      cost.stop();
      recorder?.dispose();
      audioGate.dispose();
      music.dispose();
      audio.dispose();
      threat?.dispose();
      app.destroy();
      scene.dispose();
    },
  };
};
