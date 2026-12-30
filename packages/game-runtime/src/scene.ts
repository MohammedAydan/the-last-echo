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
import { BLEND_NORMAL, CameraFrame, Color, Entity, SSAOTYPE_LIGHTING, StandardMaterial, TONEMAP_ACES, Vec2, type Application } from "playcanvas";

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
import { dropStage, QUALITY_STAGE_ORDER, resolveQuality, type QualityStage } from "./visuals/quality.js";
import { createMaterialLibrary, type MaterialLibrary } from "./visuals/materials.js";
import { DEFAULT_GROUND_GRID, buildDunes, buildGround, buildLighting, buildSky, horizonColour, HORIZON_COLOUR, SUN_AZIMUTH_DEG, type GroundSurface } from "./visuals/site.js";
import { groundMacro, groundMacroTone } from "./visuals/ground-tone.js";
import { configureAir, configureVolumetricAir } from "./visuals/atmosphere.js";
import { buildClipmapGround, type ClipmapGround } from "./visuals/clipmap-ground.js";
import { createRipples, DEFAULT_RIPPLES, fbm } from "@echo/terrain";
import type { GroundKind } from "@echo/gameplay";
import { buildTerrain, type TerrainAssets, type TerrainHandle } from "./visuals/terrain.js";
import { buildScatter, type ScatterHandle, type ScatterPiece } from "./visuals/scatter.js";
import { buildStructures } from "./visuals/structures.js";
import { ContactPatches, contactPatchFor, contactPatchMaterial, footprintOf } from "./visuals/contact.js";
import { createFootprintLayer } from "./visuals/footprints.js";
import { GROUND_MARKS, expandGroundMarks } from "./visuals/ground-marks.js";
import { buildRubble } from "./visuals/rubble.js";
import { cutFor, groundSurface, restingY, supportContext } from "@echo/support";
import { surfaceForGround, type SurfaceType } from "@echo/gameplay";
import { mergeStaticGroup } from "./visuals/static-merge.js";
import { buildMergedRow, createRowSwitch, rowPivots, type RowSwitch } from "./visuals/row-merge.js";
import {
  adoptMaps,
  blendGroundSets,
  groundWeightBorder,
  groundWeightVerdict,
  setGroundWeightMap,
  setSurfaceMetres,
  tintAdopted,
} from "./visuals/materials.js";
import { GROUND_WEIGHT_METRES, groundWeightTexture } from "./visuals/ground-weight.js";
import { apronWeight, groundKindForApron } from "./visuals/ground-apron.js";
import { CLOTH_SWATCH_METRES, clothScalesFor } from "./visuals/cloth-scale.js";
import { createTexture } from "./visuals/textures.js";
import { trimFor } from "./visuals/surface-exposure.js";
import type { MaterialOverrides, SkyTextures } from "./boot.js";



// The exposure the tonemap is applied at. One scalar, deliberately: the scene's
// linear radiance is what it is, and this is the one number that decides where
// the frame sits on the curve. Chosen from the measured linear distribution
// (docs/EXPOSURE_PROBE.md) rather than by eye.
const SCENE_EXPOSURE = 0.7;

export interface SceneEnvironment {
  readonly materials: MaterialLibrary;
  dispose(): void;
}

export interface SceneHandle {
  readonly root: Entity;
  readonly camera: Entity;
  readonly entityCount: number;
  readonly structureNodeCount: number;
  /** Contact patches drawn, split by where their footprint came from. */
  readonly contactPatches: { readonly props: number; readonly structures: number };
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
// The swatch and the per-asset UV scales live in `visuals/cloth-scale.ts`, with the
// reachability test that goes with them: one asset can carry two materials at
// different UV densities and both have to be reachable, which a `find` lookup
// silently prevented.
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

/**
 * World metres one repeat of the far ground's maps covers.
 *
 * Twelve, not the plateau's 1.2: at 40 m a pixel row covers 1.17 m of ground
 * along depth and at 80 m about 4.7 m, so a 12 m tile with 6 m of content in it
 * puts 4 to 8 pixels across a feature for the whole range the far ground is
 * seen at. The near tile is one pixel wide at 40 m, which is aliasing rather
 * than detail.
 */
const FAR_TILE_METRES = 12;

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

const standInMaterial = (colour: Color, emissive: boolean): StandardMaterial => {
  const material = new StandardMaterial();
  material.diffuse = colour;
  material.specular = new Color(0.05, 0.05, 0.05);
  material.useMetalness = false;
  if (emissive) material.emissive = new Color(colour.r * 0.35, colour.g * 0.35, colour.b * 0.35);
  material.update();
  return material;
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
): SceneHandle => {
  const root = new Entity("level-root");
  app.root.addChild(root);
  let clipmapGround: ClipmapGround | null = null;

  const bounds = level.manifest.worldBounds;
  // The far ground reaches 2 km. A far clip of 1.1 km cut it off and left the
  // sky filling the gap: the horizon showed the skybox, not the terrain, and
  // whatever the sky had below its own horizon read as landscape. It is named
  // here because the air is solved against it rather than picked by eye.
  const farClip = Math.max(400, Math.max(bounds.x, bounds.z) * 1.4, 4200);
  const lighting = buildLighting(app, root);
  // A real HDR sky replaces the procedural dome, and lights the scene as an
  // environment: that is what gives metal and cloth their reflections and the
  // ground its soft bounce, which no amount of directional light fakes.
  const sky = skyTextures === null ? buildSky(app, root, bounds) : null;
  if (skyTextures !== null) {
    app.scene.skybox = skyTextures.skybox;
    app.scene.envAtlas = skyTextures.atlas;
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
    app.scene.skyboxIntensity = intensity * skyTextures.exposure * SKY_EXPOSURE;
    (globalThis as { __ECHO_SKY__?: unknown }).__ECHO_SKY__ = {
      exposure: skyTextures.exposure,
      intensity,
      skyboxIntensity: app.scene.skyboxIntensity,
    };
    // An environment atlas lights every surface on its own, so the flat ambient
    // term the procedural sky needed would now be a second sky: it washes the
    // sand out and flattens every shadow.
    app.scene.ambientLight = new Color(0.072, 0.076, 0.086);
  }
  // Diagnostic arms for a place that reads black. `?light=sun` leaves the sun and
  // switches off everything else - the sky's own light, the fill light - and draws
  // the skybox at zero intensity, so the frame is the sun alone on black.
  // `?light=ibl` leaves the sky and switches the sun off. Two frames say which
  // source a surface is not getting, which a single frame cannot: a black pit is
  // equally consistent with no sun, no sky, or neither.
  // `?bias=0` or `?bias=0.002` sets the sun's shadow bias for one capture. Two
  // frames at the same pose settle what the number means in metres: if nothing
  // moves, the bias does nothing at that value; if the shadow shifts by
  // centimetres, it is world units; if it shifts by metres, it is normalised depth.
  // The value is not a tuning knob until that is known.
  const biasArm = typeof location === "undefined" ? null : new URLSearchParams(location.search).get("bias");
  if (biasArm !== null) {
    const sun = lighting.sun as Entity & { light?: { shadowBias: number } };
    const value = Number(biasArm);
    if (sun.light !== undefined && Number.isFinite(value)) {
      sun.light.shadowBias = value;
      (globalThis as { __ECHO_SHADOW_BIAS__?: unknown }).__ECHO_SHADOW_BIAS__ = value;
    }
  }
  const lightArm = typeof location === "undefined" ? null : new URLSearchParams(location.search).get("light");
  if (lightArm === "sun" || lightArm === "ibl") {
    const fill = root.findByName("sky-fill") as (Entity & { light?: { intensity: number } }) | null;
    const sun = lighting.sun as Entity & { light?: { intensity: number } };
    if (lightArm === "sun") {
      if (fill !== null && fill.light !== undefined) fill.light.intensity = 0;
      app.scene.skyboxIntensity = 0;
    } else if (sun.light !== undefined) {
      sun.light.intensity = 0;
    }
    (globalThis as { __ECHO_LIGHT_ARM__?: unknown }).__ECHO_LIGHT_ARM__ = lightArm;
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
  // The sun is not drawn here any more: it is baked into the sky texture, so
  // there is no geometry in front of the sky and no second thing composited
  // over it.
  const materials = createMaterialLibrary(app);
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
  // How the cut surfaces are drawn, on the record.
  //
  // A pit that reads as a black hole with a lit rim is one of two things: not lit -
  // which the two `?light=` arms answer - or drawn with its back faces toward the
  // camera, which is a material flag plus a winding. A back face is not lit by
  // anything the sun does, so it survives every lighting experiment; the flag is
  // the only cheap way to rule it out. `cull` says which side is kept,
  // `twoSidedLighting` says whether the engine flips the normal for the other one,
  // and the albedo is here because a dark terracotta scan in full shadow is a third
  // explanation that needs no defect at all.
  (globalThis as { __ECHO_CUT_MATERIALS__?: unknown }).__ECHO_CUT_MATERIALS__ = (
    [
      ["sand", materials.sand],
      ["sandCut", materials.sandCut],
      ["sandCutBox", materials.sandCutBox],
      ["strata", materials.strata],
      ["floorDirt", materials.floorDirt],
    ] as const
  ).map(([label, material]) => ({
    label,
    cull: material.cull,
    twoSidedLighting: material.twoSidedLighting,
    blendType: material.blendType,
    depthWrite: material.depthWrite,
    diffuse: [material.diffuse.r, material.diffuse.g, material.diffuse.b],
    useSkybox: (material as unknown as { useSkybox?: boolean }).useSkybox ?? null,
  }));
  adoptMaps(materials.sand, materialOverrides.ground, trimFor("ground", 1));
  adoptMaps(materials.sandBox, materialOverrides.ground, trimFor("ground", 1));
  adoptMaps(materials.sandCut, materialOverrides.cut, trimFor("cut", 0.75));
  adoptMaps(materials.sandCutBox, materialOverrides.cut, trimFor("cut", 0.75));
  adoptMaps(materials.strata, materialOverrides.cut, trimFor("cut", 0.75));
  // `?pit=tint` puts the withdrawn dug-sand tint back on the pit's own cut faces,
  // composing with their trim instead of replacing it, as an arm rather than a
  // change: the numbers say it lifts the interior by 19% of its luminance and takes
  // its saturation from 0.46 to 0.30, and whether that is enough to see the strata
  // is a question only a frame answers.
  //
  // The tint is the one the comment above says was withdrawn: the excavated scan
  // averages (0.321, 0.172, 0.085) in linear and (0.321, 0.219, 0.145) is where it
  // needs to be, so the multiplier is (1.00, 1.27, 1.71). It goes on `sandCut`,
  // which is the pit's cut faces, and not on `sandCutBox`, which is the cap ring,
  // the skirt, the floor plates and the spoil - the surfaces it reached last time.
  if (typeof location !== "undefined" && new URLSearchParams(location.search).get("pit") === "tint") {
    tintAdopted(materials.sandCut, [1.0, 1.27, 1.71], { compose: true });
  }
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
  const plateauMaterial = materials.sand.clone();
  // Three sets on one material: the ripples it is, the dust the clearing mixes in,
  // and the apron's gravel. The gravel goes in as a named sampler because the
  // detail slot is the dust and there is no free slot left for it - see
  // THREE_SET_GROUND_ALBEDO. Passing it is what turns the apron from a material
  // switch into a blend.
  blendGroundSets(plateauMaterial, dust.material, gravel.material);
  const groundSets = {
    ripples: { kind: "ripples", material: plateauMaterial, tileMetres: 1.2 },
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
  // The apron's weight: 1 on the gravel that skirts the trench, 0 on open sand.
  // The material reads the green channel as SAND-ness (`1 - gravel`), so this
  // goes in as gravel-ness and `groundWeightPixels` inverts it.
  //
  // It was never passed. `groundWeightPixels` writes green as `1 - gravel` with
  // `gravel` defaulting to 0 when the argument is missing, so green came out 255
  // for every texel, the shader's `gravelWeight = 1.0 - weights.g` was 0 at every
  // pixel, and both the gravel albedo (the named sampler) and the gravel relief
  // (the weighted whiteout in the normal chunk) ran against a zero weight. The
  // apron has not been drawn in a single frame since it was added, and it failed
  // silently: a blend with a zero weight looks exactly like a blend nobody asked
  // for.
  const apronAt = (x: number, z: number): number => apronWeight(cuts, x, z);
  // The one answer to "what is under this point", for both consumers: the pixel's
  // gravel comes from `apronAt` as a weight, and a footstep gets the same field
  // thresholded at its midpoint.
  //
  // They were two implementations until now - `insideCut(cuts, x, z, 6)` for the
  // footstep and the weight texture for the pixel - and they agreed only by
  // accident: the field's offset is 6 m because the old margin was 6, but the
  // field also wanders 1.5 m and mixes across 1 m. That is how the apron went a
  // whole branch with a zero weight in the texture while the cut test was
  // perfectly happy: a player could stand on gravel the frame never drew. One
  // function means the next edit cannot split them again.
  //
  // The boundary moves with it, deliberately: it was `distance < 6` and it is now
  // the field's midpoint, `distance <= 5.5 + 1.5 * wander(x, z)`, so between 4 and
  // 7 m, ragged instead of a rectangle offset. The frame and the footstep change
  // together, which is the point.
  // Typed as the vocabulary it feeds, not as the words this file happens to use.
  // It was `"gravel" | "sand"`, and `surfaceForGround` knows `ripples`, `dust`
  // and `gravel` - so every step on the plateau threw "no surface for ground
  // kind \"sand\"" from inside the step, and the player could not walk. A
  // function whose return type is a different list of words from its consumer's
  // argument type is a compile error waiting for someone to write the type down.
  const groundKindAt = (x: number, z: number): GroundKind => groundKindForApron(apronAt(x, z));
  // A capture arm that takes the weight out of the picture without touching the
  // material: `?weight=white` installs a 1x1 white map in the aoMap slot, so every
  // pixel reads setWeight 1 and the detail slot cannot reach the frame at all.
  //
  // It exists to separate two things a frame cannot: a darkening that comes
  // through the weight and the detail slot, and a darkening that is in the chunk's
  // shading and does not care what the weight is. If a band that moved between two
  // arms still moves with the weight pinned to 1, the slot is exonerated and the
  // term is in the lighting.
  const weightArm = typeof location === "undefined" ? null : new URLSearchParams(location.search).get("weight");
  const weightPinned = weightArm === "white";
  // `?weight=show` paints the blend's own state into the ground instead of the
  // sand: red is the weight the shader computed, green is 1 when the AO slot is
  // compiled into that variant. The material parameter is set here, before the
  // clipmap clones the material, so the clone carries it.
  if (weightArm === "show") plateauMaterial.setParameter("weightShow", 1);
  setGroundWeightMap(
    plateauMaterial,
    weightPinned
      ? createTexture(app, 1, new Uint8ClampedArray([255, 255, 255, 255]))
      : groundWeightTexture(app, groundWeight, { centre: CAMP_CENTRE, metres: GROUND_WEIGHT_METRES }, apronAt),
    CAMP_CENTRE,
    GROUND_WEIGHT_METRES,
  );
  // The delivery path, on the record, because a frame cannot say which part of it
  // is wrong. Two things are recorded and nothing is decided here:
  //
  // 1. The weight the shader will read at the places the captures measure. The
  //    bake runs 1 - clearingAt, the material samples it clamp-to-edge, and a
  //    weight of 1 means `mix(albedoSecond, albedoTexture, 1)` is the base map -
  //    so a point outside the box cannot see the detail slot at all, whatever
  //    that slot holds.
  // 2. The border, which is what every point outside the box reads.
  (globalThis as { __ECHO_GROUND__?: unknown }).__ECHO_GROUND__ = {
    campCentre: CAMP_CENTRE,
    // Which arm this page is: false is the baked weight, true is the 1x1 white
    // probe that takes the detail slot out of the picture.
    weightPinned,
    boxMetres: GROUND_WEIGHT_METRES,
    border: groundWeightBorder((u, v) =>
      groundWeight(
        CAMP_CENTRE[0] + (u - 0.5) * GROUND_WEIGHT_METRES,
        CAMP_CENTRE[1] + (v - 0.5) * GROUND_WEIGHT_METRES,
      ),
    ),
    probes: ([[-53.4, 52.3], [-46.6, 50.4], [-53.0, 56.3], [-29.4, 36.0]] as const).map(([x, z]) => ({
      x,
      z,
      metresFromCentre: Math.hypot(x - CAMP_CENTRE[0], z - CAMP_CENTRE[1]),
      setWeight: groundWeight(x, z),
      apron: apronAt(x, z),
    })),
    // Whether the apron's channel carries anything at all, over the same box the
    // bake covers. `max` was 0 before the field was passed and 0 is what a
    // missing argument looks like from inside the shader.
    apron: (() => {
      let max = 0;
      let aboveHalf = 0;
      let samples = 0;
      for (let j = 0; j < 128; j += 1) {
        for (let i = 0; i < 128; i += 1) {
          const x = CAMP_CENTRE[0] + ((i + 0.5) / 128 - 0.5) * GROUND_WEIGHT_METRES;
          const z = CAMP_CENTRE[1] + ((j + 0.5) / 128 - 0.5) * GROUND_WEIGHT_METRES;
          const value = apronAt(x, z);
          max = Math.max(max, value);
          if (value > 0.5) aboveHalf += 1;
          samples += 1;
        }
      }
      return { max, shareAboveHalf: aboveHalf / samples };
    })(),
  };
  // The clearing is not a surface of its own and must not be one. Handing its
  // triangles to a second material put a hard edge at the halfway weight: on one
  // side a fifty-fifty sand-and-dust mix, on the other a hundred per cent dust,
  // with the grain scale jumping from 1.2 m to 2.0 m at the same line, and the
  // line following triangle boundaries because triangles are bucketed by their
  // centres. The mix already carries the clearing, from 1 in the middle to 0
  // outside, so the ground is one material and the weight does the work.
  //
  // The apron is the same argument. `surfaceAt` used to return the gravel set for
  // every point the cut test liked, and the gravel set is the blend's THIRD SET -
  // a pair of maps handed to `blendGroundSets`, never wired with the three-set
  // chunk itself. So the apron's region was drawn by a material that has no blend
  // in it, the weight texture was never read there, and 0022's gravel mix could
  // only ever run in the one-metre ring at the boundary where a triangle's centre
  // happened to fall on the ripples side. The weight already carries the apron
  // across the whole box, so the ground is one material here too.
  //
  // The gravel set is still built and still passed to `blendGroundSets`: it is the
  // source of the apron's albedo and normal maps. It is just not a surface.
  const surfaceAt = (): GroundSurface => groundSets.ripples;
  // The four drawn surfaces, named for the footstep model. The camp's dusty
  // soil is sand under a foot: same grain, dry and walked over, and the library
  // has no separate soil step.
  // The ground kind to the surface it sounds like, from the one exhaustive
  // table. No default: an unmapped kind throws rather than quietly becoming sand.
  const surfaceUnder = (x: number, z: number): SurfaceType => surfaceForGround(groundKindAt(x, z));

  // A prop stands on whatever is under it: the pit floor inside the dig, the
  // plateau elsewhere. Defined before the ground so the clipmap can sample the
  // same surface the props will rest on instead of a second copy of it.
  const support = supportContext(structures, bounds);
  const rippleOnly = createRipples(() => 0, { ...DEFAULT_RIPPLES, centre: CAMP_CENTRE });
  // One surface for the whole level: the clipmap draws it and every prop is
  // placed on it. Two answers to "where is the ground" is how a prop ends up
  // 2.5 cm under the mesh it is standing on.
  const surfaceHeight = groundSurface(support, rippleOnly);
  // A dune lip just inside the rim, so the plateau edge reads as a ridge rather
  // than as a rule. It is exactly zero at the boundary, so the far ground still
  // meets the plateau at y = 0 on the line it is supposed to meet it on, and it
  // fades out by 34 m in. Nothing in the level stands nearer than |x| 29 or
  // |z| 19, so no placement and no support query can be moved by it.
  const edgeRidge = (x: number, z: number): number => {
    const inside = Math.min(bounds.x / 2 - Math.abs(x), bounds.z / 2 - Math.abs(z));
    if (inside <= 0 || inside > 34) return 0;
    const rise = smoothstep(0, 5, inside);
    const fall = 1 - smoothstep(18, 34, inside);
    const along = fbm(x / 60, z / 60, 3, 2, 71.9);
    return (1.2 + 2.4 * along) * rise * fall;
  };
  const plateauHeight = (x: number, z: number): number => surfaceHeight(x, z) + edgeRidge(x, z);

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

  // The far ground starts exactly where the plateau ends, so it goes in before
  // anything is placed on the ground and everything can ask it for a height.
  const terrain = terrainAssets === null
    ? null
    : buildTerrain(app, root, terrainAssets.rings, terrainAssets.fields, {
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
        tileMetres: FAR_TILE_METRES,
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
    let low = centre;
    for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
      const dx = sx * halfWidth;
      const dz = sz * halfDepth;
      const sample = heightAt(x + dx * cos + dz * sin, z - dx * sin + dz * cos);
      if (sample < low && centre - sample <= FOOTPRINT_STEP) low = sample;
    }
    return low;
  };
  // The haze dunes exist to hide the join between a procedural gradient and the
  // ground. With a real sky the horizon is the sky's own, and the unlit dunes
  // read as white lens shapes lying along it, so they stay out of the scene.
  if (skyTextures === null) buildDunes(root, bounds, materials);
  // Every piece that stands on the ground gets a soft dark patch under it. One
  // mesh for the lot: the falloff rides in the vertex alpha, so the whole site
  // costs one draw call and no texture.
  const contactPatches = new ContactPatches();
  const patchMaterial = contactPatchMaterial(materials.contactShadow);

  // The ground function goes in: a structure's manifest y is an offset above
  // the surface it stands on for the kinds that stand on the ground, and the
  // builder adds it here rather than reading the number as a world height.
  const structureNodeCount = buildStructures({ app, lib: materials, ground: heightAt }, root, structures, structureInstances);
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
      loaded.setPosition(
        entity.position[0],
        restingY(
          entity.position[1],
          restUnder(entity.position[0], entity.position[2], footprint.halfWidth, footprint.halfDepth, entity.yaw ?? 0),
        ),
        entity.position[2],
      );
      {
        // The dark where the piece meets the sand. Sized from the piece's own
        // geometry, so a basket and a tent get patches of their own size, and
        // placed at the ground under it, which inside the dig is the pit floor.
        contactPatches.add(
          [entity.position[0], heightAt(entity.position[0], entity.position[2]), entity.position[2]],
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
        loaded.forEach((node) => {
          const render = (node as Entity & { render?: { meshInstances: readonly { material: unknown }[] } }).render;
          for (const instance of render?.meshInstances ?? []) {
            const material = instance.material as StandardMaterial;
            const base = material.diffuse;
            material.diffuse = new Color(base.r * grade[0], base.g * grade[1], base.b * grade[2]);
            material.update();
          }
        });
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
      for (const cloth of clothScalesFor(entity.asset.assetId)) {
        const scale = cloth.metresPerTile / CLOTH_SWATCH_METRES;
        loaded.forEach((node) => {
          const render = (node as Entity & { render?: { meshInstances: readonly { material: unknown }[] } }).render;
          for (const instance of render?.meshInstances ?? []) {
            const material = instance.material as StandardMaterial;
            // The loader appends a suffix to some material variants, so the match
            // is a prefix; the scale is applied once because each instance is
            // visited once and carries the value forward.
            if (!(material.name ?? "").startsWith(cloth.material)) continue;
            // Two tents in the field base share one loaded material, so the scale
            // is recorded on the material rather than applied once per instance:
            // a multiplier applied twice is a different number, not a bigger one.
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
            if (cloth.tint !== undefined) {
              material.diffuse = new Color(cloth.tint[0], cloth.tint[1], cloth.tint[2]);
            }
            material.diffuseMapTiling = new Vec2(material.diffuseMapTiling.x * scale, material.diffuseMapTiling.y * scale);
            material.normalMapTiling = new Vec2(material.normalMapTiling.x * scale, material.normalMapTiling.y * scale);
            material.glossMapTiling = new Vec2(material.glossMapTiling.x * scale, material.glossMapTiling.y * scale);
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
  const rowSwitches: RowSwitch[] = [];
  const mergedRow = buildMergedRow(app, root, "merged-row:sandbag", rowBags);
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
  const qualityParams = new URLSearchParams(window.location.search);
  // ?post=1 forces the effects on even on a software rasteriser, so a capture
  // can show them; it is slower and it is still not a hardware measurement.
  const forced = qualityParams.get("post") === "1";
  const softwareRenderer = detectSoftwareRenderer(rendererName) !== null && !forced;
  // What the frame is allowed to do. A preset resolves to a set of stages, each
  // stage can be switched off underneath it, and a software rasteriser always
  // resolves to `off` - which is what keeps every capture we have already judged
  // measuring the thing it measured.
  // Only the stages the URL actually names, because `exactOptionalPropertyTypes`
  // is on: an override that is present and `undefined` is a different thing from
  // one that is absent, and the resolver reads the difference.
  const stageOverrides = (): Partial<Record<QualityStage, boolean>> => {
    const result: Partial<Record<QualityStage, boolean>> = {};
    for (const name of QUALITY_STAGE_ORDER) {
      const value = qualityParams.get(name);
      if (value !== null) result[name] = value !== "off";
    }
    return result;
  };
  // The setting belongs to the UI: it survives a restart, and the renderer does
  // not. So the renderer reads it and never writes it - one owner, one direction -
  // and the read is optional, because the two branches can land in either order.
  // Absent is a normal state, not an error: it means the UI build is not this one.
  const uiQuality = (): string | null => {
    const ui = (globalThis as { __ECHO_UI__?: { quality?: () => unknown } }).__ECHO_UI__;
    if (ui === undefined || typeof ui.quality !== "function") return null;
    const value = ui.quality();
    return typeof value === "string" ? value : null;
  };
  const urlQuality = qualityParams.get("quality");
  // A URL beats the setting, because a capture has to be able to pin a preset the
  // player's saved choice would otherwise override.
  const qualitySource = urlQuality !== null ? "url" : uiQuality() !== null ? "ui" : "default";
  const requestedQuality = urlQuality ?? uiQuality();
  if (qualitySource === "default" && !softwareRenderer) {
    console.info("[quality] no ?quality= and no __ECHO_UI__.quality(); using the renderer's own default");
  }
  const quality = resolveQuality({
    requested: requestedQuality,
    software: softwareRenderer,
    overrides: stageOverrides(),
  });
  const frame = cameraComponent === undefined || !quality.frame ? null : new CameraFrame(app, cameraComponent);
  let volumetricAir: ReturnType<typeof configureVolumetricAir> | null = null;
  if (frame === null && quality.frame) {
    // Asked for a frame on a renderer that has none. The frame is built once, in
    // this function, so this is not a settings change that can be applied live -
    // say so rather than quietly running something else.
    (globalThis as { __ECHO_QUALITY_PENDING__?: unknown }).__ECHO_QUALITY_PENDING__ = {
      requested: requestedQuality,
      source: qualitySource,
      reason: "the camera frame is built at scene build time; this needs a reload",
    };
  }
  if (frame !== null && cameraComponent !== undefined) {
    // The frame tonemaps in its own pass, so the camera hands it linear light.
    // With both set to ACES the highlights were squeezed twice and the sky
    // landed above 250 on a fifth of the frame.
    cameraComponent.toneMapping = TONEMAP_NONE_VALUE;
    frame.rendering.toneMapping = TONEMAP_ACES;
    // SSAO reconstructs depth, so the frame keeps a depth map only when it runs.
    frame.rendering.sceneDepthMap = quality.ssao;
    frame.ssao.enabled = quality.ssao;
    frame.ssao.type = SSAOTYPE_LIGHTING;
    // The radius is in world units (PlayCanvas 2.25 sizes the disk from the
    // projection: ssDiskRadius = 0.5 * height * proj[5] * radius / -z).
    //
    // 1.0, not 3. A 3 m kernel is wider than the space it was aimed at: the main
    // pit is 18 by 12 by 2.8 m, so from anywhere inside it every direction within
    // 3 m holds a wall, the floor or the rim. SSAO of this type multiplies the
    // sky's light, and the sky is all a shadowed pit wall has - so a kernel wider
    // than the hole takes the hole to black, which is what the frames show.
    //
    // 1.0 is the tent and the canopy: a 2 m panel meeting the ground occludes its
    // own contact line, and the contact darkening is the thing AO is for. Props
    // smaller than that - a sandbag, a basket - want about 0.3, which a single
    // screen-space radius cannot also be; their contact is carried by the painted
    // patches and the footprint layer instead.
    frame.ssao.radius = 1;
    // The pass normalises by radius: peak = 0.1 * radius and the intensity is
    // scaled by it. Holding intensity x peak constant keeps the look at a crease
    // while shrinking the footprint: 0.3 x 3 = 0.9 x 1.0, so the occlusion a
    // crease gets is unchanged and only its reach is a third of what it was.
    frame.ssao.intensity = 0.9;
    frame.ssao.samples = 16;
    frame.bloom.enabled = quality.bloom;
    frame.bloom.intensity = 0.05;
    frame.bloom.blurLevel = 8;
    frame.taa.enabled = quality.taa;
    // Air with the sun in it, and shafts from the lamp heads: opt-in, because
    // `AGENTS.md` forbids high-cost volumetrics as a default and the capture
    // checks that judge a frame run on a software rasteriser. `?fog=volumetric`.
    const volumetric = new URLSearchParams(window.location.search).get("fog") === "volumetric";
    volumetricAir = volumetric && frame !== null
      ? configureVolumetricAir(app, frame, {
          light: lighting.sun.light ?? null,
          horizon: skyTextures?.horizon ?? null,
          fallback: [HORIZON_COLOUR.r, HORIZON_COLOUR.g, HORIZON_COLOUR.b],
          sunAzimuthDeg: SUN_AZIMUTH_DEG,
          farClip,
        })
      : null;
    app.scene.exposure = SCENE_EXPOSURE;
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

    // Auto: a hardware renderer starts at the preset it was given and drops one
    // stage at a time, in cost order, only when the frame is actually over
    // budget - and every drop is recorded, because a downgrade nobody can read in
    // the logs is a downgrade nobody can debug. `?quality=` pins the choice and
    // turns auto off; `?budget=` moves the threshold, in milliseconds.
    let live = quality;
    const dropped: string[] = [];
    const budget = Number(qualityParams.get("budget") ?? 16.7);
    const auto = qualityParams.get("quality") === null && Number.isFinite(budget) && budget > 0;
    const publishQuality = (): void => {
      (globalThis as { __ECHO_QUALITY__?: unknown }).__ECHO_QUALITY__ = {
        requested: requestedQuality ?? (auto ? "auto" : "full"),
        source: qualitySource,
        software: softwareRenderer,
        budget: auto ? budget : null,
        dropped,
        stages: live,
      };
    };
    publishQuality();
    // The setting can change while the game runs. Poll it once a frame - a function
    // call and a string compare - and re-resolve when it does. A preset that would
    // need the frame when there is none cannot be applied live, because the frame
    // is built once in this function; that case is recorded rather than silently
    // ignored.
    let appliedRequest = requestedQuality;
    app.on("update", () => {
      const nextRequest = qualityParams.get("quality") ?? uiQuality();
      if (nextRequest === appliedRequest) return;
      appliedRequest = nextRequest;
      const next = resolveQuality({
        requested: nextRequest,
        software: softwareRenderer,
        overrides: stageOverrides(),
      });
      live = next;
      dropped.length = 0;
      frame.ssao.enabled = next.ssao;
      frame.bloom.enabled = next.bloom;
      frame.taa.enabled = next.taa;
      frame.rendering.sceneDepthMap = next.ssao;
      frame.update();
      publishQuality();
    });
    if (auto) {
      let sampled = 0;
      let total = 0;
      app.on("frameend", () => {
        const stats = app.stats as unknown as { frame?: { ms?: number; dt?: number } };
        const ms = stats.frame?.ms ?? (stats.frame?.dt ?? 0) * 1000;
        if (!(ms > 0)) return;
        sampled += 1;
        total += ms;
        if (sampled < 30) return;
        const mean = total / sampled;
        sampled = 0;
        total = 0;
        if (mean <= budget) return;
        const next = dropStage(live);
        if (next.dropped === null) return;
        live = next.stages;
        dropped.push(next.dropped);
        if (next.dropped === "ssao") frame.ssao.enabled = false;
        if (next.dropped === "bloom") frame.bloom.enabled = false;
        if (next.dropped === "taa") frame.taa.enabled = false;
        frame.update();
        publishQuality();
      });
    }
  }

  return {
    root,
    camera,
    entityCount: level.entities.length,
    structureNodeCount,
    contactPatches: { props: propPatchCount, structures: structurePatchCount },
    terrain,
    ground: heightAt,
    surface: surfaceUnder,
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
