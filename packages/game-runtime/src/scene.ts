/**
 * Scene construction from a validated level.
 *
 * Order matters: atmosphere and light first (they set the palette everything
 * else sits in), then the plateau with its cuts, then the dig and camp
 * architecture, then placed entities. Entities whose asset is registered and
 * ready load from their GLB; pending assets still render as stand-in volumes so
 * a level can be walked before its content exists without pretending it is
 * there.
 */
import { Asset, BLEND_NORMAL, CameraFrame, Color, Entity, FOG_NONE, SSAOTYPE_LIGHTING, StandardMaterial, TONEMAP_ACES, Vec2, type Application, type Material, type MeshInstance } from "playcanvas";

/**
 * `TONEMAP_NONE` from PlayCanvas 2.25.0, where it is declared in the engine's
 * camera component types but not exported from the package entry point, so it
 * cannot be imported. Its numeric value is written once, here, and
 * `tests/unit/tonemap-none.test.ts` fails the day the engine starts exporting
 * it: when that test goes red, import the constant and delete this.
 */
const TONEMAP_NONE_VALUE = 6;
import type { ResolvedLevel } from "@echo/level-loader";
import { detectSoftwareRenderer } from "./bench/collector.js";
import { copyCasters } from "./visuals/shadow-budget.js";
import { createMaterialLibrary, type MaterialLibrary, type SurfaceSources } from "./visuals/materials.js";
import { CLOTH_UV_SCALE, clothUvScalesFor } from "@echo/shared-contracts";
import { ROCK_SLAB_METRES, createRockMask } from "./visuals/rock-mask.js";
import { DEFAULT_GROUND_GRID, FAR_GROUND_TILE_METRES, buildDunes, buildFarGround, buildGround, buildLighting, buildSky, horizonColour, HORIZON_COLOUR, SUN_ANGLES, SUN_AZIMUTH_DEG, SUN_INTENSITY, sunDirectionAt, type GroundSurface } from "./visuals/site.js";
import { groundMacro, groundMacroTone } from "./visuals/ground-tone.js";
import { configureAir, configureVolumetricAir } from "./visuals/atmosphere.js";
import { buildClipmapGround, type ClipmapGround } from "./visuals/clipmap-ground.js";
import { createEdgeRidge, createRipples, DEFAULT_RIPPLES, fbm } from "@echo/terrain";
import type { Cut } from "@echo/terrain";
import type { GroundKind } from "@echo/gameplay";
import { bakeGroundShadow, buildTerrain, type TerrainAssets, type TerrainHandle } from "./visuals/terrain.js";
import { buildSkyline } from "./visuals/skyline.js";
import { pyramidPlacements, shadowLevelFor, shadowTermAt } from "./visuals/pyramid-shadow.js";
import { buildVillage } from "./visuals/village.js";
import { buildPlain } from "./visuals/plain.js";
import { buildSphinx } from "./visuals/sphinx.js";
import { buildScatter, type ScatterHandle, type ScatterPiece } from "./visuals/scatter.js";
import { buildStructures } from "./visuals/structures.js";
import { buildMasonry } from "./visuals/masonry.js";
import { ContactPatches, contactPatchFor, contactPatchMaterial, footprintOf } from "./visuals/contact.js";
import { createFootprintLayer } from "./visuals/footprints.js";
import { GROUND_MARKS, expandGroundMarks } from "./visuals/ground-marks.js";
import { buildRubble } from "./visuals/rubble.js";
import { cutFor, groundSurface, restingY, supportContext } from "@echo/support";
import { surfaceForGround, type SurfaceType } from "@echo/gameplay";
import { chooseLodTier, lodLadder } from "@echo/assets";
import { mergeStaticGroup } from "./visuals/static-merge.js";
import { publishLightAudit } from "./visuals/light-audit.js";
import { buildMergedRow, createRowSwitch, rowPivots, suppressRowCasters, type RowSwitch } from "./visuals/row-merge.js";
import {
  adoptMaps,
  blendGroundSets,
  nameUnnamedMaterials,
  groundWeightVerdict,
  installGroundMacro,
  setGroundWeightMap,
  setSurfaceMetres,
  tintAdopted,
} from "./visuals/materials.js";
import { GROUND_WEIGHT_METRES, groundWeightTexture } from "./visuals/ground-weight.js";
import { trimFor } from "./visuals/surface-exposure.js";
import { SCENE_EXPOSURE } from "./visuals/scene-exposure.js";
import type { MaterialOverrides, SkyTextures } from "./boot.js";



// The exposure the tonemap is applied at. One scalar, deliberately: the scene's
// linear radiance is what it is, and this is the one number that decides where
// the frame sits on the curve. Chosen from the measured linear distribution
// (docs/EXPOSURE_PROBE.md) rather than by eye.

export interface SceneEnvironment {
  readonly materials: MaterialLibrary;
  dispose(): void;
}

export interface SceneHandle {
  readonly root: Entity;
  readonly camera: Entity;
  readonly entityCount: number;
  readonly structureNodeCount: number;
  /** Kit pieces drawn, one node each. Zero until the level places a kit id. */
  readonly masonryNodeCount: number;
  /** Contact patches drawn, split by where their footprint came from. */
  readonly contactPatches: { readonly props: number; readonly structures: number };
  /**
   * Called after a tier switch. The shadow budget decides for the base at boot
   * and the tier inherits that decision when it is switched in; without this the
   * two one-shot passes can run in the order that undoes the rule, and nothing
   * looks again until the camera has moved twenty metres.
   */
  readonly setTierSwitchHandler: (handler: (() => void) | undefined) => void;
  /** Far ground beyond worldBounds, null when no terrain was delivered. */
  readonly terrain: TerrainHandle | null;
  /**
   * The surface under a point, for anything that stands or walks on it. The
   * props and the player read this same function, so they cannot disagree.
   */
  readonly ground: (x: number, z: number) => number;
  /**
   * What that surface is made of, in the footstep model's own words. The
   * renderer draws four ground materials and this is the only place that knows
   * which one is under a point, so the player asks here instead of guessing
   * "sand" everywhere: walking off the sand onto the gravel apron changes what
   * the step sounds like.
   */
  readonly surface: (x: number, z: number) => SurfaceType;
  /**
   * How trodden the ground is at a point, 0 to 1.
   *
   * A world field rather than a property of a material: the clearing's dust is a
   * blend weight baked into the plateau's material, and the gravel apron inside
   * the cuts is a different material with no weight of its own. Anything that
   * needs the weight for a position - a footstep picking a sound, a decal, a
   * print - asks here, and gets the same answer on any surface.
   */
  readonly groundWeight: (x: number, z: number) => number;
  /** Instanced ground debris for the first 50 m, null when none was delivered. */
  readonly scatter: ScatterHandle | null;
  /** The clipmap ground, null when the slab path drew the plateau. */
  readonly clipmap: ClipmapGround | null;
  /**
   * The rows that draw as one mesh past their merge distance. Whoever owns the
   * frame calls `update` with the camera position; empty when the level has no
   * rows long enough to be worth merging.
   */
  readonly rowSwitches: readonly RowSwitch[];
  readonly environment: SceneEnvironment;
  dispose(): void;
}

const NAMESPACE_COLOURS: Readonly<Record<string, Color>> = {
  prop: new Color(0.55, 0.5, 0.42),
  env: new Color(0.72, 0.63, 0.45),
  char: new Color(0.35, 0.42, 0.55),
  audio: new Color(0.85, 0.6, 0.2),
  ui: new Color(0.9, 0.9, 0.9),
  vfx: new Color(0.5, 0.7, 0.8),
  anim: new Color(0.6, 0.4, 0.6),
  mat: new Color(0.5, 0.5, 0.5),
};

const STAND_IN_SIZE = 0.6;

/**
 * Half a sandbag, in metres: the row's switch measures to the bag's surface
 * rather than to its pivot, so a bag at the camera's feet is at zero.
 */
const BAG_RADIUS = 0.25;

/**
 * A deterministic 0-1 from a string, so a per-entity variation is stable across
 * runs and identical in a capture and in a session.
 */
// Two tents in the field base share one loaded material, so a cloth scale is
// recorded on the material rather than applied once per instance: a multiplier
// applied twice is a different number, not a bigger one. The table and the
// lookup live in `cloth-scale.ts`, where a test can reach them without a
// renderer.
const clothScaled = new WeakSet<StandardMaterial>();

const hash01 = (key: string): number => {
  let hash = 2166136261;
  for (let index = 0; index < key.length; index += 1) {
    hash ^= key.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) % 10000) / 10000;
};


/** The camp clearing, where the ground is trampled and dusty. */
const CAMP_CENTRE: readonly [number, number] = [-2.5, 12];

/**
 * Where the camp is not.
 *
 * The far ground's tone tile repeats every 1280 m, so it is baked from the open
 * desert field and not from the camp's: the trodden zone is fourteen metres
 * across at one point on the plateau, and inside a repeating tile it would come
 * back four times across the far ground as a dark blotch that belongs nowhere.
 * Two million metres away is a way of asking the same field for the part of
 * itself that has no camp in it.
 */
const NO_CAMP: readonly [number, number] = [1e6, 1e6];

/** Dried rain pools on the plateau: cracked mud, a few metres across. */

/** A PBR set adopted onto a copy of the procedural sand material. */
const groundSet = (base: StandardMaterial, maps: StandardMaterial | undefined, tileMetres: number, kind: GroundKind): GroundSurface => {
  const material = base.clone();
  adoptMaps(material, maps);
  return { kind, material, tileMetres };
};

/** 0 below `edge0`, 1 above `edge1`, smooth in between. */
const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

const insideCut = (cuts: readonly Cut[], x: number, z: number, margin: number): boolean =>
  cuts.some((cut) => x > cut.x0 - margin && x < cut.x1 + margin && z > cut.z0 - margin && z < cut.z1 + margin);

const standInMaterial = (colour: Color, emissive: boolean): StandardMaterial => {
  const material = new StandardMaterial();
  material.diffuse = colour;
  material.specular = new Color(0.05, 0.05, 0.05);
  material.useMetalness = false;
  if (emissive) material.emissive = new Color(colour.r * 0.35, colour.g * 0.35, colour.b * 0.35);
  material.update();
  return material;
};


/**
 * Frees the maps a tier shipped for itself, once nothing can draw with them.
 *
 * A tier GLB embeds its own downscaled copies of the base's maps, and they are
 * uploaded when the asset loads - before any instance binds a material - so
 * pointing the instances at the base's material leaves the uploads resident.
 * Thirty-five megabytes of them, for tiers that are only ever drawn instead of
 * the base.
 *
 * The safety condition is that every instance of this node was re-pointed in the
 * same synchronous block that instantiated it, inside the asset's own load
 * callback. No frame can run between the two: the render loop runs from
 * `frameend`, and this is one uninterrupted callback. A material is only
 * released when every instance that referenced it was re-pointed, so a tier
 * whose names do not match keeps its maps and stays textured.
 */
const releaseTierMaps = (material: Material, keep: ReadonlySet<unknown>, done: Set<unknown>): void => {
  if (done.has(material)) return;
  done.add(material);
  const maps = material as unknown as Record<string, unknown>;
  for (const key of ["diffuseMap", "normalMap", "glossMap", "metalnessMap", "emissiveMap", "aoMap", "heightMap", "opacityMap", "clearCoatMap", "clearCoatNormalMap", "clearCoatGlossMap", "sheenMap", "sheenGlossMap", "iridescenceMap", "iridescenceThicknessMap"]) {
    const texture = maps[key] as { destroy?: () => void } | null | undefined;
    if (texture === null || texture === undefined || keep.has(texture) || done.has(texture)) continue;
    done.add(texture);
    texture.destroy?.();
  }
  material.destroy();
};

export const buildScene = (
  app: Application,
  level: ResolvedLevel,
  instances: ReadonlyMap<string, Entity> = new Map(),
  structureInstances: ReadonlyMap<string, Entity> = new Map(),
  materialOverrides: MaterialOverrides = {},
  skyTextures: SkyTextures | null = null,
  terrainAssets: TerrainAssets | null = null,
  scatterPieces: readonly ScatterPiece[] = [],
  /**
   * The baked surface maps, when they loaded.
   *
   * Empty means generate: the material library still builds every surface from
   * its fields, which is what the tests and the bake rely on and what a build
   * with no baked files must do rather than draw untextured ground.
   */
  surfaceSources: SurfaceSources = {},
  /**
   * Where the time went inside the build.
   *
   * Boot already records a mark per stage, and one of those stages is this whole
   * function - which made an eighty-four second scene build a single number with
   * nothing behind it: the ground, the structures, the props and the tier loads
   * were indistinguishable in the report. A mark per block costs nothing and
   * turns that number into a table.
   */
  mark: (stage: string) => void = () => {},
): SceneHandle => {
  const root = new Entity("level-root");
  app.root.addChild(root);
  let clipmapGround: ClipmapGround | null = null;

  const bounds = level.manifest.worldBounds;
  // The far ground reaches 2 km. A far clip of 1.1 km cut it off and left the
  // sky filling the gap: the horizon showed the skybox, not the terrain, and
  // whatever the sky had below its own horizon read as landscape. It is named
  // here because the air is solved against it rather than picked by eye.
  // Frame-budget switches, off by default and read once. A cost measurement
  // needs the same build with one thing removed, not a different build: three
  // captures from one binary differ by a query string and nothing else, so the
  // difference between them is the thing that was switched off.
  const budgetFlags = new URLSearchParams(window.location.search);
  const skyOff = budgetFlags.get("sky") === "off";
  const fogOff = budgetFlags.get("fog") === "off";
  const bloomOff = budgetFlags.get("bloom") === "off";
  (globalThis as { __ECHO_FLAGS__?: unknown }).__ECHO_FLAGS__ = { sky: skyOff ? "off" : "on", fog: fogOff ? "off" : "on", bloom: bloomOff ? "off" : "on" };
  const farClip = Math.max(400, Math.max(bounds.x, bounds.z) * 1.4, 4200);
  // The light follows the sky the level names, not a constant beside it: the
  // sky's own sun and the shadows have to be the same sun.
  // Where the light's aim came from, in one record. The three ways this goes
  // wrong - no sky at all, a sky whose sun was never read, and a sky that
  // measured its own sun - all end with a directional light and no way to tell
  // them apart from a frame. This is that way.
  const skySun = skyTextures === null ? "no-sky" : skyTextures.sun === null ? "sky-without-sun" : "sky-sun";
  const measured = (globalThis as { __ECHO_SKY_SUN_MEASURED__?: { measured?: boolean } }).__ECHO_SKY_SUN_MEASURED__;
  (globalThis as { __ECHO_SKY_SUN__?: unknown }).__ECHO_SKY_SUN__ = {
    skyTextures: skyTextures === null ? "null" : "present",
    sun: skyTextures?.sun === null || skyTextures?.sun === undefined ? "absent" : "present",
    measured: measured?.measured === true,
    source: skySun,
  };
  const lighting = buildLighting(app, root, skyTextures?.sun ?? undefined);
  mark("lighting");
  // A real HDR sky replaces the procedural dome, and lights the scene as an
  // environment: that is what gives metal and cloth their reflections and the
  // ground its soft bounce, which no amount of directional light fakes.
  const sky = skyTextures === null ? buildSky(app, root, bounds) : null;
  // `?ibl=0` is the environment light alone, and `?lights=off` is that and the
  // sun together. They are separate because "the ground is dark" has two
  // different owners - the light not arriving, and the light arriving and being
  // taken away - and one frame with both off cannot say which.
  //
  // `envAtlas` is what a lit material samples for its ambient; with it null the
  // engine falls back to `scene.ambientLight`, which is why that is zeroed too.
  // The drawn skybox is untouched: this measures the light, not the picture.
  const iblOff = budgetFlags.get("ibl") === "0" || budgetFlags.get("lights") === "off";
  if (skyTextures !== null) {
    app.scene.skybox = skyOff ? null : skyTextures.skybox;
    app.scene.envAtlas = iblOff ? null : skyTextures.atlas;
    const intensity = level.manifest.environment?.skyIntensity ?? 1;
    // The skybox was pre-exposed in linear space before the bake, so the
    // cubemap holds the sky divided by a power of two and nothing was clipped.
    // Multiplying by that same factor puts the sky back at its true radiance:
    // the glow keeps its falloff and the sun keeps its own brightness, which is
    // allowed to be the brightest thing in frame.
    // The artistic exposure, now applied to unclipped radiance: the same 0.2 the
    // clipped bake needed for the midtones, but values above 1.0 no longer stop
    // at the top of the range, so the glow keeps its falloff and the sun keeps
    // its own brightness instead of becoming a flat white disc.
    const SKY_EXPOSURE = 0.2;
    // `?skyint=` sets the one number that scales the drawn sky and the
    // environment sample together. It is an arm because the claim "raising
    // skyboxIntensity does not move the scene" has to be measured, not argued:
    // if the frame does not move at 4x, the atlas is not what is lighting it.
    const skyIntRaw = budgetFlags.get("skyint");
    const skyIntArm = skyIntRaw === null ? null : Number.parseFloat(skyIntRaw);
    const skyIntensity = skyIntArm !== null && Number.isFinite(skyIntArm) && skyIntArm >= 0
      ? skyIntArm
      : intensity * skyTextures.exposure * SKY_EXPOSURE;
    app.scene.skyboxIntensity = skyIntensity;
    (globalThis as { __ECHO_SKY__?: unknown }).__ECHO_SKY__ = {
      exposure: skyTextures.exposure,
      intensity,
      skyboxIntensity: app.scene.skyboxIntensity,
      arm: skyIntArm,
    };
    // An environment atlas lights every surface on its own, so the flat ambient
    // term the procedural sky needed would now be a second sky: it washes the
    // sand out and flattens every shadow.
    //
    // It is also not read at all. `StandardMaterial` picks its ambient source in
    // `updateLightingOptions`: AMBIENTSH, then ENVALATLAS when there is a scene
    // atlas and a reflection source, then CONSTANT, and `scene.ambientLight` is
    // only used under CONSTANT. Every lit surface here reflects the atlas, so
    // this value never reaches the shader. Measured: eleven times this number
    // moved the deepest shadow by one level of 255. Kept because a material with
    // no reflection source still falls back to it, and because the units should
    // still be right - but do not tune a shadow's colour here.
    // `docs/ATLAS_PROBE.md`.
    app.scene.ambientLight = iblOff ? new Color(0, 0, 0) : new Color(0.072, 0.076, 0.086);
  }
  // The air: one colour, taken from the sky's own horizon band and scaled by the
  // same intensity the skybox is drawn at, with the density solved from the far
  // clip. Before this, the fog was a remembered sand colour at a density that
  // saturated by 800 m, so the far ground ended in a warm wall under a cool sky.
  const air = configureAir(app, {
    horizon: skyTextures?.horizon ?? null,
    skyboxIntensity: skyTextures === null ? 1 : app.scene.skyboxIntensity,
    farClip,
    fallback: [HORIZON_COLOUR.r, HORIZON_COLOUR.g, HORIZON_COLOUR.b],
  });
  // ?fog=off removes the air without changing what the air would have been, so
  // the toggle cannot be blamed for a different colour or a different reach.
  if (fogOff) app.scene.fog.type = FOG_NONE;
  // The sun is not drawn here any more: it is baked into the sky texture, so
  // there is no geometry in front of the sky and no second thing composited
  // over it.
  const materials = createMaterialLibrary(app, surfaceSources);
  mark("materials");
  // A library PBR set replaces the procedural one on the surfaces it belongs
  // to, while the geometry, the tiling and the cut holes stay exactly as they
  // are: the ground is slabs with real holes in it, not a mesh.
  //
  // The trims below are reflectance, not exposure. Each one is the number that
  // puts its scan at the albedo the material actually has, relative to dry sand,
  // and they are all derived from one anchor so two surfaces standing in the
  // same light cannot disagree about how bright the desert is.
  //
  // They disagreed badly until this: the cut face was trimmed to 2.3 and the
  // ground to 0.58, because each was tuned against the frame it happened to be
  // judged in - "a scan of luminance 69 at a trim of 4.0 rendered at 135" is a
  // per-surface exposure, and a per-surface exposure is a surface that cannot
  // share a scene with another one. The result was a cream wall at an effective
  // albedo of 0.93 - chalk, or white paint - standing on sand at 0.21, a ratio
  // of 4.5 to 1 where the real ratio between bedded sandstone and dry sand is
  // about 0.8 to 1.
  // 1.81, measured on the frame rather than derived, and the difference between
  // those two things is the honest part of this number.
  //
  // The sand's albedo is 0.206 by the anchor table and a 19.16 degree sun puts
  // 0.985 of irradiance on flat ground, so the arithmetic predicts a radiance of
  // 0.203 and a pixel of 173. The frame measured 62.5 - a radiance of 0.0446 -
  // and no shadow explains the gap: the ground read 62.5 with the shadow bias at
  // 0.05 and 62.5 again at the derived 0.329, so the shadow term is not what
  // took it. Until that 2.77x is explained, the trim is the one lever that moves
  // the surface without moving the light, and 1.81 is what puts the measured
  // pixel at 90: radiance 0.0446 -> 0.0807, trim 0.581 -> 1.050, albedo 0.206 ->
  // 0.373, which is where dry sand actually sits in linear albedo.
  //
  // This is compensation, not a mechanism. If the missing light is ever found,
  // this number has to come back down with it.
  adoptMaps(materials.sand, materialOverrides.ground, trimFor("ground", 1.81));
  adoptMaps(materials.sandBox, materialOverrides.ground, trimFor("ground", 1.81));
  adoptMaps(materials.sandCut, materialOverrides.cut, trimFor("cut", 0.75));
  adoptMaps(materials.sandCutBox, materialOverrides.cut, trimFor("cut", 0.75));
  adoptMaps(materials.strata, materialOverrides.cut, trimFor("cut", 0.75));
  // The excavated scan measured at a saturation of 0.46 against the sand's 0.16 -
  // nearly three times - at 44% below the sand's luminance, which is terracotta by
  // the numbers and reads as clay in the pit. Halving the chroma to about 0.30 and
  // lifting the luminance to about 0.24 gives dug sand that is still darker and
  // warmer than the plateau without turning into a pottery interior. The multiplier
  // is the ratio between the target and the scan's own means: the scan averages
  // (0.321, 0.172, 0.085) in linear, and (0.321, 0.219, 0.145) is where it needs to
  // be, so the tint is (1.00, 1.27, 1.71).
  // No tint on the cut sand. The tint was aimed at the pit's terracotta, and the
  // surfaces it actually reached are the ones that are not the pit interior: the
  // cap ring and the skirt round every excavation, the floor plates, the ledge, the
  // trodden patches and the spoil heaps, all of which are drawn with sandCutBox.
  // Its own adopted trim of 0.75 already produces the dark matte cut the builder
  // asks for in its own comment, and tintAdopted REPLACES that trim rather than
  // composing with it, so the cut surfaces went from a luminance of 0.150 to 0.235
  // - 57% brighter - and their saturation from 0.46 to 0.30. In the composed frames
  // that is the pale band along the pit lip and the grey trench floor.
  //
  // The pit interior's walls are not this material at all: they are limestone with a
  // per-bed vertex tint, so a tint aimed at them here never touched them.
  //
  // sandCut is deliberately left untinted as well: nothing in the level draws with
  // it, so a tint on it would be a number pretending to do something.
  // NOT the strata: its palette is already where the cut needed to be. The five
  // bed colours average (0.586, 0.525, 0.441) in sRGB - saturation 0.25, luminance
  // 0.247, which is the target this tint exists to reach. Multiplying them by the
  // cut's blue lift turned them into (0.586, 0.586, 0.565): saturation 0.04, a pale
  // neutral grey. In the composed frames that is the pale band along the pit rim
  // and the trench edges that reads as ice, and it measured 0.07 saturation against
  // the sand's 0.42 - the only surfaces in either frame that were not warm. The tint
  // was derived from the cut scan's mean and applied to a material with a different
  // mean, which is the same defect as copying a map without its companions.
  // The pit floor is its own surface: dirt that has been dug, walked on and
  // swept, and darker than the sand it came out of because it is compacted and
  // holds its moisture. The second pass is the same scan turned ninety degrees,
  // laid over the first at forty per cent so the two never tile in step.
  adoptMaps(materials.floorDirt, materialOverrides.floor, trimFor("floor", 0.55));
  adoptMaps(materials.floorDirtSecond, materialOverrides.floorSecond, trimFor("floor", 0.55) * 0.96);
  materials.floorDirtSecond.opacity = 0.4;
  materials.floorDirtSecond.blendType = BLEND_NORMAL;
  materials.floorDirtSecond.depthWrite = false;
  materials.floorDirtSecond.update();
  // The cut faces are bedded sandstone, 0.8 of dry sand. They used to be 2.3,
  // which is not a bright stone, it is a surface that reflects more light than
  // falls on it.
  adoptMaps(materials.limestone, materialOverrides.stone, trimFor("stone", 0.82));
  // Cloth, timber, steel and rope are lit by the sky as much as by the sun, so
  // their albedo comes down less than the sand's or a tent goes to silhouette.
  adoptMaps(materials.canvas, materialOverrides.canvas, 0.86);
  adoptMaps(materials.tarp, materialOverrides.tarp, 0.86);
  adoptMaps(materials.timber, materialOverrides.timber, 0.84);
  adoptMaps(materials.steel, materialOverrides.steel, 0.9);
  adoptMaps(materials.rope, materialOverrides.rope, 0.86);

  const structures = level.manifest.structures ?? [];
  const cuts = structures.filter((spec) => spec.kind === "excavation" || spec.kind === "trench").map(cutFor);

  // Four ground sets, one per surface the player crosses: wind-rippled sand
  // over most of the plateau, gravel on the rim apron where the spoil and the
  // feet are, cracked mud in the dried pools, dusty soil in the camp clearing.
  // They share one palette, so a change between them reads as a change of
  // surface rather than a change of colour.
  const gravel = groundSet(materials.sand, materialOverrides.apron, 1.0, "gravel");
  // The apron's scan measures a saturation of 0.07 with its hue drifted to 44.6
  // degrees, against sand at 0.16 and 32.1: low chroma plus a yellow shift is the
  // recipe for concrete, and that is exactly what it looked like. Its luminance was
  // only 17% below the sand's, so this was never a brightness problem and no trim
  // could have fixed it. Matching the scan's channel ratios to the sand's needs
  // (1.164, 1.014, 0.918), which leaves the apron 14% below the sand in luminance
  // at the sand's own hue - gravel, not concrete.
  tintAdopted(gravel.material, [1.164, 1.014, 0.918]);
  // No mud set: no reachable ground kind produces it, so GroundKind does not admit
  // it and there is nothing here to build. The takes stay in the library.
  const dust = groundSet(materials.sand, materialOverrides.dust, 2.0, "dust");
  // The clearing's soil is the second set of the plateau's own material, not a
  // surface of its own, so its metres have to be set here: blendGroundSets copies
  // the second material's tiling into the detail slot, and without this it would
  // copy the scan's rather than the world scale the set is drawn at.
  setSurfaceMetres(dust.material, dust.tileMetres);
  // The plateau's own copy of the sand material, because it is the one that can
  // mix a second set per vertex. A copy rather than the library's material: every
  // other ground set clones `materials.sand`, and a shader chunk installed on the
  // original would be inherited by all of them, including the far ground, which
  // must not carry the two-set chunk.
  // The bare rock the sand has shed from: exposed limestone at a 2 m tile. Two
  // metres because that is the scale of a joint block in the pavement; a 1.2 m
  // tile on stone reads as a printed pattern, because sand hides repetition with
  // an isotropic pattern and stone does not.
  const rock = groundSet(materials.limestone, materialOverrides.rock, 2.0, "rock");
  setSurfaceMetres(rock.material, rock.tileMetres);
  const plateauMaterial = materials.sand.clone();
  // Three sets on one material: the ripples it is, the dust the clearing mixes in,
  // and the apron's gravel. The gravel goes in as a named sampler because the
  // detail slot is the dust and there is no free slot left for it - see
  // THREE_SET_GROUND_ALBEDO. Passing it is what turns the apron from a material
  // switch into a blend.
  blendGroundSets(plateauMaterial, dust.material, gravel.material);
  // The band the ground was missing: colour that varies over 3 m instead of only
  // where the 320 m macro tone happens to move. Generated in code, one sample, and
  // inert unless it binds.
  installGroundMacro(app, plateauMaterial);
  const groundSets = {
    ripples: { kind: "ripples", material: plateauMaterial, tileMetres: 1.2 },
    rock,
    gravel,
    // No mud set: no reachable ground kind produces it (see GROUND_KINDS).
    dust,
  } as const;
  // The dry pools are out. A surface chosen per cell cannot follow an ellipse:
  // a 38 m by 18 m pool on an 8 m grid, and on a 2 m grid inside its box, still
  // ends on cell edges, and at a grazing angle a dark flat patch with straight
  // edges reads as a hole in the ground. A dried pool needs its own mesh with
  // its own soft edge, not a material swap in the grid.
  // The trampled clearing round the camp is not a circle. Traffic pushes its
  // edge out along the paths between the tents and the spoil, and leaves it
  // ragged where nobody walks, so the boundary is a radius warped by noise
  // rather than a radius. It is also not a step: the weight runs from 1 in the
  // middle to 0 outside over eight metres, and that weight is what the ground
  // material mixes dust and sand by. A one-cell transition reads as a painted
  // circle however finely it is quantised.
  const CLEARING_RADIUS = 16;
  const CLEARING_BLEND = 8;
  const clearingAt = (x: number, z: number): number => {
    const distance = Math.hypot(x - CAMP_CENTRE[0], z - CAMP_CENTRE[1]);
    const warp =
      (fbm(x / 9, z / 9, 3, 2, 47.3) - 0.5) * 10 +
      (fbm(x / 23, z / 23, 2, 2, 12.7) - 0.5) * 8;
    const edge = distance - warp;
    return 1 - smoothstep(CLEARING_RADIUS - CLEARING_BLEND / 2, CLEARING_RADIUS + CLEARING_BLEND / 2, edge);
  };
  // The clearing's weight, baked so the material can sample it per pixel.
  //
  // The field runs 1 in the middle of the clearing to 0 outside it; the shader's
  // weight runs the other way, because mix(second, base, weight) makes 1.0 the
  // plateau's own map, which is sand. So the field goes into the bake inverted, and
  // the bake's border comes out 1.0 by construction - the box is 64 m and the
  // clearing is 16, so the border is open sand. A border that is not 1.0 would draw
  // a ring around the camp that reads as a lighting bug and is invisible from
  // inside, so it is checked here and the boot stops rather than shipping it.
  const groundWeight = (x: number, z: number): number => 1 - clearingAt(x, z);
  const weightVerdict = groundWeightVerdict(
    (u, v) =>
      groundWeight(
        CAMP_CENTRE[0] + (u - 0.5) * GROUND_WEIGHT_METRES,
        CAMP_CENTRE[1] + (v - 0.5) * GROUND_WEIGHT_METRES,
      ),
  );
  if (weightVerdict !== "ok") {
    throw new Error(
      `ground weight bake is ${weightVerdict}: the clearing's border is not open sand, and a border that is not sand draws a ring around the camp. Check that the field is passed inverted (1 - clearingAt).`,
    );
  }
  setGroundWeightMap(
    plateauMaterial,
    groundWeightTexture(app, groundWeight, { centre: CAMP_CENTRE, metres: GROUND_WEIGHT_METRES }),
    CAMP_CENTRE,
    GROUND_WEIGHT_METRES,
  );
  // The clearing is not a surface of its own and must not be one. Handing its
  // triangles to a second material put a hard edge at the halfway weight: on one
  // side a fifty-fifty sand-and-dust mix, on the other a hundred per cent dust,
  // with the grain scale jumping from 1.2 m to 2.0 m at the same line, and the
  // line following triangle boundaries because triangles are bucketed by their
  // centres. The mix already carries the clearing, from 1 in the middle to 0
  // outside, so the ground is one material and the weight does the work.
  // A prop stands on whatever is under it: the pit floor inside the dig, the
  // plateau elsewhere. Defined before the ground so the clipmap can sample the
  // same surface the props will rest on instead of a second copy of it.
  const support = supportContext(structures, bounds);
  // Bare limestone on the rises and along the rim, sand in the hollows. The
  // mask is baked from the same relief the clipmap draws, so it follows the
  // ground rather than describing a ground that used to be there: when the
  // relief gains quarry benches, the benches expose themselves with no second
  // edit here.
  const rockMask = createRockMask({ bounds, relief: support.relief });
  const surfaceAt = (x: number, z: number): GroundSurface => {
    if (insideCut(cuts, x, z, 6)) return groundSets.gravel;
    // Judged over the slab the ground is drawn on, not at a point: a point rule
    // scatters single slabs of rock through the sand.
    if (rockMask.fractionAt(x, z, ROCK_SLAB_METRES) >= 0.5) return groundSets.rock;
    return groundSets.ripples;
  };
  // The four drawn surfaces, named for the footstep model. The camp's dusty
  // soil is sand under a foot: same grain, dry and walked over, and the library
  // has no separate soil step.
  // The ground kind to the surface it sounds like, from the one exhaustive
  // table. No default: an unmapped kind throws rather than quietly becoming sand.
  const surfaceUnder = (x: number, z: number): SurfaceType => surfaceForGround(surfaceAt(x, z).kind);

  const rippleOnly = createRipples(() => 0, { ...DEFAULT_RIPPLES, centre: CAMP_CENTRE });
  // One surface for the whole level: the clipmap draws it and every prop is
  // placed on it. Two answers to "where is the ground" is how a prop ends up
  // 2.5 cm under the mesh it is standing on.
  const surfaceHeight = groundSurface(support, rippleOnly);
  // The plateau edge: a crest with a quarry face benched under it. The crest is
  // the line the level already had and is not moved, because it is the whole
  // skyline from the player's eye; the face beneath it is cut in 1.2 m risers and
  // 4.5 m treads, so the one landform a player sees against the sky reads as
  // worked limestone instead of as a smooth dune. It is zero at the boundary, so
  // the far ground still meets the plateau at y = 0, and zero inside 34 m, so
  // nothing in the pocket is moved by it.
  const edgeRidge = createEdgeRidge(bounds);
  // The cell is the clipmap's own: the drawn surface flattens the quarry risers
  // where the level cannot resolve them, and the collision surface (called without
  // one) keeps them.
  const plateauHeight = (x: number, z: number, cell = 0): number => surfaceHeight(x, z) + edgeRidge(x, z, cell);

  const groundCells = level.manifest.environment?.groundCells;
  // Two ground paths, one switch: a clipmap that spends vertices where the
  // viewer is, and the slab grid this level used before it. The clipmap is what
  // the level draws; `?ground=slab` keeps the old grid one query string away in
  // the same build, so a before and after frame come from the same code and the
  // same camera.
  // `?ground=slab` is the before-reference, not a shipping path. The slab is a
  // 2 m grid and cannot carry the 0.65 m ripple, so on that path a prop stands
  // up to 2.5 cm above the ground it is drawn on. That is deliberate: feeding
  // the ripple to a 2 m grid would alias it into jitter and make the reference
  // worse, and branching `heightAt` on the ground path would be two answers
  // again for a path that exists to be compared against.
  const useClipmap = new URLSearchParams(window.location.search).get("ground") !== "slab";
  if (useClipmap) {
    clipmapGround = buildClipmapGround(app, root, {
      bounds: { x0: -bounds.x / 2, x1: bounds.x / 2, z0: -bounds.z / 2, z1: bounds.z / 2 },
      cuts,
      height: plateauHeight,
      surface: surfaceAt,
      tone: (x, z) => groundMacroTone(x, z, CAMP_CENTRE),
      blend: clearingAt,
      centre: CAMP_CENTRE,
    });
  } else {
    buildGround(app, root, bounds, cuts, surfaceAt, {
      size: groundCells?.size ?? DEFAULT_GROUND_GRID.size,
      origin: groundCells?.origin ?? DEFAULT_GROUND_GRID.origin,
    }, [], 2, CAMP_CENTRE);
  }
  mark("ground");

  // Published for the cost probe. A clipmap level is rebuilt synchronously inside
  // the update handler, so a slow frame has to be able to say whether one was
  // built in it - the counter is read live rather than copied, so the probe sees
  // it move. Null on the slab path, where no level is ever rebuilt.
  if (clipmapGround !== null) {
    // Assigned only when there is one: with `exactOptionalPropertyTypes` an
    // optional property may be absent but may not be set to undefined, and the
    // slab path has no clipmap to publish.
    (globalThis as {
      __ECHO_CLIPMAP__?: { readonly rebuildCount: number; readonly rebuildTimes: readonly number[] };
    }).__ECHO_CLIPMAP__ = clipmapGround;
  }

  // The far ground starts exactly where the plateau ends, so it goes in before
  // anything is placed on the ground and everything can ask it for a height.
  const terrain = terrainAssets === null
    ? null
    : buildTerrain(app, root, terrainAssets.rings, terrainAssets.fields, {
        bounds,
        // The far ground's own sand, not the plateau's and not the library's
        // near sand: at 40 m one pixel row covers 1.17 m of ground along depth,
        // so the 1.2 m tile the plateau uses is a single pixel wide out there and
        // contributes aliasing and nothing else. A 12 m tile is 4 to 8 pixels
        // across its features from 40 to 80 m, which is the range this ground is
        // actually seen at. Past about 90 m those features go sub-pixel too, and
        // the tone tile in the detail slot is what carries the distance.
        //
        // Not the plateau's copy: the far ground has no vertex colours at all -
        // its tone is the tile in the detail slot - and a two-set ground material
        // reads the detail texture as the second set's albedo, so the two cannot
        // be the same material.
        material: materials.farSand,
        tileMetres: FAR_GROUND_TILE_METRES,
        // The same field the plateau carries, so the two sides of the join vary
        // by the same amount for the same reason - minus the camp, which the tile
        // would repeat.
        tone: (x, z) => groundMacro(x, z, NO_CAMP),
        // Four field periods, not one: groundMacro divides the world by 320
        // before it reaches the fbm, so a 320 m tile repeats fifteen times across
        // the far ground's 4.8 km and the eye can find the pattern. Four periods
        // brings that under four repeats with the texel density unchanged.
        toneMetres: 1280,
      });
  // The far ground exists only when that asset loaded. With no rings there is
  // nothing past `worldBounds`, `heightAt` answers 0 out there, and the sky's
  // lower hemisphere shows through under the horizon - the dark band this ring
  // was written for. It is the fallback and not the shipping path: the terrain's
  // rings carry the relief, the valley and the village, and this flat ring laid
  // across them would bury all three.
  if (terrain === null) buildFarGround(root, bounds, materials.farSand);
  // Everything that stands on the ground asks this, so the relief has to be in
  // it: a prop placed on the flat plane would float over the ridge or sink into
  // it by up to 35 cm.
  // A prop stands on whatever is under it: the pit floor inside the dig, the
  // plateau elsewhere, the far ground past the world edge. Before this existed,
  // every prop was placed on the plateau height even when it stood over the
  // excavation, which is why the pit's props hung in the air.
  const heightAt = (x: number, z: number): number => {
    if (Math.abs(x) <= bounds.x / 2 && Math.abs(z) <= bounds.z / 2) return plateauHeight(x, z);
    return terrain === null ? 0 : terrain.heightAt(x, z);
  };
  // The pyramids' shadow, once the far ground can be asked where its feet are.
  // The sun is the one the light was built from - `skyTextures?.sun` when the sky
  // loaded, the constants when it did not - so the baked shadow and the light
  // cannot be two different suns.
  if (terrain !== null) {
    const sunAngles = skyTextures?.sun ?? SUN_ANGLES;
    const placements = pyramidPlacements(heightAt);
    const level = shadowLevelFor(sunAngles.elevationDeg, SUN_INTENSITY);
    const sun = sunDirectionAt(sunAngles.azimuthDeg, sunAngles.elevationDeg);
    const baked = bakeGroundShadow(
      terrain.rings,
      terrain.material,
      (x, y, z) => shadowTermAt(x, y, z, placements, sun),
      level,
    );
    (globalThis as { __ECHO_GROUND_SHADOW__?: unknown }).__ECHO_GROUND_SHADOW__ = {
      ...baked,
      level,
      elevationDeg: sunAngles.elevationDeg,
      azimuthDeg: sunAngles.azimuthDeg,
    };
  }
  // The ground under a piece is not one number. A prop placed from the height at
  // its centre bridges a ripple on one side and cuts into it on the other: the
  // relief varies by up to 21 cm across a single dead trunk's footprint, and no
  // manifest y can see that. Sample the four corners of the footprint as well as
  // the centre and let the piece rest on the lowest of them, so it beds into the
  // trough instead of hovering over it.
  //
  // A sample more than one step below the centre is not ground under the piece:
  // it is the cut edge the piece stands beside, and the pit floor two metres
  // down. The sandbag courses run along the pit rim, so without that guard every
  // bag on the lip would drop into the excavation.
  const FOOTPRINT_STEP = 0.35;
  const restUnder = (x: number, z: number, halfWidth: number, halfDepth: number, yawDegrees: number): number => {
    const centre = heightAt(x, z);
    const yaw = (yawDegrees * Math.PI) / 180;
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    // The highest point under the footprint, not the lowest.
    //
    // Resting on the lowest corner beds the piece into the trough, and a sunken
    // edge is the failure nobody sees: half a scaffold under the ground reads as
    // a scaffold. Resting on the highest corner leaves a small shadow line under
    // the uphill edge, which is visible and cheap. The cost is that a piece on
    // ground steeper than its own footprint can hover by the difference, so the
    // level keeps those pieces off such ground: see `tests/unit/prop-grounding`.
    let high = centre;
    for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
      const dx = sx * halfWidth;
      const dz = sz * halfDepth;
      const sample = heightAt(x + dx * cos + dz * sin, z - dx * sin + dz * cos);
      // A sample more than one step above the centre is not ground under the
      // piece: it is the rim of the cut the piece stands beside.
      if (sample > high && sample - centre <= FOOTPRINT_STEP) high = sample;
    }
    return high;
  };
  // The haze dunes exist to hide the join between a procedural gradient and the
  // ground. With a real sky the horizon is the sky's own, and the unlit dunes
  // read as white lens shapes lying along it, so they stay out of the scene.
  if (skyTextures === null) buildDunes(root, bounds, materials);
  // The Giza skyline: three pyramids on the far ground at their real
  // dimensions and their real bearings from the spawn, 804 to 911 m out. They
  // are the one thing that makes this site Giza rather than a desert, and they
  // have to be in the first frame the player sees.
  buildSkyline(app, root, materials, heightAt);
  mark("skyline");
  // The village on the plain below the escarpment, at 041 and 554 m: flat-roofed
  // mudbrick, welded into chunks, standing on whatever the ground is under each
  // house now that the valley falls.
  buildVillage(app, root, materials, heightAt);
  mark("village");
  // The valley floor: palm groves and fields as massed colour and height, and the
  // track from the dig down the escarpment to the village. Three draws.
  buildPlain(app, root, materials, heightAt);
  mark("plain");
  // The Sphinx, due north at 391 m, in the valley below the escarpment: massing,
  // because at that distance it is a silhouette and the nemes is the silhouette.
  buildSphinx(app, root, materials, heightAt);
  mark("sphinx");
  // Every piece that stands on the ground gets a soft dark patch under it. One
  // mesh for the lot: the falloff rides in the vertex alpha, so the whole site
  // costs one draw call and no texture.
  const contactPatches = new ContactPatches();
  const patchMaterial = contactPatchMaterial(materials.contactShadow);

  // The ground function goes in: a structure's manifest y is an offset above
  // the surface it stands on for the kinds that stand on the ground, and the
  // builder adds it here rather than reading the number as a world height.
  const structureNodeCount = buildStructures({ app, lib: materials, ground: heightAt }, root, structures, structureInstances);
  mark("structures");
  // The kit's own pieces. They carry their world-space vertices, so nothing here
  // reads the entity's transform: a level entity naming a kit id is a switch that
  // says "this piece is placed", and the kit already decided where it sits.
  const masonryNodeCount = buildMasonry({ app, lib: materials }, root, level.entities);
  // The count, on the page, because "the kit is wired" and "the kit drew
  // nothing" are the same picture when the level places no kit: a number that
  // reaches the capture log is the difference between the two.
  (globalThis as { __ECHO_MASONRY__?: unknown }).__ECHO_MASONRY__ = { nodes: masonryNodeCount };
  mark("masonry");
  // The code-built pieces get their patches here, before the merge pass welds
  // them: after welding there is no per-piece box left to measure. Their
  // footprint comes from the geometry the builder drew, one level down from the
  // props' AABB, because a structure has no manifest footprint to read.
  let structurePatchCount = 0;
  for (const spec of structures) {
    const group = root.findByName(`structure:${spec.id}`) as Entity | null;
    if (group === null) continue;
    structurePatchCount += contactPatches.addFromGroup(group, heightAt);
  }

  // The excavations are authored as hundreds of small boxes and balls: one
  // draw each. They never move, so each is welded per material inside a spatial
  // chunk, which keeps frustum culling and leaves room for a coarser variant
  // later. The chunk size is the level's, not a number baked in here.
  const mergeChunk = groundCells?.size ?? DEFAULT_GROUND_GRID.size;
  let mergedStructureDraws = 0;
  for (const spec of structures) {
    // A structure that ships as a model is already one mesh, and a displaced
    // wall arrives that way: welding it would undo work that was done upstream.
    if (structureInstances.has(spec.id)) continue;
    const group = root.findByName(`structure:${spec.id}`) as Entity | null;
    if (group === null) continue;
    const draws = mergeStaticGroup(app, group, { chunkSize: mergeChunk });
    if (draws >= 0) mergedStructureDraws += draws;
  }
  void mergedStructureDraws;

  const standInMaterials: StandardMaterial[] = [];
  const propGroups = new Map<string, Entity[]>();
  // Sandbags keep their own entities so their contact shadows survive, and they
  // are the one repeated prop with a second form: collected as one row, because
  // the four bag variants share one material and interleave along the same line,
  // so splitting them would be four draws where one will do.
  const rowBags: Entity[] = [];
  // One grade per asset, not per entity: the instances of a container share
  // materials, so grading the first one already covers the other eighty-five.
  const graded = new Set<string>();

  // A scan arrives with its own white balance. Where the registry grades it, the
  // albedo comes down toward the ground it stands on before anything is drawn.
  // A tier is the same surface simplified, so it takes the same grade: without
  // this a prop changes colour the moment the switch hands it a lighter copy.
  const applyAlbedoGrade = (node: Entity, grade: readonly [number, number, number]): void => {
    node.forEach((child) => {
      const render = (child as Entity & { render?: { meshInstances: readonly { material: unknown }[] } }).render;
      for (const instance of render?.meshInstances ?? []) {
        const material = instance.material as StandardMaterial;
        const base = material.diffuse;
        material.diffuse = new Color(base.r * grade[0], base.g * grade[1], base.b * grade[2]);
        material.update();
      }
    });
  };

  // Level of detail. An asset that ships lighter copies keeps its own entities
  // (see the weld rule below), so each one gets a holder that swaps between the
  // base mesh and its tiers as the camera moves. The tiers are fetched in the
  // background and the base mesh keeps drawing until one arrives: a prop that
  // vanishes while its lighter copy downloads is worse than a prop at full
  // detail for another second.
  interface LodSubject {
    readonly entityId: string;
    readonly holder: Entity;
    readonly base: Entity;
    readonly tiers: { readonly level: number; readonly node: Entity; readonly triangles?: number; readonly switchDistanceM?: number }[];
    current: number;
    /**
     * The ladder for the tiers that have arrived so far, and how many tiers it
     * was built from. It is a pure function of the tier list, so it is rebuilt
     * when a tier arrives and not every frame: recomputing it per subject per
     * frame allocated a fresh ladder and distances for every tiered entity sixty
     * times a second, which is garbage for a value that changes twice a session.
     */
    ladder?: ReturnType<typeof lodLadder>;
    ladderCount?: number;
  }
  const lodSubjects: LodSubject[] = [];

  mark("props-start");
  for (const entity of level.entities) {
    const loaded = instances.get(entity.id);
    if (loaded !== undefined) {
      const scale = entity.scale ?? 1;
      // y comes from the ground, not from the manifest: the plateau is flat at
      // zero but the far ground is real relief, and a prop placed at y = 0 out
      // there floats or sinks. The height is the lowest the ground reaches under
      // the piece, not the height at the point the piece happens to be centred
      // on: see restUnder above.
      const footprint = footprintOf(loaded, scale);
      const resting = restingY(
        entity.position[1],
        restUnder(entity.position[0], entity.position[2], footprint.halfWidth, footprint.halfDepth, entity.yaw ?? 0),
      );
      loaded.setPosition(entity.position[0], resting, entity.position[2]);
      {
        // The dark where the piece meets the sand. Sized from the piece's own
        // geometry, so a basket and a tent get patches of their own size.
        //
        // The height is the piece's own base, not the ground under its centre.
        // A piece rests on the highest corner under its footprint (see restUnder),
        // so on any slope its base is above the ground at the centre and a patch
        // placed at the centre lies buried with the contact line left lit. Measured
        // on GIZA_FIELD_BASE: 59 of 142 props had the patch more than 2 cm below
        // their base, 12 more than 5 cm, the worst 9.7 cm - which is a lit band
        // under the piece wider than the piece's own footprint.
        contactPatches.add(
          [entity.position[0], resting, entity.position[2]],
          contactPatchFor(footprint.halfWidth, footprint.halfDepth),
          entity.yaw ?? 0,
        );
      }
      // The entity carries the level's id, so per-entity rules (the shadow
      // caster override, for one) can find it by name instead of guessing at
      // whatever name the model file happened to have.
      loaded.name = entity.id;
      // A course of eighty-six bags laid from one asset reads as a course of
      // copies unless each is turned a little. The manifest's yaw is the
      // placement's intent - which way the bag lies in the row - so the jitter is
      // small and deterministic: enough to break the repeat, not enough to break
      // the row. Derived from the entity id, so a capture and a session show the
      // same bag turned the same way.
      const bagJitter = entity.asset.assetId.startsWith("prop.sandbag") ? hash01(entity.id) * 16 - 8 : 0;
      loaded.setEulerAngles(entity.pitch ?? 0, entity.yaw + bagJitter, 0);
      loaded.setLocalScale(scale, scale, scale);
      loaded.forEach((node) => {
        const renderable = node as Entity & { render?: { castShadows: boolean; receiveShadows: boolean } };
        if (renderable.render !== undefined) {
          renderable.render.castShadows = true;
          renderable.render.receiveShadows = true;
        }
      });
      // A scan arrives with its own white balance. Where the registry grades it,
      // the albedo comes down toward the ground it stands on before anything is
      // drawn, so the bags read as sand rather than foam.
      const grade = entity.asset.source === "file" ? entity.asset.albedoGrade : undefined;
      if (grade !== undefined && !graded.has(entity.asset.assetId)) {
        graded.add(entity.asset.assetId);
        applyAlbedoGrade(loaded, grade);
      }
      // A woven scan arrives at whatever UV density the prop was authored at,
      // and this one was authored at four repeats across a half-metre bag: the
      // mesh's UVs run u 0.30 to 4.39 and v -1.39 to 1.39, measured off the GLB.
      // A regular weave at 12 cm a repeat is a printed grid on a loaf, which is
      // how the bags read. 0.4 puts one and a half repeats on a bag, so the weave
      // lands at about 5 mm - hessian - and the pattern stops being countable.
      //
      // The material is the right place and the prop generator is not: the UV
      // density is a property of the authored mesh, but the size the weave should
      // read at is a property of the surface, and that is decided here, where
      // every other surface size in the level is decided. It also survives a
      // regeneration of the asset, which a change to the source would not.
      if (entity.asset.assetId.startsWith("prop.sandbag")) {
        loaded.forEach((node) => {
          const render = (node as Entity & { render?: { meshInstances: readonly { material: unknown }[] } }).render;
          for (const instance of render?.meshInstances ?? []) {
            const material = instance.material as StandardMaterial;
            material.diffuseMapTiling = new Vec2(0.4, 0.4);
            material.normalMapTiling = new Vec2(0.4, 0.4);
            material.update();
          }
        });
      }
      // Cloth whose UVs are coarser than the swatch it was scanned from. Scaled on
      // the instance's own material, per asset and per material, never on the
      // shared one.
      const clothAsset = CLOTH_UV_SCALE.some((entry) => entry.asset === entity.asset.assetId);
      if (clothAsset) {
        loaded.forEach((node) => {
          const render = (node as Entity & { render?: { meshInstances: readonly { material: unknown }[] } }).render;
          for (const instance of render?.meshInstances ?? []) {
            const material = instance.material as StandardMaterial;
            // Every row that names this material, not the first row that names
            // this asset: the bell has two, and a lookup that stopped at the
            // first left its lining unscaled for as long as it was written that
            // way.
            const scales = clothUvScalesFor(entity.asset.assetId, material.name ?? "");
            if (scales.length === 0) continue;
            if (clothScaled.has(material)) continue;
            clothScaled.add(material);
            // The tent canvas reads pale grey once it stops behaving as a metal,
            // and the reason is its own albedo rather than anything the renderer
            // does to it: the scan averages sRGB (0.550, 0.474, 0.351), a hue of
            // 37 degrees at a saturation of 0.36, and in the composed frame the tent
            // renders at (0.532, 0.463, 0.371) - essentially its albedo, with no
            // specular wash to blame. Under a warm low sun and a tone curve that
            // compresses chroma, a 0.36 saturation lands at 0.30 and reads neutral.
            //
            // So the fix is chroma at constant luminance: blue down 20%, red up 8%,
            // which takes the albedo to (0.594, 0.474, 0.281) - saturation 0.53, hue
            // 35 degrees, luminance 0.205 against the scan's 0.1995. It stays the
            // mid-value cloth it is and stops being grey.
            material.diffuse = new Color(1.08, 1.0, 0.8);
            for (const scale of scales) {
              material.diffuseMapTiling = new Vec2(material.diffuseMapTiling.x * scale, material.diffuseMapTiling.y * scale);
              material.normalMapTiling = new Vec2(material.normalMapTiling.x * scale, material.normalMapTiling.y * scale);
              material.glossMapTiling = new Vec2(material.glossMapTiling.x * scale, material.glossMapTiling.y * scale);
            }
            material.update();
          }
        });
      }
      // The compass is the only interactive prop in phase 0 and it has to read
      // as brass. Measured from the asset's own metallicRoughness map: roughness
      // 0.40 over the metal (p10 0.30, p90 0.53) and metalness 0.58, both right
      // for brass, so neither is touched. What is wrong is the albedo: the scan's
      // base colour averages (70, 56, 42) over the metal, and a metal's base
      // colour is its reflectance. Brass reflects about (0.95, 0.78, 0.35), so at
      // the scan's own albedo the compass reflects almost nothing and reads as a
      // dark box however much light there is. The albedo is lifted to brass and
      // nothing else is changed; a re-authored texture would be the real fix.
      if (entity.asset.assetId === "prop.compass.brass_01") {
        loaded.forEach((node) => {
          const render = (node as Entity & { render?: { meshInstances: readonly { material: unknown }[] } }).render;
          for (const instance of render?.meshInstances ?? []) {
            const material = instance.material as StandardMaterial;
            material.diffuse = new Color(6, 5.2, 3.4);
            material.update();
          }
        });
      }
      // Repeated small props are welded per asset per chunk further down. An
      // asset that ships its own lighter variants keeps its own entities,
      // because the level-of-detail switch swaps them one by one.
      // Sandbags stay individual: their own shadow is what makes them read as
      // bags on the pit lip rather than a painted band, and three draws for the
      // lot is not worth losing it. Everything else that repeats is welded.
      const keepOwnShadow = entity.asset.assetId.includes("sandbag");
      const weldable = entity.interactionId === undefined
        && (entity.asset.source === "file" ? (entity.asset.lods?.length ?? 0) : 0) === 0
        && !keepOwnShadow;
      if (weldable) {
        const bucket = propGroups.get(entity.asset.assetId) ?? [];
        bucket.push(loaded);
        propGroups.set(entity.asset.assetId, bucket);
        continue;
      }
      if (keepOwnShadow) rowBags.push(loaded);
      const tierList = entity.asset.source === "file" ? (entity.asset.lods ?? []) : [];
      if (tierList.length > 0) {
        // The holder carries the level's transform so a tier can be dropped in
        // beside the base mesh without repeating it. The base keeps its name,
        // which is how per-entity rules find it.
        const holder = new Entity(`lod:${entity.id}`);
        holder.setPosition(
          entity.position[0],
          restingY(entity.position[1], heightAt(entity.position[0], entity.position[2])),
          entity.position[2],
        );
        holder.setEulerAngles(entity.pitch ?? 0, entity.yaw, 0);
        holder.setLocalScale(scale, scale, scale);
        holder.addChild(loaded);
        loaded.setLocalPosition(0, 0, 0);
        loaded.setLocalEulerAngles(0, 0, 0);
        loaded.setLocalScale(1, 1, 1);
        root.addChild(holder);
        const subject: LodSubject = { entityId: entity.id, holder, base: loaded, tiers: [], current: 0 };
        lodSubjects.push(subject);
        // A tier is the same surface at lower detail, so it draws with the same
        // material. It ships its own downscaled copies of the maps, and both
        // sets end up resident: thirty-five megabytes of texture, at spawn, for
        // tiers that are only ever drawn instead of the base and never beside
        // it. The tier's instances are pointed at the base's materials instead,
        // which is the same image on the same UVs, so the tier's own copies are
        // never bound and never reach the GPU.
        const baseMaterials = new Map<string, Material>();
        loaded.forEach((child) => {
          const render = (child as Entity & { render?: { meshInstances?: readonly MeshInstance[] } }).render;
          for (const instance of render?.meshInstances ?? []) {
            const name = instance.material?.name;
            if (typeof name === "string" && name.length > 0) baseMaterials.set(name, instance.material as Material);
          }
        });
        // The base's own maps are never released, whatever a tier happens to
        // share with it.
        const baseMaps = new Set<unknown>();
        for (const material of baseMaterials.values()) {
          const maps = material as unknown as Record<string, unknown>;
          for (const key of ["diffuseMap", "normalMap", "glossMap", "metalnessMap", "emissiveMap", "aoMap", "heightMap", "opacityMap"]) {
            if (maps[key] !== null && maps[key] !== undefined) baseMaps.add(maps[key]);
          }
        }
        const released = new Set<unknown>();
        for (const tier of tierList) {
          const tierAsset = new Asset(`lod:${entity.id}:${tier.level}`, "container", { url: tier.url });
          app.assets.add(tierAsset);
          tierAsset.once("load", () => {
            const container = tierAsset.resource as { instantiateRenderEntity?: () => Entity };
            // A tier that will not instantiate is dropped, not fatal: the base
            // mesh still draws and the switch keeps asking for a tier it has.
            if (typeof container.instantiateRenderEntity !== "function") return;
            const node = container.instantiateRenderEntity();
            node.name = `${entity.id}:lod${tier.level}`;
            node.enabled = false;
            const replaced = new Set<Material>();
            let keepOwn = false;
            node.forEach((child) => {
              const renderable = child as Entity & {
                render?: { castShadows: boolean; receiveShadows: boolean; meshInstances?: readonly MeshInstance[] };
              };
              if (renderable.render === undefined) return;
              renderable.render.receiveShadows = true;
              // Casting is not set here. A tier stands where its base stands, so
              // it casts what the base casts, and the switch copies the shadow
              // budget's answer across when it swaps a tier in. Setting it on
              // unconditionally put twenty-seven draws into the shadow pass - a
              // crowbar, a latch, a bung, a bucket handle - which is exactly what
              // the budget's minimum extent exists to keep out.
              for (const instance of renderable.render.meshInstances ?? []) {
                const name = instance.material?.name;
                const shared = typeof name === "string" ? baseMaterials.get(name) : undefined;
                if (shared === undefined) {
                  // A miss keeps the tier's own material and its own maps: the
                  // saving is best-effort, never a wrong-looking object.
                  keepOwn = true;
                  continue;
                }
                replaced.add(instance.material as Material);
                instance.material = shared;
              }
            });
            if (!keepOwn) for (const material of replaced) releaseTierMaps(material, baseMaps, released);
            if (grade !== undefined) applyAlbedoGrade(node, grade);
            holder.addChild(node);
            subject.tiers.push({
              level: tier.level,
              node,
              ...(tier.triangles === undefined ? {} : { triangles: tier.triangles }),
              ...(tier.switchDistanceM === undefined ? {} : { switchDistanceM: tier.switchDistanceM }),
            });
          });
          app.assets.load(tierAsset);
        }
        continue;
      }
      root.addChild(loaded);
      continue;
    }

    const namespace = entity.asset.assetId.split(".")[0] ?? "prop";
    const colour = NAMESPACE_COLOURS[namespace] ?? new Color(0.6, 0.6, 0.6);
    const material = standInMaterial(colour, entity.interactive);
    standInMaterials.push(material);

    const node = new Entity(`standin:${entity.id}`);
    node.addComponent("render", { type: "box", material, castShadows: true, receiveShadows: true });
    node.setLocalScale(STAND_IN_SIZE, STAND_IN_SIZE, STAND_IN_SIZE);
    node.setPosition(
      entity.position[0],
      entity.position[1] + heightAt(entity.position[0], entity.position[2]) + STAND_IN_SIZE / 2,
      entity.position[2],
    );
    node.setEulerAngles(0, entity.yaw, 0);
    root.addChild(node);
    contactPatches.add(
      [entity.position[0], heightAt(entity.position[0], entity.position[2]), entity.position[2]],
      contactPatchFor(STAND_IN_SIZE / 2, STAND_IN_SIZE / 2),
      entity.yaw ?? 0,
    );
  }

  const scatter = scatterPieces.length === 0
    ? null
    : buildScatter(app, root, scatterPieces, { heightAt, bounds, camp: CAMP_CENTRE });
  // Eighty-six sandbags are three assets placed many times: welding each asset
  // into one mesh per chunk turns them into a handful of draws without touching
  // anything that carries an interaction or its own variants.
  for (const [assetId, members] of propGroups) {
    if (members.length < 8) {
      for (const member of members) root.addChild(member);
      continue;
    }
    const group = new Entity(`props:${assetId}`);
    root.addChild(group);
    for (const member of members) group.addChild(member);
    mergeStaticGroup(app, group, { chunkSize: mergeChunk });
  }

  // The row's second form: the same bags merged into one mesh per material with
  // a single caster, hidden until the row is far enough away that the gaps
  // between bags and the shadows in them are under a pixel. This is a batching
  // change, not a level of detail: the geometry is identical.
  //
  // `?row=weld` is a measurement switch: the welded mesh becomes the row's only
  // form at every distance, so one build can render the welded row and the
  // eighty-six bags from the same tree and the two frames can be compared.
  const weldedRowOnly = typeof window === "undefined"
    ? false
    : new URLSearchParams(window.location.search).get("row") === "weld";
  const rowSwitches: RowSwitch[] = [];
  mark("props");
  const mergedRow = buildMergedRow(app, root, "merged-row:sandbag", rowBags);
  mark("merged-row");
  // The cost harness asks which form the row was drawn in, because a draw count
  // without it cannot say whether the switch was engaged. Published from the
  // switch itself: what the frame was drawn from, not what was intended.
  const publishRowMerge = (): void => {
    const scope = globalThis as {
      __ECHO_ROW_MERGE__?: { state: "near" | "merged"; segments: number; pieces: number };
    };
    const pieces = rowBags.reduce((count, bag) => count + (bag.enabled ? 1 : 0), 0);
    if (mergedRow === null) {
      scope.__ECHO_ROW_MERGE__ = { state: "near", segments: 0, pieces };
      return;
    }
    scope.__ECHO_ROW_MERGE__ = {
      state: mergedRow.enabled ? "merged" : "near",
      segments: mergedRow.enabled ? mergedRow.children.length : 0,
      pieces,
    };
  };
  if (mergedRow !== null) {
    if (weldedRowOnly) {
      // The welded row takes over from the individual bags, and it casts what
      // they cast: nothing. See `suppressRowCasters` for why that has to be said
      // out loud rather than inherited.
      suppressRowCasters(mergedRow);
      for (const bag of rowBags) bag.enabled = false;
      mergedRow.enabled = true;
      publishRowMerge();
    } else {
      rowSwitches.push(
        createRowSwitch({
          setNearVisible: (visible) => {
            for (const bag of rowBags) bag.enabled = visible;
            publishRowMerge();
          },
          setMergedVisible: (visible) => {
            mergedRow.enabled = visible;
            publishRowMerge();
          },
        }, rowPivots(rowBags), undefined, BAG_RADIUS),
      );
    }
  }

  // Rubble along the rim of every cut: one merged mesh per material, and every
  // stone placed on the ground the scene answers for, sunk into it.
  const rubble = buildRubble({
    app,
    root,
    heightAt,
    structures,
    stone: materials.limestone,
    brick: materials.mudbrick,
  });

  const propPatchCount = contactPatches.size;
  contactPatches.flush(app, root, patchMaterial);
  mark("contact-patches");

  const camera = new Entity("player-camera");
  // The clipmap follows the player: each level is snapped to its own cell grid
  // and translated by the remainder, and a level is rebuilt only when its snap
  // moves. Without this the ground stays centred on the camp and the finest
  // level, 9.6 m across, is left behind within a few steps.
  if (clipmapGround !== null) {
    const ground = clipmapGround;
    app.on("update", () => {
      const position = camera.getPosition();
      ground.recentre([position.x, position.z]);
    });
  }
  camera.addComponent("camera", {
    clearColor: horizonColour(),
    fov: 68,
    nearClip: 0.05,
    farClip,
    toneMapping: TONEMAP_ACES,
  });
  // What the ground is actually handed at draw time: the sun's derived
  // direction, whether an environment is bound, and the normal at the vertex
  // under the camera read out of the clipmap's own buffer. Published after a few
  // frames so a rebuild has settled; see `light-audit.ts` for why the buffer and
  // not the height function.
  publishLightAudit(app, root, camera);
  // Two cameras matter for a frame budget: the spawn the player starts from, and
  // the edge of the plateau, where the whole site is in frame. The edge pose is a
  // measurement preset (`?camera=edge&player=off`), not a second spawn.
  const cameraPreset = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("camera");
  if (cameraPreset === "edge") {
    const eyeX = -120;
    const eyeZ = 42;
    const target = level.manifest.structures?.[0]?.position ?? [0, 0, 0];
    camera.setPosition(eyeX, 11, eyeZ);
    camera.setEulerAngles(-6, (Math.atan2(target[0] - eyeX, target[2] - eyeZ) * 180) / Math.PI + 180, 0);
  } else {
    camera.setPosition(
      level.manifest.spawn.position[0],
      level.manifest.spawn.position[1],
      level.manifest.spawn.position[2],
    );
  }
  if (cameraPreset !== "edge") camera.setEulerAngles(0, level.manifest.spawn.rotationY, 0);
  // The pose a frame was drawn from is part of the measurement: two cost files
  // without it are indistinguishable, and the two poses do not cost the same.
  // Published here rather than read from the URL, so an unknown `?camera=` name
  // reports the spawn it actually drew instead of the name it was given.
  (globalThis as { __ECHO_CAMERA_POSE__?: string }).__ECHO_CAMERA_POSE__ = cameraPreset === "edge" ? "edge" : "spawn";
  root.addChild(camera);

  // Prints and dust come off the footstep event the player already fires, so the
  // marks appear wherever the player actually walks instead of where a script
  // guessed they would.
  // The marks that were already there. The layer only ever drew where the player
  // walked, and a still frame is the first second of a session, so no capture
  // could ever show one. These are seeded from the level's own anchors, so they
  // are in the ground whether or not anyone has walked on it.
  const markSpec = GROUND_MARKS[level.manifest.levelId];
  const marks = markSpec === undefined
    ? { marks: [], unresolved: [] as readonly string[] }
    : expandGroundMarks(
        markSpec,
        { entities: level.entities, structures: level.manifest.structures ?? [] },
        { position: level.manifest.spawn.position },
      );
  if (marks.unresolved.length > 0) {
    // An anchor that names nothing draws nothing and says nothing, which is the
    // silent-wrong failure: the test in tests/unit/ground-marks.test.ts fails on
    // it first, and this is the line that would have shown it in the field.
    console.warn(`ground marks: ${marks.unresolved.length} anchor(s) name nothing: ${marks.unresolved.join(", ")}`);
  }
  const footprints = createFootprintLayer({
    app,
    root,
    heightAt,
    camera,
    printMaterial: materials.footprint,
    dustMaterial: materials.dust,
    seed: marks.marks,
  });

  // The switch. Distance is the only input, the asset's own measured surface
  // error sets the bands, and hysteresis keeps a boundary from flapping as the
  // camera walks. Only assets that ship tiers are here: a welded group is one
  // merged mesh per asset per chunk and has no per-entity mesh to swap, so the
  // weld rule and this switch cannot fight over the same entity.
  let tierSwitchHandler: (() => void) | undefined;
  // How many entities the switch is watching. Without it an empty tier map is
  // ambiguous: it reads the same whether nothing ships tiers, the tier list failed
  // to resolve, or the switch never ran - and "the LOD does nothing" and "the LOD
  // was never wired" want opposite fixes.
  (globalThis as unknown as { __ECHO_LOD_SUBJECTS__?: number }).__ECHO_LOD_SUBJECTS__ = lodSubjects.length;
  const tierScope = globalThis as unknown as { __ECHO_TIER_OF__?: Record<string, number> };
  const tierOf: Record<string, number> = {};
  tierScope.__ECHO_TIER_OF__ = tierOf;
  // How long each switch took, for the same reason the clipmap keeps its rebuild
  // times: a switch copies the shadow budget across, enables a node and can
  // compile a material the frame has never drawn, and the frame it lands in is
  // the one the player feels.
  const switchTimes: number[] = [];
  (globalThis as unknown as { __ECHO_SWITCH_TIMES__?: number[] }).__ECHO_SWITCH_TIMES__ = switchTimes;
  app.on("update", () => {
    const eye = camera.getPosition();
    for (const subject of lodSubjects) {
      const position = subject.holder.getPosition();
      const distance = Math.hypot(position.x - eye.x, position.y - eye.y, position.z - eye.z);
      if (subject.ladder === undefined || subject.ladderCount !== subject.tiers.length) {
        subject.ladder = lodLadder(subject.tiers);
        subject.ladderCount = subject.tiers.length;
      }
      const ladder = subject.ladder;
      const selection = ladder.tiers.length === 0
        ? { level: 0, culled: false }
        : chooseLodTier(ladder.tiers, distance, {
            currentLevel: subject.current,
            ...(ladder.switchDistancesM === undefined ? {} : { switchDistancesM: ladder.switchDistancesM }),
          });
      if (selection.level !== subject.current) {
        const switchStartedAt = performance.now();
        subject.current = selection.level;
        subject.base.enabled = selection.level === 0;
        for (const tier of subject.tiers) {
          tier.node.enabled = tier.level === selection.level;
          if (tier.node.enabled) copyCasters(subject.base, tier.node);
        }
        tierSwitchHandler?.();
        switchTimes.push(Math.round((performance.now() - switchStartedAt) * 10) / 10);
        if (switchTimes.length > 512) switchTimes.shift();
      }
      tierOf[subject.entityId] = subject.current;
    }
  });

  // Post-processing belongs to the camera, not the scene. SSAO gives the
  // contact darkening that puts a crate on the ground instead of near it,
  // bloom lets sun-facing metal and the lamp heads glow, TAA takes the stair
  // step off every edge, and ACES rolls highlights off instead of clipping
  // them to white.
  const cameraComponent = camera.camera;
  // A camera frame only renders when the camera asks for its pass, and the
  // effects only apply after update(). Without both, this is an object that
  // does nothing and is destroyed at shutdown.
  // Post-processing is off on a software rasteriser: the capture tools run
  // there, they must still draw, and their frame times say nothing about the
  // target GPU either way.
  const gl = (app.graphicsDevice as unknown as { gl?: WebGL2RenderingContext }).gl;
  const debugInfo = gl?.getExtension("WEBGL_debug_renderer_info") as
    | { UNMASKED_RENDERER_WEBGL: number }
    | null
    | undefined;
  const rendererName = gl === undefined ? "" : String(gl.getParameter(debugInfo?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER));
  // ?post=1 forces the effects on even on a software rasteriser, so a capture
  // can show them; it is slower and it is still not a hardware measurement.
  const forced = new URLSearchParams(window.location.search).get("post") === "1";
  const softwareRenderer = detectSoftwareRenderer(rendererName) !== null && !forced;
  // The exposure is not a property of the post stack: it scales what the camera
  // writes whether or not the frame exists, and it belongs to the scene for the
  // same reason. It used to be set inside the frame's block below, so on a
  // software rasteriser - which is every capture the CI takes, because the
  // capture tools run on SwiftShader - the scene kept the engine default of 1.0
  // and every frame was rendered 43% brighter than the game, with no AO, no
  // bloom and no TAA on top. Measured in 8-bit with the ACES curve this camera
  // applies: the sky's zenith lands at 106 instead of 83, and lit sand at 158
  // instead of 132. The frames the look was judged by were not the picture the
  // player sees.
  app.scene.exposure = SCENE_EXPOSURE;
  // `?aart=N` draws the scene into a render target with N samples and no effects.
  //
  // The backbuffer is four samples or one and nothing in between: PlayCanvas sets
  // `samples = backBufferAntialias ? 4 : 1` and caps at maxSamples 4, so a two-sample
  // frame has to be an offscreen target. That makes this the switch that separates
  // the sample count from the route: N = 1, 2 and 4 all take the same path, and the
  // only thing that differs between them is how many samples the scene pays for.
  const aaTarget = ((): number | null => {
    const raw = new URLSearchParams(window.location.search).get("aart");
    if (raw === null) return null;
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed >= 1 && parsed <= 4 ? parsed : null;
  })();
  const frame = cameraComponent === undefined || (softwareRenderer && aaTarget === null) ? null : new CameraFrame(app, cameraComponent);
  // What the scene pass is actually multisampled at, published so a switch that
  // claims to change it can be checked instead of believed. The backbuffer and a
  // render target have different counts, and a row that reads fast because the flag
  // was ignored is the defect this number exists to catch.
  (globalThis as { __ECHO_FRAME_SAMPLES__?: number }).__ECHO_FRAME_SAMPLES__ = frame === null
    ? ((app.graphicsDevice as unknown as { samples?: number }).samples ?? 1)
    : (aaTarget ?? frame.rendering.samples);
  let volumetricAir: ReturnType<typeof configureVolumetricAir> | null = null;
  if (frame !== null && cameraComponent !== undefined) {
    // The frame tonemaps in its own pass, so the camera hands it linear light.
    // With both set to ACES the highlights were squeezed twice and the sky
    // landed above 250 on a fifth of the frame.
    cameraComponent.toneMapping = TONEMAP_NONE_VALUE;
    frame.rendering.toneMapping = TONEMAP_ACES;
    // SSAO reconstructs depth, so the frame has to keep a depth map.
    frame.rendering.sceneDepthMap = true;
    frame.ssao.enabled = true;
    frame.ssao.type = SSAOTYPE_LIGHTING;
    // The radius is in world units (PlayCanvas 2.25 sizes the disk from the
    // projection: ssDiskRadius = 0.5 * height * proj[5] * radius / -z). At 1.6 m
    // it only darkened the last metre of a crease, which is a sandbag seam and
    // nothing else. The pit is the case that matters: a 3 to 4 m revetment
    // meeting the floor is a junction whose occluder stands 3 m away, so 3 m is
    // the smallest radius that reaches it.
    frame.ssao.radius = 3;
    // The pass normalises by radius: peak = 0.1 * radius and the intensity is
    // scaled by it, so going 1.6 -> 3 at the old 0.5 would roughly double the
    // accumulated occlusion and turn the pit grey. 0.3 is the same look, larger.
    frame.ssao.intensity = 0.3;
    frame.ssao.samples = 16;
    frame.bloom.enabled = !bloomOff;
    frame.bloom.intensity = 0.05;
    frame.bloom.blurLevel = 8;
    frame.taa.enabled = true;
    if (aaTarget !== null) {
      // Same route, one variable: the sample count. The effects come off so the row
      // is about multisampling and nothing else.
      frame.rendering.samples = aaTarget;
      frame.ssao.enabled = false;
      frame.bloom.enabled = false;
      frame.taa.enabled = false;
    }
    // Air with the sun in it, and shafts from the lamp heads: opt-in, because
    // `AGENTS.md` forbids high-cost volumetrics as a default and the capture
    // checks that judge a frame run on a software rasteriser. `?fog=volumetric`.
    const volumetric = new URLSearchParams(window.location.search).get("fog") === "volumetric";
    volumetricAir = volumetric && frame !== null && aaTarget === null
      ? configureVolumetricAir(app, frame, {
          light: lighting.sun.light ?? null,
          horizon: skyTextures?.horizon ?? null,
          fallback: [HORIZON_COLOUR.r, HORIZON_COLOUR.g, HORIZON_COLOUR.b],
          sunAzimuthDeg: SUN_AZIMUTH_DEG,
          farClip,
        })
      : null;
    frame.update();
    // The frame builds its own render pass in its constructor and `update()`
    // configures that one. `createRenderPass()` returns a second, separate pass
    // that nothing ever updates, and the camera was rendering that one: its
    // compose pass kept the class default of TONEMAP_LINEAR, so the frame
    // gamma-encoded linear HDR with nothing compressing the top of the range.
    // Measured on the deployed build, at one pose: the sky's top 40% was 34.3%
    // pure white and the ground had 39% less saturation than the same scene
    // tonemapped. The frame's own pass is the one that has to be rendered.
    const framedPass = (frame as unknown as { renderPassCamera?: ReturnType<typeof frame.createRenderPass> })
      .renderPassCamera;
    cameraComponent.framePasses = [framedPass ?? frame.createRenderPass()];
  }

  // Named once the graph is complete: every material the scene can draw gets the
  // name of the entity that draws it, so the engine's stats and any audit read
  // "ground-level-3-ripples" instead of 142 materials called "Untitled".
  nameUnnamedMaterials(root);

  return {
    setTierSwitchHandler: (handler: (() => void) | undefined) => {
      tierSwitchHandler = handler;
    },
    root,
    camera,
    entityCount: level.entities.length,
    structureNodeCount,
    masonryNodeCount,
    contactPatches: { props: propPatchCount, structures: structurePatchCount },
    terrain,
    ground: heightAt,
    surface: surfaceUnder,
    groundWeight,
    scatter,
    clipmap: clipmapGround,
    rowSwitches,
    environment: {
      materials,
      dispose: () => {
        materials.dispose();
        sky?.dispose();
        lighting.dispose();
      },
    },
    dispose: () => {
      footprints.dispose();
      rubble.dispose();
      scatter?.dispose();
      terrain?.dispose();
      root.destroy();
      if (frame !== null && cameraComponent !== undefined) cameraComponent.framePasses = [];
      frame?.destroy();
      materials.dispose();
      air.dispose();
      volumetricAir?.dispose();
      sky?.dispose();
      lighting.dispose();
      for (const material of standInMaterials) material.destroy();
    },
  };
};
