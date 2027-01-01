/**
 * Material library for the Giza site.
 *
 * Every surface is a metalness/roughness material with a generated colour map,
 * a generated normal map, and a gloss map carried in that normal map's alpha, so
 * light has something to catch on sand, mudbrick and canvas and the highlight
 * varies across the surface instead of sitting at one value. The palette is
 * earth and grey with one accent (a faded signal orange used on survey markers,
 * lamp housings and painted steel only).
 *
 * Three things here are deliberate and each one cost a night somewhere:
 *
 * - The maps are built from the fields in `surface-fields.ts`, which are pure
 *   and testable. A field that produces a flat normal is a fact about the field,
 *   and it should fail a test rather than a frame.
 * - The tilt in each normal map is an angle, not a multiplier on a raw gradient.
 *   See `normalTexture` for why the multiplier was decorative.
 * - The gloss map is the normal map's alpha. The normal decode never reads it,
 *   so the roughness variation costs no texture, no upload and no second sample.
 */
import { Color, StandardMaterial, Vec2, type Application, type GraphNode, type Texture } from "playcanvas";
import { fbm } from "@echo/terrain";
import { materialById, TINTS, type MaterialDescriptor, type Rgb as DescriptorRgb } from "@echo/material";
import { colourPixels, createTexture, createTextureFromSource, detailNormalTexture, glossPixels, normalPixels, sampleField, type Rgb, type Sample } from "./textures.js";
import {
  cavityOf,
  canvasHeight,
  glossField,
  fibreDetail,
  grainDetail,
  limestoneHeight,
  mudbrickHeight,
  ropeHeight,
  sandCutHeight,
  sandGrain,
  farSandHeight,
  sandHeight,
  steelHeight,
  STRATA_COLOURS,
  strataHeight,
  timberHeight,
} from "./surface-fields.js";

export interface Surface {
  readonly colour: Texture;
  readonly normal: Texture;
  readonly gloss: Texture;
}

/**
 * One surface's three maps, already decoded.
 *
 * Present when the baked files loaded, absent when they did not - and absent is
 * the whole fallback. The generator below stays the only thing that decides what
 * a surface looks like, and `pnpm assets:surfaces --check` fails the build if a
 * baked file stops matching it.
 */
export interface SurfaceSource {
  readonly colour: HTMLImageElement | ImageBitmap;
  readonly normal: HTMLImageElement | ImageBitmap;
  readonly gloss: HTMLImageElement | ImageBitmap;
}

/** Every surface the build baked, keyed as `SURFACE_SPECS` keys them. */
export type SurfaceSources = Partial<Record<SurfaceKey, SurfaceSource>>;

export interface SurfaceSpec {
  readonly size: number;
  readonly height: Sample;
  readonly tint: (height: number, u: number, v: number) => Rgb;
  /** The steep face of this surface, in degrees. A property of the material. */
  readonly tiltDegrees: number;
  /** How much its cavities darken the albedo, as a fraction of its deepest pit. */
  readonly cavity: number;
}

/**
 * What building one generated surface costs, stage by stage.
 *
 * The library's own mark says `surfaces` is where the boot's seconds are, and
 * that is twelve calls to `surface()`: on a frame that came back as 35.4 s, or
 * 2.9 s a surface, against 130 ms for the same surface in Node. A single number
 * for the whole call cannot say whether the gap is the field, the maps, the
 * percentiles or the cavity, and the four scale with different things - texels,
 * sort cost, kernel radius - so they are separated here rather than argued
 * about. Published per surface so a frame reports the same six numbers Node
 * does, and the ratio between the two boxes can be read off stage by stage.
 */
export interface SurfaceStage {
  /** The height field's own function name: `farSandHeight`, `sandHeight`, ... */
  readonly name: string;
  readonly size: number;
  /** `sampleField`: the field itself, size squared samples of the noise. */
  readonly fieldMs: number;
  /** `glossField`: roughness per texel from the same heights. */
  readonly glossFieldMs: number;
  /** `cavityOf`: the separable box pass, then the normalisation. */
  readonly cavityMs: number;
  /** `colourTexture`: albedo plus the baked cavity, then the canvas. */
  readonly colourMs: number;
  /** `normalTexture`: wrapped gradients, the 95th percentile sort, the pixels. */
  readonly normalMs: number;
  /** `glossTexture`: the small map. */
  readonly glossMs: number;
  readonly totalMs: number;
}

export interface SurfaceStageReport {
  count: number;
  /** Summed over every surface built so far, by stage. */
  readonly totals: Record<keyof Omit<SurfaceStage, "name" | "size">, number>;
  surfaces: SurfaceStage[];
}

const surfaceStageReport: SurfaceStageReport = {
  count: 0,
  totals: { fieldMs: 0, glossFieldMs: 0, cavityMs: 0, colourMs: 0, normalMs: 0, glossMs: 0, totalMs: 0 },
  surfaces: [],
};

const round = (value: number): number => Math.round(value * 10) / 10;

/** The pixels one surface is made of, before any of them is a texture. */
export interface SurfacePixels {
  /** The height field's function name: `farSandHeight`, `sandHeight`, ... */
  readonly name: string;
  readonly size: number;
  readonly glossSize: number;
  readonly colour: Uint8ClampedArray;
  readonly normal: Uint8ClampedArray;
  readonly gloss: Uint8ClampedArray;
  readonly stage: SurfaceStage;
}

/**
 * Everything a surface is, as pixels and nothing else.
 *
 * The bake and the runtime have to produce the same bytes or the baked file
 * becomes a second source of truth, so the pixel half is one function with no
 * engine in it: the bake calls it and writes the result, the runtime calls it
 * only when there is no baked file to load. `surface()` below is the same
 * function with three `createTexture` calls on the end.
 */
export const surfacePixels = (spec: SurfaceSpec, roughness: { readonly min: number; readonly max: number }): SurfacePixels => {
  const started = performance.now();
  const heights = sampleField(spec.size, spec.height);
  const fieldMs = performance.now() - started;
  // Roughness is authored per material in the descriptor; the field only says
  // where inside that range each texel sits, so a map can never leave its budget.
  const glossStart = performance.now();
  const gloss = glossField(heights, spec.size, roughness.min, roughness.max);
  const glossFieldMs = performance.now() - glossStart;
  const cavityStart = performance.now();
  const cavity = cavityOf(heights, spec.size, Math.max(1, Math.round(spec.size / 128)));
  const cavityMs = performance.now() - cavityStart;
  const colourStart = performance.now();
  const colour = colourPixels(spec.size, heights, spec.tint, cavity, spec.cavity);
  const colourMs = performance.now() - colourStart;
  const normalStart = performance.now();
  const normal = normalPixels(spec.size, heights, spec.tiltDegrees);
  const normalMs = performance.now() - normalStart;
  const glossTextureStart = performance.now();
  const glossSize = Math.max(64, spec.size / 4);
  const glossMap = glossPixels(glossSize, gloss);
  const glossMs = performance.now() - glossTextureStart;
  const stage: SurfaceStage = {
    name: spec.height.name === "" ? "anonymous" : spec.height.name,
    size: spec.size,
    fieldMs: round(fieldMs),
    glossFieldMs: round(glossFieldMs),
    cavityMs: round(cavityMs),
    colourMs: round(colourMs),
    normalMs: round(normalMs),
    glossMs: round(glossMs),
    totalMs: round(performance.now() - started),
  };
  surfaceStageReport.surfaces.push(stage);
  surfaceStageReport.count = surfaceStageReport.surfaces.length;
  for (const key of ["fieldMs", "glossFieldMs", "cavityMs", "colourMs", "normalMs", "glossMs", "totalMs"] as const) {
    surfaceStageReport.totals[key] = round(surfaceStageReport.totals[key] + stage[key]);
  }
  (globalThis as { __ECHO_SURFACE_STAGES__?: SurfaceStageReport }).__ECHO_SURFACE_STAGES__ = surfaceStageReport;
  return { name: stage.name, size: spec.size, glossSize, colour, normal, gloss: glossMap, stage };
};

const surface = (
  app: Application,
  spec: SurfaceSpec,
  roughness: { readonly min: number; readonly max: number },
  pixels?: SurfacePixels,
  source?: SurfaceSource,
): Surface => {
  // Baked: three files and no pixel work at all. This branch is the 35.4 s of a
  // 46 s boot. The gloss size is the same expression `surfacePixels` uses, not a
  // number read back from the manifest: one rule, so a baked map cannot be a
  // different size from the one the code would have made.
  if (source !== undefined) {
    return {
      colour: createTextureFromSource(app, spec.size, source.colour),
      normal: createTextureFromSource(app, spec.size, source.normal),
      gloss: createTextureFromSource(app, Math.max(64, spec.size / 4), source.gloss),
    };
  }
  const maps = pixels ?? surfacePixels(spec, roughness);
  return {
    colour: createTexture(app, maps.size, maps.colour),
    normal: createTexture(app, maps.size, maps.normal),
    gloss: createTexture(app, maps.glossSize, maps.gloss),
  };
};

const scale = (base: Rgb, factor: number): Rgb => [base[0] * factor, base[1] * factor, base[2] * factor];

/**
 * The palette lives with the descriptors, not here: a tint that only the
 * renderer knows about is a colour no rule can check. The tuple form is what the
 * texture generator takes.
 */
const tuple = (colour: DescriptorRgb): Rgb => [colour.r, colour.g, colour.b];

const SAND: Rgb = tuple(TINTS.sand);
const SAND_DEEP: Rgb = tuple(TINTS.sandDeep);
const MUD: Rgb = tuple(TINTS.mud);
const STONE: Rgb = tuple(TINTS.stone);
const TIMBER: Rgb = tuple(TINTS.timber);
const CANVAS: Rgb = tuple(TINTS.canvas);
const TARP: Rgb = tuple(TINTS.tarp);
const STEEL: Rgb = tuple(TINTS.steel);
const ROPE: Rgb = tuple(TINTS.rope);
const ACCENT: Rgb = tuple(TINTS.accent);

/** Earth layers as they appear in a section: five beds, cut by the pick. */
const STRATA: readonly Rgb[] = STRATA_COLOURS.map((colour) => [colour[0], colour[1], colour[2]] as Rgb);

export interface MaterialLibrary {
  readonly sand: StandardMaterial;
  /** The far ground's sand: the same palette at a scale a pixel can resolve at 40 m. */
  readonly farSand: StandardMaterial;
  readonly sandBox: StandardMaterial;
  readonly sandCut: StandardMaterial;
  readonly sandCutBox: StandardMaterial;
  readonly strata: StandardMaterial;
  readonly mudbrick: StandardMaterial;
  readonly limestone: StandardMaterial;
  readonly timber: StandardMaterial;
  readonly canvas: StandardMaterial;
  /** The same cloth, for a mesh that carries per-vertex wear. */
  readonly canvasCloth: StandardMaterial;
  readonly tarp: StandardMaterial;
  readonly steel: StandardMaterial;
  readonly rope: StandardMaterial;
  readonly accent: StandardMaterial;
  readonly paper: StandardMaterial;
  readonly interior: StandardMaterial;
  /** Inside a lit tent: dim warm canvas, not the near-black of a sealed room. */
  readonly tentInterior: StandardMaterial;
  readonly lamp: StandardMaterial;
  readonly dune: StandardMaterial;
  /** The pit floor's scan, and its second pass turned ninety degrees. */
  readonly floorDirt: StandardMaterial;
  readonly floorDirtSecond: StandardMaterial;
  /** The dark a surface takes where another surface meets it. Unlit and blended. */
  readonly contactShadow: StandardMaterial;
  /** A boot print in sand: unlit, blended, shaped by the vertex alpha. */
  readonly footprint: StandardMaterial;
  /** The dust a step kicks up: unlit, blended, warm and never quite opaque. */
  readonly dust: StandardMaterial;
  /** Palm crowns and fields on the valley floor: massing, flat colour, no scan. */
  readonly palmCrown: StandardMaterial;
  readonly field: StandardMaterial;
  /** The track down the escarpment: compacted earth, flat and matte. */
  readonly track: StandardMaterial;
  dispose(): void;
}

/**
 * Which shared detail field a surface takes.
 *
 * Two fields, not one per material: grain for things made of particles (sand,
 * earth, stone, rust) and fibre for things made of strands (cloth, cord, timber).
 * A shared 256-pixel map is 256 KB; nine bespoke ones would be nine textures for
 * a difference nobody can see at a third of a metre.
 */
/**
 * A lit, flat, matte material for massing too far away to carry a scan.
 *
 * Everything else in this library is a photogrammetry set, and at four to seven
 * hundred metres a set is a blur and a licence spent on nothing. These three are
 * the colours a mass averages to, and they are the only materials here that were
 * chosen rather than measured.
 */
const flatColour = (name: string, colour: readonly [number, number, number], roughness: number): StandardMaterial => {
  const material = new StandardMaterial();
  material.name = name;
  material.diffuse = new Color(colour[0], colour[1], colour[2]);
  material.gloss = 1 - roughness;
  material.specular = new Color(0.02, 0.02, 0.02);
  material.useMetalness = false;
  timedUpdate(material);
  return material;
};

const detailFor = (surfaceName: string): Sample =>
  surfaceName === "canvas" || surfaceName === "tarp" || surfaceName === "rope" || surfaceName === "timber" ? fibreDetail : grainDetail;

/**
 * How many times the detail normal repeats per repeat of the base maps.
 *
 * 3.7, not 4, and the difference is the point. At exactly 4 the detail lands on
 * the tile's own grid every single repeat, so the pair reads as one texture at
 * one period - which is what the eye finds on the plateau, a countable repeat
 * every 1.2 m. At 3.7 the two grids coincide every tenth tile instead, so the
 * repeat a person can actually find is 12 m rather than 1.2 m.
 *
 * The size stays right: 1.2 / 3.7 is a 0.32 m detail repeat, the scale a person
 * reads standing on the ground and the scale the mesh cannot carry (the terrain's
 * finest cells are 0.15 m and nothing finer than 0.3 m survives its LODs).
 */
const DETAIL_REPEATS = 3.7;

/**
 * The engine adapter: the one place a descriptor becomes a PlayCanvas material.
 *
 * Everything the descriptor states — tiling, gloss, metalness, the albedo it
 * reads at, whether it consumes vertex colour, whether it is lit, what it emits
 * — is applied here and nowhere else, so a material cannot drift from its
 * description. Nothing in this function decides anything.
 */
export const makeMaterial = (surfaceMap: Surface | null, descriptor: MaterialDescriptor, detail: Texture | null): StandardMaterial => {
  const material = new StandardMaterial();
  material.useMetalness = true;
  material.metalness = descriptor.metalness;
  material.gloss = descriptor.gloss;
  const reference = descriptor.channels.albedo.reference;
  if (surfaceMap !== null) {
    // The map carries the colour, so the tint multiplies it at one.
    material.diffuse = new Color(1, 1, 1);
    material.diffuseMap = surfaceMap.colour;
    material.diffuseMapTiling = new Vec2(descriptor.tiling, descriptor.tiling);
    material.normalMap = surfaceMap.normal;
    material.normalMapTiling = new Vec2(descriptor.tiling, descriptor.tiling);
    // The gloss is the surface's own generated map, in its red channel. It used to
    // be the normal map's alpha, which is 255 in every texel - normalTexture writes
    // it that way - so every generated surface read gloss 1.0 and rendered at
    // roughness 0: a mirror where the descriptor says 0.85 to 0.95. The gloss
    // texture was generated for exactly this and then never read, which is a value
    // written in one place and read in another. glossField already stores
    // 1 - roughness, so the channel is the value and the scalar stays 1.
    material.glossMap = surfaceMap.gloss;
    material.glossMapChannel = "r";
    // The engine multiplies the material's gloss by the map, so the scalar has
    // to become 1 here or a map authored at 0.05-0.15 is multiplied by the
    // descriptor's 0.08 and the surface loses its sheen entirely. The
    // descriptor's range lives in the map, which is where it can vary.
    material.gloss = 1;
    material.glossMapTiling = new Vec2(descriptor.tiling, descriptor.tiling);
    if (detail !== null) {
      material.normalDetailMap = detail;
      material.normalDetailMapTiling = new Vec2(descriptor.tiling * DETAIL_REPEATS, descriptor.tiling * DETAIL_REPEATS);
      // Half strength: the detail is the grain on the surface, not the shape of
      // it. At 1 it competes with the surface's own relief and the two read as
      // noise on top of noise.
      material.normalDetailMapBumpiness = 0.5;
    }
  } else {
    // No map: the descriptor's own reference colour is the surface.
    material.diffuse = new Color(reference.r / 255, reference.g / 255, reference.b / 255);
  }
  if (descriptor.vertexColour !== null) {
    // A renderer that ignores this multiplies the mesh's tints by nothing, which
    // is what happened to every bed and joint in the Giza cut for a night.
    material.diffuseVertexColor = true;
    material.diffuseVertexColorChannel = descriptor.vertexColour;
  }
  if (descriptor.emissive !== null) {
    material.emissive = new Color(descriptor.emissive.r / 255, descriptor.emissive.g / 255, descriptor.emissive.b / 255);
    material.emissiveIntensity = descriptor.emissiveIntensity;
  }
  material.useLighting = descriptor.lit;
  if (descriptor.blended) {
    material.opacity = descriptor.opacity;
    material.depthWrite = false;
    material.blendType = 2; // BLEND_NORMAL
  }
  timedUpdate(material);
  return material;
};

/**
 * Point a ground material at a world size, consistently.
 *
 * One repeat of the colour, the normal, the gloss (which lives in the normal's
 * alpha) and the detail normal all derive from the same number, because a ground
 * whose detail normal is at a different scale from its relief reads as two
 * surfaces lying on top of each other. The builders used to set the colour and
 * normal tiling by hand and leave the rest wherever the descriptor left it.
 */
/**
 * How many tiles wide the second colour sample is.
 *
 * The sand's own tile carries grain at 3.4 mm, a 133 mm ripple and a 400 mm drift,
 * and then nothing until the far ground's 60 m macro: on a 1.2 m tile the band
 * between 0.4 m and 26 m is empty, and a player standing on the plateau at 1.7 m is
 * looking at exactly that band. The eye reads the 1.2 m boundary with nothing above
 * it to break it, which is why the plateau reads as wallpaper.
 *
 * Nine tiles is 10.8 m on the plateau, and nine is chosen for what it does not line
 * up with: the detail normal repeats 3.7 times per tile, so 9 / 3.7 is 2.43 and the
 * two grids only coincide at 108 m, while the second sample meets the base tile at
 * 10.8 m, which is above the band a person's eye is in at standing height. Eight
 * would have put a coincidence at 9.6 m and a fourth sample would only add another
 * grid to shimmer.
 */
const GROUND_BAND_RATIO = 9;

export interface SurfaceMetresOptions {
  /**
   * Whether to write the nine-tile band sample into the detail slot. False for a
   * material whose detail slot carries a second set - and the caller has to say
   * so, because a clone of a two-set material is not in the WeakSet and the
   * clipmap draws with exactly such a clone.
   */
  readonly band?: boolean;
}

export const setSurfaceMetres = (material: StandardMaterial, tileMetres: number, options: SurfaceMetresOptions = {}): void => {
  const repeats = 1 / tileMetres;
  material.diffuseMapTiling = new Vec2(repeats, repeats);
  material.normalMapTiling = new Vec2(repeats, repeats);
  material.glossMapTiling = new Vec2(repeats, repeats);
  material.diffuseMapOffset = new Vec2(0, 0);
  material.normalMapOffset = new Vec2(0, 0);
  material.normalDetailMapTiling = new Vec2(repeats * DETAIL_REPEATS, repeats * DETAIL_REPEATS);
  // A second sample of the same colour, nine tiles wide. Overlay, not multiply, so
  // it varies the colour without moving its mean: the ground family's albedo is
  // anchored to a measured scan and a multiply would have darkened every surface by
  // the average of the map. It is the same sand at a larger size, not a new surface,
  // and it costs no texture because the map is already resident.
  //
  // This is the colour half only. The one detail-normal slot is carrying the 0.324 m
  // grain, which is what a person sees under their feet, so the relief in this band
  // is unchanged by this commit and says so here rather than being quietly missing.
  //
  // Not on a two-set material: its detail slot is the second surface, bound by
  // blendGroundSets with that surface's own metres, and this function would
  // replace it with the base map. That is not a visible break - the shader still
  // runs and still mixes - it mixes the same map with itself, so the second set
  // silently stops existing and the boundary becomes a material switch. Same
  // guard the slab builder keeps for its own second sample.
  if (material.diffuseMap !== null && options.band !== false && !isTwoSetGround(material)) {
    material.diffuseDetailMap = material.diffuseMap;
    material.diffuseDetailMapTiling = new Vec2(repeats / GROUND_BAND_RATIO, repeats / GROUND_BAND_RATIO);
    material.diffuseDetailMode = "overlay";
  }
  timedUpdate(material);
};

/**
 * The albedo chunk a ground that mixes two sets of maps uses.
 *
 * It is the engine's own `diffuse` chunk with two changes, and it is a copy rather
 * than a rewrite on purpose: everything here that is not those two changes has to
 * keep doing exactly what the standard material did, or the ground loses its
 * vertex tint or its texture decode and nobody knows why.
 *
 * The changes:
 *
 * 1. The detail slot carries a second albedo set, and the mix weight is the vertex
 *    colour's alpha. A mesh whose colour attribute has three components reads 1.0
 *    in that alpha, which selects the first set, so a mesh that carries no weight
 *    renders exactly as it did before this existed. That is what makes the feature
 *    inert until something writes a weight.
 * 2. The second sample of the same tile, rotated a quarter turn and 2.7x larger,
 *    lives here instead of in the detail slot, because the detail slot is now the
 *    second set. It is what stops the tile reading as a grid, and it is fetched
 *    with a rotated and scaled uv rather than through the detail slot's own
 *    transform.
 *
 * No branches: two mixes and one overlay, all unconditional. The weight costs a
 * mix, not a divergence.
 */
const TWO_SET_GROUND_ALBEDO = `
uniform vec3 material_diffuse;
// The macro tint, and the strength that decides whether it is used at all.
//
// Both default to nothing: an unbound sampler reads black, so the multiply is
// mixed by a uniform that is 0 unless something has bound the texture and set it
// to 1. If the binding ever fails the ground renders exactly as it does without
// this chunk - flat - rather than black, which is the difference between a
// missing feature and a broken frame.
uniform sampler2D uMacroField;
uniform float uMacroStrength;
// The one fetch of the macro field, taken here because getAlbedo runs first in
// the engine's front end; the normal and gloss chunks read the sample back.
vec4 dMacroField = vec4(0.5, 0.5, 0.5, 0.5);
vec3 macroTintOffsets(vec4 field) {
    float level = field.r - 0.5;
    float warm = (field.a - 0.5) * 2.0;
    return vec3(
        level + 0.35 * warm * 0.18,
        level - 0.10 * warm * 0.18,
        level - 0.60 * warm * 0.18
    );
}
#include "detailModesPS"
void getAlbedo() {
    dAlbedo = material_diffuse.rgb;
    #ifdef STD_DIFFUSE_TEXTURE
        vec3 albedoTexture = {STD_DIFFUSE_TEXTURE_DECODE}(texture2DBias({STD_DIFFUSE_TEXTURE_NAME}, {STD_DIFFUSE_TEXTURE_UV}, {STD_TEXTURE_BIAS})).{STD_DIFFUSE_TEXTURE_CHANNEL};
        #ifdef STD_DIFFUSEDETAIL_TEXTURE
            vec3 albedoSecond = {STD_DIFFUSEDETAIL_TEXTURE_DECODE}(texture2DBias({STD_DIFFUSEDETAIL_TEXTURE_NAME}, {STD_DIFFUSEDETAIL_TEXTURE_UV}, {STD_TEXTURE_BIAS})).{STD_DIFFUSEDETAIL_TEXTURE_CHANNEL};
            #ifdef STD_AO_TEXTURE
                // NOT OCCLUSION. This material reuses the aoMap slot to carry the
                // two-set blend weight, because it is the only texture slot a
                // two-set ground has free and because the AO term is switched off
                // (aoIntensity is zero, which mixes the occlusion back to 1.0). If
                // you are looking for ambient occlusion here, there is none.
                //
                // The weight map wins when there is one. Its uv is the aoMap's,
                // and that transform is set to map world metres into the box:
                // both ground paths write UV0 as world position, so the weight is
                // sampled by where the pixel is rather than by how big the cell
                // it belongs to is. That is the whole point - the per-vertex
                // weight's fidelity ran from 0.15 m under the player to 19.2 m at
                // the horizon, and a boundary cannot be smooth when its
                // resolution is a function of distance.
                float setWeight = texture2DBias({STD_AO_TEXTURE_NAME}, {STD_AO_TEXTURE_UV}, {STD_TEXTURE_BIAS}).{STD_AO_TEXTURE_CHANNEL};
            #elif defined(STD_DIFFUSE_VERTEX)
                float setWeight = saturate(vVertexColor.a);
            #else
                float setWeight = 1.0;
            #endif
            albedoTexture = mix(albedoSecond, albedoTexture, setWeight);
        #endif
        vec2 rotatedUv = vec2(-{STD_DIFFUSE_TEXTURE_UV}.y, {STD_DIFFUSE_TEXTURE_UV}.x) * 0.37037037;
        vec3 albedoRotated = {STD_DIFFUSE_TEXTURE_DECODE}(texture2DBias({STD_DIFFUSE_TEXTURE_NAME}, rotatedUv, {STD_TEXTURE_BIAS})).{STD_DIFFUSE_TEXTURE_CHANNEL};
        albedoTexture = detailMode_overlay(albedoTexture, albedoRotated);
        dAlbedo *= albedoTexture;
    #endif
    #ifdef STD_DIFFUSE_VERTEX
        dAlbedo *= saturate(vVertexColor.{STD_DIFFUSE_VERTEX_CHANNEL});
    #endif
    // A macro tint at 3.2 m, from a texture generated in code rather than loaded,
    // sampled at world metres so it does not care how the tile is scaled. This is
    // the band the ground was missing: the scan's albedo has a 6 percent range, so
    // nothing in it varies at the scale a person reads as ground, and the tile
    // repeats every 1.2 m.
    if (uMacroStrength > 0.0) {
        vec2 macroUv = vec2(-{STD_DIFFUSE_TEXTURE_UV}.y, {STD_DIFFUSE_TEXTURE_UV}.x) * 0.375;
        dMacroField = texture2DBias(uMacroField, macroUv, 0.0);
        dAlbedo *= mix(vec3(1.0), vec3(1.0) + macroTintOffsets(dMacroField), uMacroStrength);
    }
}
`;

/**
 * The ground's macro field, generated rather than loaded.
 *
 * One texture, four channels, because everything that reads it wants the same
 * field at the same uv: the albedo tint, the gloss shift, and the normal octave.
 * It used to be two textures and three fetches, one of which read the tint twice
 * for the same value.
 *
 *   R  level  the pale/dark patch, as 0.5 + level, so it swings both ways
 *   G  nx     the field's slope, as 0.5 + 0.5 nx
 *   B  ny     the field's slope, as 0.5 + 0.5 ny
 *   A  warm   the hue swing, as 0.5 + 0.5 warm
 *
 * Level and warm are kept apart rather than baked into three colour offsets,
 * because the shader rebuilds the same three offsets from them and a per-channel
 * 8-bit encode of the result would otherwise have to be decoded back. z is rebuilt
 * from x and y in the shader, which is exact for a unit normal and costs no
 * channel. Everything is 0.5-centred: an 8-bit texture cannot hold a signed value,
 * and the tint is signed by construction.
 *
 * Deterministic from a fixed seed and the same noise family the terrain uses, so
 * the build carries no extra file and two runs produce the same ground.
 */
const macroHeight = (u: number, v: number): number => {
  const patch = fbm(u, v, 4, 3, 21.7);
  const fine = fbm(u, v, 11, 2, 57.3);
  // fbm returns a narrow band around its mean, so the tone is stretched to use
  // the whole 0-1 range before it drives anything: without the gain the field
  // varies by 4 percent and does nothing at all.
  return Math.max(0, Math.min(1, (patch * 0.72 + fine * 0.28 - 0.5) * 2.4 + 0.5));
};

export const groundMacroFieldPixel = (u: number, v: number): readonly [number, number, number, number] => {
  const tone = macroHeight(u, v);
  // Plus or minus 18 percent around 1.0, warm where the ground is bare and pale
  // where it has been swept: the same relationship the camp's trodden ground
  // already has, at the scale a person reads while walking.
  const level = (tone * 2 - 1) * 0.18;
  const warm = (tone - 0.5) * 2;
  // The field is smooth, so the slope is scaled to a gentle tilt: the octave is a
  // bend across metres, not a ripple.
  const step = 1 / 256;
  const dx = (macroHeight(u + step, v) - macroHeight(u - step, v)) / (2 * step);
  const dy = (macroHeight(u, v + step) - macroHeight(u, v - step)) / (2 * step);
  const nx = -dx * 0.02;
  const ny = -dy * 0.02;
  const length = Math.hypot(nx, ny, 1);
  const encode = (value: number): number => Math.max(0, Math.min(255, Math.round(255 * value)));
  return [
    encode(0.5 + level),
    encode(0.5 + 0.5 * (nx / length)),
    encode(0.5 + 0.5 * (ny / length)),
    encode(0.5 + 0.5 * warm),
  ];
};

/**
 * The macro tint as the three encoded channel offsets it is made of.
 *
 * The packed texture stores the level and the warm component separately and the
 * shader rebuilds these three from them; this is the same three numbers for a
 * caller that wants to ask what the tint does without a texture or a shader.
 * The test that holds the tint's shape - a signed offset around 0.5, warm where
 * the ground is bare, pale where it is swept - reads this, so the behaviour is
 * covered whether or not a device is available to build the texture.
 */
export const groundMacroPixel = (u: number, v: number): readonly [number, number, number] => {
  const tone = macroHeight(u, v);
  const level = (tone * 2 - 1) * 0.18;
  const warm = (tone - 0.5) * 2;
  const encode = (value: number): number => Math.max(0, Math.min(255, Math.round(255 * value)));
  return [
    encode(0.5 + level + 0.35 * warm * 0.18),
    encode(0.5 + level - 0.10 * warm * 0.18),
    encode(0.5 + level - 0.60 * warm * 0.18),
  ];
};

export const groundMacroTexture = (app: Application, size = 256): Texture => {
  const pixels = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const [r, g, b, a] = groundMacroFieldPixel(x / size, y / size);
      const at = (y * size + x) * 4;
      pixels[at] = r;
      pixels[at + 1] = g;
      pixels[at + 2] = b;
      pixels[at + 3] = a;
    }
  }
  return createTexture(app, size, pixels);
};

/**
 * The gloss chunk with the macro field folded in.
 *
 * A copy of the engine's own chunk rather than a rewrite: everything here that is
 * not the last block has to keep doing exactly what the standard material did, or
 * the ground loses its roughness map or its invert and nobody knows why. The added
 * block shifts glossiness by the field's level, so dry and packed patches have
 * different sheen across the same 3.2 m field - which is the other half of why the
 * ground read as one material everywhere.
 *
 * It reads the sample getAlbedo already took. The tint used to be fetched here as
 * well, which is the same texel read twice in one fragment.
 */
const MACRO_GROUND_GLOSS = `
#ifdef STD_GLOSS_CONSTANT
uniform float material_gloss;
#endif

// uMacroField, uMacroStrength and dMacroField are declared by the albedo chunk,
// which the engine's front end includes before this one. Declaring them again
// here is a duplicate declaration and a shader that does not compile.

void getGlossiness() {
    dGlossiness = 1.0;

    #ifdef STD_GLOSS_CONSTANT
    dGlossiness *= material_gloss;
    #endif

    #ifdef STD_GLOSS_TEXTURE
    dGlossiness *= texture2DBias({STD_GLOSS_TEXTURE_NAME}, {STD_GLOSS_TEXTURE_UV}, {STD_TEXTURE_BIAS}).{STD_GLOSS_TEXTURE_CHANNEL};
    #endif

    #ifdef STD_GLOSS_VERTEX
    dGlossiness *= saturate(vVertexColor.{STD_GLOSS_VERTEX_CHANNEL});
    #endif

    #ifdef STD_GLOSS_INVERT
    dGlossiness = 1.0 - dGlossiness;
    #endif

    if (uMacroStrength > 0.0) {
        float tint = dMacroField.r - 0.5;
        // Glossiness, so a positive offset is a smoother patch: about 0.12 of
        // roughness across the full range of the field.
        dGlossiness = clamp(dGlossiness + tint * 0.35, 0.05, 0.98);
    }

    dGlossiness += 0.0000001;
}
`;

/**
 * The three-set normal with the macro octave folded in.
 *
 * One chunk, because two of them could not both win. `blendGroundSets` installs
 * the apron blend and `installGroundMacro` installed the macro octave on the same
 * `normalMap` key afterwards, so the apron's normal was built, bound, warned about,
 * and then thrown away: the gravel shaded with the sand's ripple relief, which is
 * the exact failure the blend was written to prevent. A reader of either chunk saw
 * a feature the drawn material did not have.
 *
 * So this is both of them in one place: the apron's weighted whiteout, the detail
 * normal, and the macro octave. The apron's weight comes from the albedo chunk's
 * sample rather than a second read of the weight map in this function.
 */
const GROUND_NORMAL = `
#define GRAVEL_NORMAL
#ifdef STD_NORMAL_TEXTURE
	uniform float material_bumpiness;
#endif
#ifdef STD_NORMALDETAIL_TEXTURE
	uniform float material_normalDetailMapBumpiness;
#endif
// The engine's whiteout blend, outside the detail-normal guard: the macro octave
// uses it whether or not this material carries a detail normal.
vec3 blendNormals(vec3 n1, vec3 n2) {
	n1 += vec3(0, 0, 1);
	n2 *= vec3(-1, -1, 1);
	return n1 * dot(n1, n2) / n1.z - n2;
}
#ifdef GRAVEL_NORMAL
	uniform sampler2D gravelNormal;
	uniform float gravelNormalBumpiness;
#endif
void getNormal() {
#ifdef STD_NORMAL_TEXTURE
	vec3 normalMap = {STD_NORMAL_TEXTURE_DECODE}(texture2DBias({STD_NORMAL_TEXTURE_NAME}, {STD_NORMAL_TEXTURE_UV}, {STD_TEXTURE_BIAS}));
	normalMap = mix(vec3(0.0, 0.0, 1.0), normalMap, material_bumpiness);
	// The same tile again, a quarter turn and 2.7 times larger. The colour has
	// carried this sample since the band was added (see TWO_SET_GROUND_ALBEDO);
	// the relief did not, so the one grid the eye could lock was the relief's.
	// 1.2 m and 3.24 m only line up every 10.8 m, which is above the band a
	// person's eye is in at standing height.
	vec2 reliefRotatedUv = vec2(-{STD_NORMAL_TEXTURE_UV}.y, {STD_NORMAL_TEXTURE_UV}.x) * 0.37037037;
	vec3 reliefRotated = {STD_NORMAL_TEXTURE_DECODE}(texture2DBias({STD_NORMAL_TEXTURE_NAME}, reliefRotatedUv, {STD_TEXTURE_BIAS}));
	reliefRotated = mix(vec3(0.0, 0.0, 1.0), reliefRotated, material_bumpiness);
	normalMap = blendNormals(normalMap, reliefRotated);
	#ifdef STD_NORMALDETAIL_TEXTURE
		vec3 normalDetailMap = {STD_NORMALDETAIL_TEXTURE_DECODE}(texture2DBias({STD_NORMALDETAIL_TEXTURE_NAME}, {STD_NORMALDETAIL_TEXTURE_UV}, {STD_TEXTURE_BIAS}));
		normalDetailMap = mix(vec3(0.0, 0.0, 1.0), normalDetailMap, material_normalDetailMapBumpiness);
		normalMap = blendNormals(normalMap, normalDetailMap);
	#endif
	#ifdef GRAVEL_NORMAL
		// The weight the albedo chunk already read out of the weight map's green
		// channel, as gravel-ness. It is 0 on the whole plateau and 1 inside the
		// cuts, so the branch costs a compare and saves a fetch almost everywhere.
		if (dGroundGravelWeight > 0.002) {
			vec3 gravelNormalMap = {STD_NORMAL_TEXTURE_DECODE}(texture2DBias(gravelNormal, {STD_NORMAL_TEXTURE_UV}, {STD_TEXTURE_BIAS}));
			gravelNormalMap = mix(vec3(0.0, 0.0, 1.0), gravelNormalMap, gravelNormalBumpiness);
			normalMap = normalize(vec3(
				normalMap.xy + gravelNormalMap.xy * dGroundGravelWeight,
				max(normalMap.z * mix(1.0, gravelNormalMap.z, dGroundGravelWeight), 1e-3)
			));
		}
	#endif
	if (uMacroStrength > 0.0) {
		// The macro octave, out of the field the albedo already sampled. z is
		// rebuilt from x and y: the field is a unit normal in a texture, and the
		// blue channel is spent on the tint's warm component instead.
		vec3 macroNormal = vec3(dMacroField.g * 2.0 - 1.0, dMacroField.b * 2.0 - 1.0, 0.0);
		macroNormal.z = sqrt(max(1.0 - dot(macroNormal.xy, macroNormal.xy), 0.0));
		macroNormal = mix(vec3(0.0, 0.0, 1.0), macroNormal, 0.25);
		normalMap = blendNormals(normalMap, macroNormal);
	}
	dNormalW = normalize(dTBN * normalMap);
#else
	dNormalW = dVertexNormalW;
#endif
}
`;

/**
 * Give every material the scene draws a name, from the entity it is on.
 *
 * A material with no name reports as "Untitled" in the engine's stats and in
 * anything that walks the scene, which is why the texture audit had to go
 * through texture names: 142 materials, all anonymous, and no way to say which
 * one was costing what. This costs one walk of a graph that is already built,
 * and turns "Untitled" into "ground-level-3-ripples".
 *
 * A material shared by several entities keeps the name of the first one that
 * draws it: that is the entity that chose it, and a name listing five entities
 * would not be a name.
 */
export const nameUnnamedMaterials = (root: { forEach(callback: (node: GraphNode) => void): void }): number => {
  const seen = new Set<StandardMaterial>();
  let named = 0;
  root.forEach((node: GraphNode) => {
    const render = (node as GraphNode & { render?: { meshInstances?: readonly { material?: unknown }[] } }).render;
    if (render === undefined || render.meshInstances === undefined) return;
    for (const instance of render.meshInstances) {
      const material = instance.material;
      if (!(material instanceof StandardMaterial) || seen.has(material)) continue;
      seen.add(material);
      const current = material.name;
      if (current.length > 0 && current !== "Untitled") continue;
      material.name = node.name.length > 0 ? node.name : `material-${seen.size}`;
      named += 1;
    }
  });
  return named;
};

/**
 * One switch for every chunk this file overrides on the ground.
 *
 * False installs nothing: the material keeps the engine's own chunks and the
 * ground renders exactly as it did before any of this existed. A capture that
 * rejects the idea is one line to answer, not a revert.
 */
export const GROUND_MACRO_ENABLED = true;

/**
 * Bind the macro tint to a two-set ground material.
 *
 * One texture, one uniform, no extra draw and no extra sample in the common case:
 * the chunk skips the fetch entirely when the strength is zero.
 */
export const installGroundMacro = (app: Application, material: StandardMaterial): Texture | null => {
  if (!GROUND_MACRO_ENABLED) return null;
  const texture = groundMacroTexture(app);
  // 3.2 m a repeat, expressed in the same world-metre uv the tile uses: the chunk
  // multiplies the uv by 0.375, which is 1.2 / 3.2.
  //
  // One texture for the tint, the gloss shift and the normal octave, because they
  // are one field: the albedo chunk samples it once and the other two read the
  // sample. The octave's strength is inside the chunk (a quarter: the preview at
  // full amplitude read as water stains, and its job is to bend the sheen across
  // metres, not to paint relief).
  material.setParameter("uMacroField", texture);
  material.setParameter("uMacroStrength", 1);
  // The gloss and normal overrides ride the same binding and the same guard: with
  // the strength at zero their blocks are skipped and the chunks are the engine's.
  const chunks = material as unknown as { shaderChunks: { glsl: { set: (key: string, value: string) => void } } };
  chunks.shaderChunks.glsl.set("gloss", MACRO_GROUND_GLOSS);
  // The one normal chunk: the apron's blend and the macro octave together. Setting
  // a second chunk on this key is what threw the apron's normal away.
  chunks.shaderChunks.glsl.set("normalMap", GROUND_NORMAL);
  material.update();
  return texture;
};

/**
 * Let a ground material mix two sets of maps by a per-vertex weight.
 *
 * The weight is the vertex colour's alpha: 1 is this material's own set, 0 is the
 * second set, and anything between is a blend. The terrain writes it; until it
 * does, every ground mesh has three colour components, reads 1.0, and looks
 * exactly as it did. One material and one draw call, which is the whole reason it
 * is done this way instead of by swapping materials per cell: a material chosen per
 * cell can only ever produce a boundary on a cell edge, and a circle drawn on a
 * grid is a circle drawn in steps.
 */
/** The box a ground weight map covers, in metres, centred on the camp. */
export const GROUND_WEIGHT_BOX_METRES = 64;

/**
 * Where a world position lands in the weight map, as the aoMap transform that the
 * shader applies to UV0.
 *
 * The ground's UV0 is world position in metres on both paths, so the transform is
 * the whole mapping: `uv = world * (1 / box) + (0.5 - centre / box)`. At the centre
 * that gives 0.5, and at the edge of the box it gives 1.0, which is why the map is
 * sampled with clamp-to-edge and why its border has to hold the value the ground
 * has outside the box.
 */
export const groundWeightTiling = (boxMetres: number = GROUND_WEIGHT_BOX_METRES): number => 1 / boxMetres;

export const groundWeightOffset = (
  centre: readonly [number, number],
  boxMetres: number = GROUND_WEIGHT_BOX_METRES,
): readonly [number, number] => [0.5 - centre[0] / boxMetres, 0.5 - centre[1] / boxMetres];

/**
 * Install a baked weight map on a two-set ground material.
 *
 * The bake belongs to whoever owns the field; this owns the sampling. It goes in
 * the aoMap slot because that is the only texture slot a two-set ground has free,
 * and because the AO term is switched off here: with `aoIntensity` at zero the
 * engine mixes the occlusion back to 1.0, so the slot costs the lighting nothing
 * and the chunk reads it as the weight instead.
 */
/**
 * The engine's `ao` chunk with its fetch taken out.
 *
 * This material carries the ground's blend weights in the aoMap slot with
 * `aoIntensity` at zero, so the engine's own chunk reads that texture and then
 * multiplies the result by zero: `dAo = mix(1.0, dAo, 0.0)`. That fetch is the
 * second read of the same texture in one fragment - getAlbedo has already read it
 * for the weights - and it is the one sample in the ground's shader that produces
 * nothing at all.
 *
 * The chunk is the engine's own with the texture block deleted and the vertex path
 * kept, which is exactly what `aoIntensity: 0` was already computing. Nothing about
 * the frame changes; one fetch per ground fragment goes away.
 */
const GROUND_AO_NO_FETCH = `
#if defined(STD_AO_TEXTURE) || defined(STD_AO_VERTEX)
    uniform float material_aoIntensity;
#endif

void getAO() {
    dAo = 1.0;

    #ifdef STD_AO_VERTEX
        dAo *= saturate(vVertexColor.{STD_AO_VERTEX_CHANNEL});
    #endif

    #if defined(STD_AO_TEXTURE) || defined(STD_AO_VERTEX)
        dAo = mix(1.0, dAo, material_aoIntensity);
    #endif
}
`;

export const setGroundWeightMap = (
  material: StandardMaterial,
  texture: Texture,
  centre: readonly [number, number],
  boxMetres: number = GROUND_WEIGHT_BOX_METRES,
): void => {
  material.aoMap = texture;
  material.aoIntensity = 0;
  material.aoMapChannel = "r";
  const tiling = groundWeightTiling(boxMetres);
  material.aoMapTiling = new Vec2(tiling, tiling);
  const offset = groundWeightOffset(centre, boxMetres);
  material.aoMapOffset = new Vec2(offset[0], offset[1]);
  // The slot is a carrier, not an occlusion map: see GROUND_AO_NO_FETCH.
  (material as unknown as { shaderChunks: { glsl: { set: (key: string, value: string) => void } } })
    .shaderChunks.glsl.set("ao", GROUND_AO_NO_FETCH);
  // Both, not either: the chunk above is the semantic change that made this slot
  // a carrier instead of a fetch, and `timedUpdate` is the same `material.update()`
  // with the cost recorded. Taking one side would have dropped a rendering fix or
  // the only measurement of what the update costs.
  timedUpdate(material);
};

/**
 * Check a baked weight map's border before it is installed.
 *
 * Outside the box the ground is open sand, so the weight there is 1, and the map is
 * sampled clamp-to-edge: whatever the border holds is what the ground shows from the
 * edge of the box to the horizon. A bake that leaves its border dark therefore draws
 * a ring around the camp that looks exactly like a lighting bug, and it is invisible
 * in any frame taken inside the box. So the border is checked rather than assumed,
 * and the bake is refused rather than installed.
 */
export const groundWeightBorder = (value: (u: number, v: number) => number, samples = 64): { min: number; max: number } => {
  let low = Infinity;
  let high = -Infinity;
  const visit = (u: number, v: number): void => {
    const weight = value(u, v);
    if (weight < low) low = weight;
    if (weight > high) high = weight;
  };
  for (let i = 0; i < samples; i += 1) {
    const t = i / (samples - 1);
    visit(t, 0);
    visit(t, 1);
    visit(0, t);
    visit(1, t);
  }
  return { min: low, max: high };
};

/** Whether a baked field is safe to install: its border must be sand, within 1%. */
export const groundWeightBorderIsSand = (value: (u: number, v: number) => number): boolean => {
  const border = groundWeightBorder(value);
  return border.min >= 0.99 && border.max <= 1.01;
};

export type GroundWeightVerdict = "ok" | "inverted" | "border-not-sand";

/**
 * What is wrong with a baked field, named rather than merely failed.
 *
 * The field this is baked from returns 1 at the camp centre and 0 outside, and the
 * shader's weight is the other way round: 1 selects the material's own map, which is
 * sand. So the commonest mistake is not a bad bake but a bake of the field in the
 * wrong direction, and it looks identical to a broken bake if all you are told is
 * that the border failed. Saying "inverted" turns an hour of debugging the bake into
 * one minus sign at the call site.
 */
export const groundWeightVerdict = (value: (u: number, v: number) => number): GroundWeightVerdict => {
  const border = groundWeightBorder(value);
  if (border.min >= 0.99 && border.max <= 1.01) return "ok";
  if (border.max <= 0.01 && value(0.5, 0.5) > 0.5) return "inverted";
  return "border-not-sand";
};


/**
 * The albedo chunk for a ground that mixes THREE sets: the plateau's ripples,
 * the camp's dust, and the apron's gravel.
 *
 * Two changes on top of the engine's own `diffuse` chunk, and it is a copy for
 * the same reason the two-set one is: everything not listed here has to keep
 * doing exactly what the standard material did.
 *
 * There was a third: the base map fetched again nine tiles wide and blended in
 * with `detailMode_overlay`, meant to fill the mid-scale band the plateau is
 * empty in. It is gone, because that function is not a brightener. Below 0.5 it
 * returns `2*c1*c2`, and on this surface c1 is the sand map's own linear value
 * (0.2 to 0.35) and c2 is the same map at another texel, so the plateau was
 * being multiplied by about 0.6 - and by 0.61 in red against 0.68 in blue, so
 * it cooled as well as darkened. It bought two percent of high-pass RMS in the
 * 3-10 m band and lost a third of the albedo, which is the wrong trade. The
 * rotated 1/2.7 sample below carries the large-scale break-up the band was for.
 *
 * 1. The dust mix, unchanged: the detail slot is the second set and its weight is
 *    the weight texture's alpha.
 * 2. The gravel mix: a named sampler, `gravelAlbedo`, and the weight texture's
 *    green channel, which is stored as SAND-ness so 1 keeps the ripples. It is a
 *    named sampler because there is no free slot left - the emissive and lightmap
 *    slots would each have to be neutralised with a define, and two carriers are
 *    not enough for an albedo and a normal. This is the first use of a texture
 *    bound by `setParameter` in this codebase, so `blendGroundSets` reads the
 *    parameter back and warns if it did not take: a silent no-op here would look
 *    exactly like a blend that is simply not wanted.
 */
/**
 * The normal chunk for the same three-set material.
 *
 * The engine's own chunk with one addition: the apron's normal, blended by the
 * same weight the albedo uses. Gravel shaded with the plateau's ripple normal is
 * gravel with sand ripples in its relief, which is worse than no blend at all.
 *
 * The blend is a weighted whiteout, not a lerp. Two unit vectors averaged are
 * shorter than either, so a 50/50 lerp flattens the surface exactly where the two
 * materials meet and the seam reads as a worn path - the classic tell of a blended
 * terrain shader. The whiteout keeps the combined tilt instead:
 *
 *   n = normalize(vec3(n1.xy + n2.xy * w, n1.z * mix(1.0, n2.z, w)))
 *
 * At w = 0 it is exactly n1, at w = 1 it is the standard whiteout, and in between
 * it walks from one surface's relief to the other's without collapsing either.
 */
const THREE_SET_GROUND_NORMAL = `
#define GRAVEL_NORMAL
#ifdef STD_NORMAL_TEXTURE
	uniform float material_bumpiness;
#endif
#ifdef STD_NORMALDETAIL_TEXTURE
	uniform float material_normalDetailMapBumpiness;
#endif
// The engine's whiteout blend, outside the detail-normal guard: the macro octave
// uses it whether or not this material carries a detail normal.
vec3 blendNormals(vec3 n1, vec3 n2) {
	n1 += vec3(0, 0, 1);
	n2 *= vec3(-1, -1, 1);
	return n1 * dot(n1, n2) / n1.z - n2;
}
#ifdef GRAVEL_NORMAL
	uniform sampler2D gravelNormal;
	uniform float gravelNormalBumpiness;
#endif
void getNormal() {
#ifdef STD_NORMAL_TEXTURE
	vec3 normalMap = {STD_NORMAL_TEXTURE_DECODE}(texture2DBias({STD_NORMAL_TEXTURE_NAME}, {STD_NORMAL_TEXTURE_UV}, {STD_TEXTURE_BIAS}));
	normalMap = mix(vec3(0.0, 0.0, 1.0), normalMap, material_bumpiness);
	// The same tile again, a quarter turn and 2.7 times larger. The colour has
	// carried this sample since the band was added (see TWO_SET_GROUND_ALBEDO);
	// the relief did not, so the one grid the eye could lock was the relief's.
	// 1.2 m and 3.24 m only line up every 10.8 m, which is above the band a
	// person's eye is in at standing height.
	vec2 reliefRotatedUv = vec2(-{STD_NORMAL_TEXTURE_UV}.y, {STD_NORMAL_TEXTURE_UV}.x) * 0.37037037;
	vec3 reliefRotated = {STD_NORMAL_TEXTURE_DECODE}(texture2DBias({STD_NORMAL_TEXTURE_NAME}, reliefRotatedUv, {STD_TEXTURE_BIAS}));
	reliefRotated = mix(vec3(0.0, 0.0, 1.0), reliefRotated, material_bumpiness);
	normalMap = blendNormals(normalMap, reliefRotated);
	#ifdef STD_NORMALDETAIL_TEXTURE
		vec3 normalDetailMap = {STD_NORMALDETAIL_TEXTURE_DECODE}(texture2DBias({STD_NORMALDETAIL_TEXTURE_NAME}, {STD_NORMALDETAIL_TEXTURE_UV}, {STD_TEXTURE_BIAS}));
		normalDetailMap = mix(vec3(0.0, 0.0, 1.0), normalDetailMap, material_normalDetailMapBumpiness);
		normalMap = blendNormals(normalMap, normalDetailMap);
	#endif
	#ifdef GRAVEL_NORMAL
		// The gravel-ness the albedo chunk already read out of the weight map's
		// green channel: reading the same texture again here was a second fetch of
		// one texel per fragment.
		float gravelWeight = dGroundGravelWeight;
		vec3 gravelNormalMap = {STD_NORMAL_TEXTURE_DECODE}(texture2DBias(gravelNormal, {STD_NORMAL_TEXTURE_UV}, {STD_TEXTURE_BIAS}));
		gravelNormalMap = mix(vec3(0.0, 0.0, 1.0), gravelNormalMap, gravelNormalBumpiness);
		normalMap = normalize(vec3(
			normalMap.xy + gravelNormalMap.xy * gravelWeight,
			max(normalMap.z * mix(1.0, gravelNormalMap.z, gravelWeight), 1e-3)
		));
	#endif
	// The relief's macro octave, which this chunk did not have. The tile's own
	// content stops at 0.4 m and the detail normal sits at 0.324 m, so on the
	// plateau there was nothing in relief between 0.4 m and the far ground: the
	// 1.2 m tile was the only grid, and a single clean grid is the pattern the eye
	// locks first. Ten point eight metres, nine tiles, and turned 25 degrees off
	// the tile's own ripple axis: a macro octave parallel to the ripples only
	// re-states them nine times larger and the pair reads as one lattice.
	if (uMacroStrength > 0.0) {
		vec2 reliefMacroUv = vec2(
			0.9063078 * {STD_NORMAL_TEXTURE_UV}.x - 0.4226183 * {STD_NORMAL_TEXTURE_UV}.y,
			0.4226183 * {STD_NORMAL_TEXTURE_UV}.x + 0.9063078 * {STD_NORMAL_TEXTURE_UV}.y
		) * 0.11111111;
		vec4 macroRelief = texture2DBias(uMacroField, reliefMacroUv, 0.0);
		vec3 macroNormal = vec3(macroRelief.g * 2.0 - 1.0, macroRelief.b * 2.0 - 1.0, 0.0);
		macroNormal.z = sqrt(max(1.0 - dot(macroNormal.xy, macroNormal.xy), 0.0));
		macroNormal = mix(vec3(0.0, 0.0, 1.0), macroNormal, 0.30);
		normalMap = blendNormals(normalMap, macroNormal);
	}
	dNormalW = normalize(dTBN * normalMap);
#else
	dNormalW = dVertexNormalW;
#endif
}
`;

const THREE_SET_GROUND_ALBEDO = `
uniform vec3 material_diffuse;
uniform sampler2D gravelAlbedo;
uniform sampler2D uMacroField;
uniform float uMacroStrength;
// The one fetch of the macro field, taken here because getAlbedo runs first in
// the engine's front end; the normal and gloss chunks read the sample back.
vec4 dMacroField = vec4(0.5, 0.5, 0.5, 0.5);
// How much of the apron's gravel covers this fragment, read out of the weight map
// here so the normal chunk does not have to read the same texture again.
float dGroundGravelWeight = 0.0;
vec3 macroTintOffsets(vec4 field) {
    float level = field.r - 0.5;
    float warm = (field.a - 0.5) * 2.0;
    return vec3(
        level + 0.35 * warm * 0.18,
        level - 0.10 * warm * 0.18,
        level - 0.60 * warm * 0.18
    );
}
#include "detailModesPS"
void getAlbedo() {
    dAlbedo = material_diffuse.rgb;
    #ifdef STD_DIFFUSE_TEXTURE
        vec3 albedoTexture = {STD_DIFFUSE_TEXTURE_DECODE}(texture2DBias({STD_DIFFUSE_TEXTURE_NAME}, {STD_DIFFUSE_TEXTURE_UV}, {STD_TEXTURE_BIAS})).{STD_DIFFUSE_TEXTURE_CHANNEL};
        #ifdef STD_DIFFUSEDETAIL_TEXTURE
            #ifdef STD_AO_TEXTURE
                // NOT OCCLUSION. The aoMap slot carries the blend weights: alpha
                // is the clearing's dust, green is the apron's gravel stored as
                // SAND-ness, red is a copy of alpha for inspection. See
                // ground-weight.ts. The AO term itself is switched off.
                vec4 weights = texture2DBias({STD_AO_TEXTURE_NAME}, {STD_AO_TEXTURE_UV}, {STD_TEXTURE_BIAS});
                float setWeight = weights.{STD_AO_TEXTURE_CHANNEL};
                float gravelWeight = 1.0 - weights.g;
            #elif defined(STD_DIFFUSE_VERTEX)
                float setWeight = saturate(vVertexColor.a);
                float gravelWeight = 0.0;
            #else
                float setWeight = 1.0;
                float gravelWeight = 0.0;
            #endif
            // The dust is the camp's clearing: outside it the weight is 1 and
            // mix(second, base, 1) is the base, so the fetch was reading a texel
            // the mix then discarded. The weight has to be read before the sample
            // now, which is why the two are in this order.
            if (setWeight < 0.998) {
                vec3 albedoSecond = {STD_DIFFUSEDETAIL_TEXTURE_DECODE}(texture2DBias({STD_DIFFUSEDETAIL_TEXTURE_NAME}, {STD_DIFFUSEDETAIL_TEXTURE_UV}, {STD_TEXTURE_BIAS})).{STD_DIFFUSEDETAIL_TEXTURE_CHANNEL};
                albedoTexture = mix(albedoSecond, albedoTexture, setWeight);
            }
            // The apron covers the ground inside the cuts and a few metres round
            // them; on the rest of the plateau its weight is zero and the fetch is
            // a texel nobody looks at. The branch is uniform across almost every
            // quad, which is the case a GPU skips.
            dGroundGravelWeight = gravelWeight;
            if (gravelWeight > 0.002) {
                vec3 albedoGravel = texture2DBias(gravelAlbedo, {STD_DIFFUSE_TEXTURE_UV}, {STD_TEXTURE_BIAS}).rgb;
                albedoTexture = mix(albedoTexture, albedoGravel, gravelWeight);
            }
        #endif
        vec2 rotatedUv = vec2(-{STD_DIFFUSE_TEXTURE_UV}.y, {STD_DIFFUSE_TEXTURE_UV}.x) * 0.37037037;
        vec3 albedoRotated = {STD_DIFFUSE_TEXTURE_DECODE}(texture2DBias({STD_DIFFUSE_TEXTURE_NAME}, rotatedUv, {STD_TEXTURE_BIAS})).{STD_DIFFUSE_TEXTURE_CHANNEL};
        albedoTexture = detailMode_overlay(albedoTexture, albedoRotated);
        dAlbedo *= albedoTexture;
    #endif
    #ifdef STD_DIFFUSE_VERTEX
        dAlbedo *= saturate(vVertexColor.{STD_DIFFUSE_VERTEX_CHANNEL});
    #endif
    // The macro tint, at 3.2 m, from the field the normal and the gloss also read.
    // It was missing here: the two-set chunk carried it and this one did not, so
    // the commit that added the macro band to the ground added it to a material the
    // plateau does not use, and the drawn ground got the sheen and the normal
    // without the colour that was supposed to vary with them.
    if (uMacroStrength > 0.0) {
        vec2 macroUv = vec2(-{STD_DIFFUSE_TEXTURE_UV}.y, {STD_DIFFUSE_TEXTURE_UV}.x) * 0.375;
        dMacroField = texture2DBias(uMacroField, macroUv, 0.0);
        dAlbedo *= mix(vec3(1.0), vec3(1.0) + macroTintOffsets(dMacroField), uMacroStrength);
    }
}
`;

/**
 * Whether this material mixes two sets, so a builder knows not to take its detail
 * slot.
 *
 * Read from a parameter rather than a WeakSet of material objects. The clipmap
 * draws with a CLONE of the plateau material - `materialFor` clones per surface
 * kind - and a WeakSet keyed on the object cannot see a clone, so the guard never
 * fired on the material that actually draws the plateau. `setSurfaceMetres` then
 * wrote the nine-tile band sample into the detail slot, evicting the dust, and
 * the two-set chunk mixed the sand with itself. Parameters survive `clone()`;
 * a WeakSet cannot. That is the whole bug in one sentence.
 */
const TWO_SET_PARAMETER = "twoSetGround";
const twoSetMaterials = new WeakSet<StandardMaterial>();

export const isTwoSetGround = (material: StandardMaterial): boolean =>
  twoSetMaterials.has(material) || material.getParameter(TWO_SET_PARAMETER) !== undefined;

export const blendGroundSets = (material: StandardMaterial, second: StandardMaterial, apron?: StandardMaterial): void => {
  const detail = second.diffuseMap;
  if (detail === null || material.diffuseMap === null) return;
  material.diffuseDetailMap = detail;
  material.diffuseDetailMapTiling = new Vec2(second.diffuseMapTiling.x, second.diffuseMapTiling.y);
  material.diffuseDetailMapOffset = new Vec2(second.diffuseMapOffset.x, second.diffuseMapOffset.y);
  const chunks = material as unknown as { shaderChunks: { glsl: { set: (key: string, value: string) => void } } };
  if (apron === undefined || apron.diffuseMap === null) {
    // `shaderChunks` is on the material rather than the app, so the override is
    // this material's alone and every other ground set keeps the stock chunk.
    chunks.shaderChunks.glsl.set("diffuse", TWO_SET_GROUND_ALBEDO);
  } else {
    chunks.shaderChunks.glsl.set("diffuse", THREE_SET_GROUND_ALBEDO);
    chunks.shaderChunks.glsl.set("normalMap", THREE_SET_GROUND_NORMAL);
    material.setParameter("gravelAlbedo", apron.diffuseMap);
    if (apron.normalMap !== null) {
      material.setParameter("gravelNormal", apron.normalMap);
      // The apron's own tilt, at the strength its scan carries. Named so it can be
      // tuned from a frame rather than rebuilt.
      material.setParameter("gravelNormalBumpiness", 1);
      if (material.getParameter("gravelNormal") === undefined || material.getParameter("gravelNormal") === null) {
        console.warn("ground: gravelNormal did not bind as a named sampler; the apron will shade with the ripple normal");
      }
    }
    // The first texture in this codebase bound by name rather than by a slot. A
    // bind that silently does not take is exactly how the castShadow line hid for
    // weeks, so it is read back and shouted about rather than discovered later as
    // a blend that never happened.
    const readBack = material.getParameter("gravelAlbedo");
    if (readBack === undefined || readBack === null) {
      console.warn("ground: gravelAlbedo did not bind as a named sampler; the apron will not blend");
    }
  }
  twoSetMaterials.add(material);
  material.setParameter(TWO_SET_PARAMETER, 1);
  timedUpdate(material);
};

/**
 * Tint an adopted scan to the palette it has to live in.
 *
 * A scan carries its own colour, and `adoptMaps` can only scale it: `trim` is one
 * number, so it moves a scan up and down the brightness axis and cannot change its
 * chroma or its hue at all. That is why a gravel scan measured at a saturation of
 * 0.07 next to sand at 0.16 stayed grey through every trim it was given - a
 * brightness fix cannot reach a chroma problem, and darkening it or lifting it only
 * made the same grey brighter or darker.
 *
 * So the tint is a per-channel multiplier in linear light, derived from the ratio
 * between the scan's mean channel values and the sand's. It is a measurement, not a
 * preference: each entry names the two readings it came from.
 */
export const tintAdopted = (material: StandardMaterial, tint: Rgb): void => {
  material.diffuse = new Color(tint[0], tint[1], tint[2]);
  timedUpdate(material);
};

export const adoptMaps = (target: StandardMaterial, source: StandardMaterial | undefined, trim = 0.58): void => {
  if (source === undefined) return;
  if (source.diffuseMap !== null) {
    target.diffuseMap = source.diffuseMap;
    // The scan brings its own tiling: it was authored against the UVs it ships
    // with, and those are the UVs of the thing it was scanned from. Copying the
    // procedural descriptor's tiling instead stretched the grain of every
    // adopted set — the ground builders overwrite this afterwards, so it was the
    // props, which keep it, that carried the error.
    target.diffuseMapTiling = new Vec2(source.diffuseMapTiling.x, source.diffuseMapTiling.y);
  }
  if (source.normalMap !== null) {
    target.normalMap = source.normalMap;
    target.normalMapTiling = new Vec2(source.normalMapTiling.x, source.normalMapTiling.y);
  }
  if (source.glossMap !== null) {
    target.glossMap = source.glossMap;
    target.glossMapChannel = source.glossMapChannel;
    // A glTF metallic-roughness texture stores roughness in green, and the
    // engine's loader flips it with `glossInvert` on the material it builds.
    // Copying the map without the flag reads a rough surface as a polished one:
    // every prop scan in the library had its roughness map inverted, so the
    // grain went glossy and the polish went matte. It is one boolean, and it is
    // the difference between a scanned crate and a plastic one.
    target.glossInvert = source.glossInvert;
    target.glossMapTiling = new Vec2(source.glossMapTiling.x, source.glossMapTiling.y);
    // The map carries the value from here. The descriptor's scalar still
    // multiplies it, so leaving it at 0.08 would crush a 0.4-0.9 roughness scan
    // into a flat matte and throw away the map that was just adopted.
    target.gloss = 1;
  }
  if (source.metalnessMap !== null) {
    target.metalnessMap = source.metalnessMap;
    target.metalnessMapChannel = source.metalnessMapChannel;
    target.metalnessMapTiling = new Vec2(source.metalnessMapTiling.x, source.metalnessMapTiling.y);
  }
  if (source.aoMap !== null) {
    target.aoMap = source.aoMap;
    target.aoMapChannel = source.aoMapChannel;
    target.aoMapUv = source.aoMapUv;
    target.aoMapTiling = new Vec2(source.aoMapTiling.x, source.aoMapTiling.y);
  }
  // An environment atlas lights these surfaces on top of the sun, so the
  // albedo comes down to keep the grain readable in the middle distance
  // instead of blowing out to white.
  // The albedo arrives already graded: the runtime leaves the hue alone and
  // lets the light put the warmth in. Tinting the hue here would fight the
  // asset. This is an exposure trim, not a colour: with the maps passed
  // through untouched the sand renders at a median luminance of 173 out of
  // 255 and the grain flattens, so the albedo comes down evenly instead.
  target.diffuse = new Color(trim, trim, trim * 0.97);
  // Metalness follows the map, not the code path. `useMetalness` switches the
  // shader to the metallic workflow, and with no metalness map the scalar it
  // uses is `metalness`, whose default is 1: the diffuse term is dropped and
  // the surface reflects the environment atlas instead of showing its albedo.
  // Setting it unconditionally made every adopted material metal, and the
  // structures built straight from the library - the pit cap, the skirt, the
  // floor plates, the floor box, the trodden patches - inherited it, which is
  // why a dug floor in shade read as pale grey rather than as sand. Sand and
  // stone are dielectrics; only a scan that ships a metalness map is metal.
  target.useMetalness = source.metalnessMap !== null;
  if (source.metalnessMap !== null) target.metalness = 1;
  // Ground maps tile at 1 to 2 m and the plateau is seen at a grazing angle for
  // hundreds of metres: without anisotropy the normal map aliases into a field
  // of dark tufts that reads as scrub. Anisotropy is the fix, not a coarser
  // normal map, because the grain has to survive at 2 m as well.
  for (const map of [target.diffuseMap, target.normalMap, target.glossMap]) {
    if (map !== null && map !== undefined) map.anisotropy = 8;
  }
  timedUpdate(target);
};

/**
 * What `material.update()` costs, counted.
 *
 * Updating a material is where the engine decides a shader variant, and on a
 * device that is the one part of the library build that is neither pixel work
 * nor an upload. Counted here so a frame can say which of the three it was.
 */
const updateStats = { calls: 0, ms: 0 };
const timedUpdate = (material: StandardMaterial): void => {
  const started = performance.now();
  material.update();
  updateStats.calls += 1;
  updateStats.ms += performance.now() - started;
  (globalThis as { __ECHO_MATERIAL_UPDATE__?: typeof updateStats }).__ECHO_MATERIAL_UPDATE__ = updateStats;
};

/**
 * Every generated surface the library owns, as data.
 *
 * The bake writes one file per map from exactly this list, and the runtime
 * builds the same list when there is no baked file to load. It is exported so
 * the two paths cannot drift: a surface added here is a surface the bake is
 * missing until it runs, and the build check says so.
 */
export interface SurfaceRequest {
  readonly spec: SurfaceSpec;
  readonly roughness: { readonly min: number; readonly max: number };
}

export const SURFACE_SPECS = {
  farSand: {
    spec: {
      // 256 over a 12 m tile is 47 mm a texel, and this layer is only ever seen
      // from 40 m outward, where one pixel covers 1.2 m of ground: a finer map
      // would be minified to its mean before it reached the screen.
      size: 256,
      height: farSandHeight,
      // 12 degrees. The near sand's 26 is the steep face of a wind ripple; at
      // this scale the relief is a dune face, and a ripple's angle on a 6 m
      // swell would read as noise rather than as ground.
      tiltDegrees: 12,
      cavity: 0.18,
      tint: (height, u, v) => {
        const drift = fbm(u, v, 2, 2, 88.1) * 0.12 + 0.94;
        // Iron-stained ground goes red in the hollows and pale on the crests,
        // which is the hue shift the near ground carries at 40 m.
        const warm = 0.97 + (1 - height) * 0.09;
        return scale([SAND[0] * warm, SAND[1], SAND[2] * (2 - warm)] as Rgb, drift * (0.9 + height * 0.16));
      },
    },
    roughness: materialById("sand").channels.roughness,
  },
  sand: {
    spec: {
      size: 512,
      height: sandHeight,
      // 26 degrees: the steep face of wind-blown sand. Below about 12 the map
      // catches no light at all and the ground reads as a printed colour.
      tiltDegrees: 26,
      cavity: 0.32,
      tint: (height, u, v) => {
        const drift = fbm(u, v, 3, 2, 88.1) * 0.16 + 0.94;
        return scale(SAND, drift * (0.88 + height * 0.24));
      },
    },
    roughness: materialById("sand").channels.roughness,
  },
  strata: {
    spec: {
      size: 512,
      height: strataHeight,
      tiltDegrees: 48,
      cavity: 0.45,
      tint: (height, _u, v) => {
        const index = Math.min(STRATA.length - 1, Math.floor(v * STRATA.length));
        return scale(STRATA[index] as Rgb, 0.9 + height * 0.2);
      },
    },
    roughness: materialById("strata").channels.roughness,
  },
  sandCut: {
    spec: {
      size: 256,
      height: sandCutHeight,
      tiltDegrees: 34,
      cavity: 0.4,
      tint: (height, u, v) => {
        const damp = fbm(u, v, 4, 2, 44.9) * 0.2 + 0.9;
        return scale(SAND_DEEP, damp * (0.84 + height * 0.26));
      },
    },
    roughness: materialById("sandCut").channels.roughness,
  },
  mudbrick: {
    spec: {
      size: 256,
      height: mudbrickHeight,
      tiltDegrees: 52,
      cavity: 0.42,
      tint: (height) => scale(MUD, 0.78 + height * 0.4),
    },
    roughness: materialById("mudbrick").channels.roughness,
  },
  limestone: {
    spec: {
      size: 256,
      height: limestoneHeight,
      tiltDegrees: 46,
      cavity: 0.38,
      tint: (height) => scale(STONE, 0.8 + height * 0.34),
    },
    roughness: materialById("limestone").channels.roughness,
  },
  timber: {
    spec: {
      size: 256,
      height: timberHeight,
      tiltDegrees: 30,
      cavity: 0.34,
      tint: (height) => scale(TIMBER, 0.82 + height * 0.34),
    },
    roughness: materialById("timber").channels.roughness,
  },
  canvas: {
    spec: {
      // 512, not 256. The canvas descriptor tiles at 2 repeats a metre, so a
      // repeat is 0.5 m and 96 threads is a 5.2 mm yarn: 5.3 texels per yarn
      // here, 2.7 at 256. The yarn is 2 px on screen at 1.7 m and 1.2 px at
      // 3 m, so no map resolution fixes the far case - the mip chain averages
      // it to a cloth tone, which is correct. What 512 fixes is the near case:
      // at 1.7 m the yarn covers two screen pixels, and 2.7 texels of a 256 map
      // is not enough to give those two pixels a shape.
      size: 512,
      height: canvasHeight,
      tiltDegrees: 22,
      cavity: 0.28,
      tint: (height) => scale(CANVAS, 0.86 + height * 0.2),
    },
    roughness: materialById("canvas").channels.roughness,
  },
  tarp: {
    spec: {
      size: 128,
      height: canvasHeight,
      tiltDegrees: 26,
      cavity: 0.3,
      tint: (height) => scale(TARP, 0.84 + height * 0.26),
    },
    roughness: materialById("tarp").channels.roughness,
  },
  steel: {
    spec: {
      size: 128,
      height: steelHeight,
      tiltDegrees: 20,
      cavity: 0.26,
      tint: (height, u, v) => {
        const worn = 0.82 + height * 0.3;
        const base = scale(STEEL, worn);
        // Rust is darker and warmer than the steel it sits on. The old tint
        // brightened it, which only looked right while the steel itself was
        // nearly black: on a real steel reflectance a bright patch reads as
        // polish, not as corrosion.
        if (fbm(u, v, 7, 2, 91.3) <= 0.62) return base;
        return [base[0] * 0.86, base[1] * 0.58, base[2] * 0.44];
      },
    },
    roughness: materialById("steel").channels.roughness,
  },
  rope: {
    spec: {
      size: 128,
      height: ropeHeight,
      tiltDegrees: 40,
      cavity: 0.42,
      tint: (height) => scale(ROPE, 0.78 + height * 0.36),
    },
    roughness: materialById("rope").channels.roughness,
  },
  accent: {
    spec: {
      size: 128,
      height: steelHeight,
      tiltDegrees: 16,
      cavity: 0.22,
      tint: (height) => scale(ACCENT, 0.8 + height * 0.3),
    },
    roughness: materialById("accent").channels.roughness,
  },
} satisfies Record<string, SurfaceRequest>;

export type SurfaceKey = keyof typeof SURFACE_SPECS;

export const createMaterialLibrary = (app: Application, sources?: SurfaceSources): MaterialLibrary => {
  // Per library, not cumulative: the report is read by a frame that boots once,
  // but a test or a bench calls this more than once and a running total would
  // read as a library that got slower every call.
  surfaceStageReport.count = 0;
  surfaceStageReport.surfaces.length = 0;
  for (const key of ["fieldMs", "glossFieldMs", "cavityMs", "colourMs", "normalMs", "glossMs", "totalMs"] as const) {
    surfaceStageReport.totals[key] = 0;
  }
  // Where the library's time goes, published as each part finishes. The boot's
  // own mark says this call costs tens of seconds on a real frame; this says
  // whether that is the pixel work, the texture objects, or the materials.
  const started = performance.now();
  const marks: Record<string, number> = {};
  const mark = (name: string): void => {
    marks[name] = Math.round(performance.now() - started);
    (globalThis as { __ECHO_MATERIAL_MARKS__?: Record<string, number> }).__ECHO_MATERIAL_MARKS__ = marks;
  };
  const surfaces = Object.fromEntries(
    Object.entries(SURFACE_SPECS).map(([key, entry]) => [
      key,
      surface(app, entry.spec, entry.roughness, undefined, sources?.[key as SurfaceKey]),
    ]),
  ) as Record<SurfaceKey, Surface>;
  mark("surfaces");
  const surfaceCount = Object.keys(surfaces).length;
  let textureCount = 0;
  let texturePixels = 0;
  for (const entry of Object.values(surfaces)) {
    textureCount += 3;
    texturePixels += entry.colour.width * entry.colour.height + entry.normal.width * entry.normal.height + entry.gloss.width * entry.gloss.height;
  }
  (globalThis as { __ECHO_MATERIAL_COUNTS__?: unknown }).__ECHO_MATERIAL_COUNTS__ = { surfaceCount, textureCount, texturePixels };

  // Two detail normals for the whole library, at 256 pixels: grain for particles,
  // fibre for strands. The sand's grain is the one that has to read at 1.7 m.
  const detail = {
    grain: detailNormalTexture(app, 256, grainDetail, 30),
    fibre: detailNormalTexture(app, 256, fibreDetail, 34),
    // Sand gets its own: loose grains and a broken crust, not the generic grain
    // every other surface shares. It is the one surface the player stands on and
    // the one the owner judges at 1.7 m, so it is worth a second 256-pixel map.
    sand: detailNormalTexture(app, 256, sandGrain, 34),
  };
  // `?detail=off` drops every detail normal, for a capture that has to separate
  // the detail map's sparkle from the surface's own relief. It is a measurement
  // switch, not a quality setting: nothing ships with it on.
  const detailOff = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("detail") === "off";
  const detailForSurface = (surfaceName: string): Texture | null => {
    if (detailOff) return null;
    if (surfaceName === "sand" || surfaceName === "sandCut") return detail.sand;
    return detailFor(surfaceName) === fibreDetail ? detail.fibre : detail.grain;
  };

  const sand = makeMaterial(surfaces.sand, materialById("sand"), detailForSurface("sand"));
  const sandBox = makeMaterial(surfaces.sand, materialById("sandBox"), detailForSurface("sand"));
  const sandCut = makeMaterial(surfaces.sandCut, materialById("sandCut"), detailForSurface("sandCut"));
  const sandCutBox = makeMaterial(surfaces.sandCut, materialById("sandCutBox"), detailForSurface("sandCut"));
  const mudbrick = makeMaterial(surfaces.mudbrick, materialById("mudbrick"), detailForSurface("mudbrick"));
  const limestone = makeMaterial(surfaces.limestone, materialById("limestone"), detailForSurface("limestone"));
  const timber = makeMaterial(surfaces.timber, materialById("timber"), detailForSurface("timber"));
  const canvas = makeMaterial(surfaces.canvas, materialById("canvas"), detailForSurface("canvas"));
  // The same map and the same surface; the difference is that this descriptor
  // declares a vertex-colour channel, so a cloth mesh that carries wear binds to
  // a descriptor instead of the renderer overriding one at the clone.
  const canvasCloth = makeMaterial(surfaces.canvas, materialById("canvasCloth"), detailForSurface("canvas"));
  const tarp = makeMaterial(surfaces.tarp, materialById("tarp"), detailForSurface("tarp"));
  const steel = makeMaterial(surfaces.steel, materialById("steel"), detailForSurface("steel"));
  const farSand = makeMaterial(surfaces.farSand, materialById("sand"), detailForSurface("sand"));
  const strata = makeMaterial(surfaces.strata, materialById("strata"), detailForSurface("strata"));
  const rope = makeMaterial(surfaces.rope, materialById("rope"), detailForSurface("rope"));
  const accent = makeMaterial(surfaces.accent, materialById("accent"), detailForSurface("accent"));
  const paper = makeMaterial(null, materialById("paper"), null);
  const interior = makeMaterial(null, materialById("interior"), null);
  const tentInterior = makeMaterial(null, materialById("tentInterior"), null);
  const lamp = makeMaterial(null, materialById("lamp"), null);
  // Distant dunes are haze, not hills: unlit and tinted just under the horizon
  // colour, so they read as a silhouette fading into the sky instead of as a
  // dark ridge or a bright band. The descriptor says `lit: false` and carries
  // the colour; the adapter applies it.
  const dune = makeMaterial(null, materialById("dune"), null);
  // The pit floor's scan, and its second pass turned ninety degrees. Both are
  // matte: a gloss on dug earth catches the sky and reads as a varnished table.
  const floorDirt = makeMaterial(null, materialById("floorDirt"), null);
  floorDirt.useMetalness = false;
  timedUpdate(floorDirt);
  const floorDirtSecond = makeMaterial(null, materialById("floorDirtSecond"), null);
  floorDirtSecond.useMetalness = false;
  timedUpdate(floorDirtSecond);
  const contactShadow = makeMaterial(null, materialById("contactShadow"), null);
  // Marks on the ground are not surfaces: a print is a darkening of what is
  // under it, so it is unlit (a lit print would vanish at noon and glow at
  // dusk), it blends, and it never writes depth or it would occlude the sand.
  const footprint = new StandardMaterial();
  footprint.useLighting = false;
  footprint.useMetalness = false;
  footprint.diffuse = new Color(0.30, 0.25, 0.19);
  footprint.opacity = 0.5;
  footprint.depthWrite = false;
  footprint.blendType = 2; // BLEND_NORMAL
  footprint.cull = 1; // CULLFACE_NONE
  footprint.diffuseVertexColor = true;
  footprint.useFog = true;
  timedUpdate(footprint);
  // Dust is lit air, not a surface: warm sand, faint, and it fades by the
  // vertex alpha the layer writes each frame.
  const dust = new StandardMaterial();
  dust.useLighting = false;
  dust.useMetalness = false;
  // Lighter than the sand, because dust in daylight is lit air, not a grey
  // cloud: a dust colour darker than the ground reads as smoke.
  dust.diffuse = new Color(1, 0.96, 0.86);
  dust.opacity = 0.6;
  dust.depthWrite = false;
  dust.blendType = 2; // BLEND_NORMAL
  dust.cull = 1; // CULLFACE_NONE
  dust.diffuseVertexColor = true;
  dust.useFog = true;
  timedUpdate(dust);

  // The valley floor's massing. Dark olive rather than green, because that is
  // what palms average to in a low warm sun, and matte so nothing catches a
  // specular the eight-triangle geometry cannot justify.
  const palmCrown = flatColour("palm-crown", [0.055, 0.072, 0.031], 0.92);
  const field = flatColour("field", [0.098, 0.104, 0.052], 0.95);
  const track = flatColour("track", [0.235, 0.196, 0.146], 0.88);

  const materials = [sand, farSand, sandBox, sandCut, sandCutBox, strata, mudbrick, limestone, timber, canvas, canvasCloth, tarp, steel, rope, accent, paper, interior, tentInterior, lamp, dune, floorDirt, floorDirtSecond, contactShadow, footprint, dust, palmCrown, field, track];
  mark("materials");
  const textures = [...Object.values(surfaces).flatMap((entry) => [entry.colour, entry.normal, entry.gloss]), detail.grain, detail.fibre, detail.sand];

  return {
    sand,
    farSand,
    sandBox,
    sandCut,
    sandCutBox,
    strata,
    mudbrick,
    limestone,
    timber,
    canvas,
    canvasCloth,
    tarp,
    steel,
    rope,
    accent,
    paper,
    interior,
    tentInterior,
    lamp,
    dune,
    floorDirt,
    floorDirtSecond,
    contactShadow,
    footprint,
    dust,
    palmCrown,
    field,
    track,
    dispose: () => {
      for (const material of materials) material.destroy();
      for (const texture of textures) texture.destroy();
    },
  };
};
