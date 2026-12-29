/**
 * Material library for the Giza site.
 *
 * Every surface is a metalness/roughness material with a generated colour map
 * and a generated normal map, so light has something to catch on sand, mudbrick
 * and canvas. The palette is earth and grey with one accent (a faded signal
 * orange used on survey markers, lamp housings and painted steel only).
 */
import { Color, StandardMaterial, Vec2, type Application, type Texture } from "playcanvas";
import { fbm } from "@echo/terrain";
import { materialById, TINTS, type MaterialDescriptor, type Rgb as DescriptorRgb } from "@echo/material";
import { colourTexture, normalTexture, sampleField, type Rgb, type Sample } from "./textures.js";

interface Surface {
  readonly colour: Texture;
  readonly normal: Texture;
}

interface SurfaceSpec {
  readonly size: number;
  readonly height: Sample;
  readonly tint: (height: number, u: number, v: number) => Rgb;
  readonly normalStrength: number;
}

const surface = (app: Application, spec: SurfaceSpec): Surface => {
  const heights = sampleField(spec.size, spec.height);
  return {
    colour: colourTexture(app, spec.size, heights, spec.tint),
    normal: normalTexture(app, spec.size, heights, spec.normalStrength),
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
const STRATA: readonly Rgb[] = [
  [146, 132, 110],
  [163, 142, 116],
  [124, 112, 96],
  [176, 158, 132],
  [138, 126, 108],
];

/**
 * A cut face. Horizontal beds give the section its layers; the short diagonal
 * strokes are pick and trowel marks, so a wall reads as worked ground rather
 * than as a flat plane of colour.
 */
const strataHeight: Sample = (u, v) => {
  const layers = STRATA.length;
  const wobble = fbm(u, v, 4, 2, 12.3) * 0.5 + 0.5;
  const band = (v * layers + wobble * 0.16) % 1;
  const edge = Math.min(band, 1 - band) * 2;
  const grain = fbm(u, v, 96, 3, 5.7);
  const strokes = Math.sin((u * 26 - v * 7) * Math.PI * 2) * 0.5 + 0.5;
  const tooled = fbm(u * 3, v * 6, 8, 2, 33.1) > 0.54 ? 0.1 : 0;
  return 0.42 + grain * 0.24 + (1 - edge) * 0.2 + strokes * tooled;
};

/** Wind-rippled sand: fine grain over broad dunes, ripples running across v. */
const sandHeight: Sample = (u, v) => {
  const macro = fbm(u, v, 3, 3, 21.3);
  const grain = fbm(u, v, 128, 3, 3.1);
  const warp = fbm(u, v, 6, 2, 9.7);
  // Wind ripples run broad and shallow: at 4 m per tile this is a 30-50 cm
  // wavelength, which is what sand does. Tight ripples read as wood grain.
  const ripple = Math.sin((v * 9 + warp * 2.6) * Math.PI * 2) * 0.5 + 0.5;
  return macro * 0.58 + grain * 0.32 + ripple * 0.1;
};

/** Excavated sand: coarser, clumpier, less ripple, darker. */
const sandCutHeight: Sample = (u, v) => {
  const clumps = fbm(u, v, 12, 4, 51.7);
  const grain = fbm(u, v, 96, 3, 7.3);
  return clumps * 0.62 + grain * 0.38;
};

/** Mudbrick courses: 8 rows of staggered bricks with recessed mortar. */
const mudbrickHeight: Sample = (u, v) => {
  const rows = 8;
  const row = Math.floor(v * rows);
  const offset = (row % 2) * 0.5;
  const column = Math.floor((u * 4 + offset) % 4);
  const brick = hash2(column, row);
  const mortarV = Math.abs(((v * rows) % 1) - 0.5) > 0.42;
  const mortarU = Math.abs((((u * 4 + offset) % 4) % 1) - 0.5) > 0.44;
  const erosion = fbm(u, v, 24, 3, 13.9);
  if (mortarU || mortarV) return 0.12 + erosion * 0.1;
  return 0.62 + brick * 0.22 + erosion * 0.16;
};

/** Cut limestone blocks, wider courses than mudbrick. */
const limestoneHeight: Sample = (u, v) => {
  const rows = 5;
  const row = Math.floor(v * rows);
  const offset = (row % 2) * 0.5;
  const column = Math.floor((u * 3 + offset) % 3);
  const block = hash2(column, row);
  const jointV = Math.abs(((v * rows) % 1) - 0.5) > 0.46;
  const jointU = Math.abs((((u * 3 + offset) % 3) % 1) - 0.5) > 0.47;
  const wear = fbm(u, v, 18, 3, 29.1);
  if (jointV || jointU) return 0.2 + wear * 0.08;
  return 0.58 + block * 0.16 + wear * 0.22;
};

/** Weathered timber: grain running along u, split ends, sun-bleached. */
const timberHeight: Sample = (u, v) => {
  const grain = fbm(u * 0.25, v * 6, 24, 4, 41.3);
  const knots = fbm(u, v, 6, 2, 5.7);
  return grain * 0.7 + knots * 0.3;
};

/** Woven canvas: a fine cross weave with dirt mottling. */
const canvasHeight: Sample = (u, v) => {
  const weaveU = Math.sin(u * Math.PI * 2 * 96) * 0.5 + 0.5;
  const weaveV = Math.sin(v * Math.PI * 2 * 96) * 0.5 + 0.5;
  const dirt = fbm(u, v, 5, 3, 63.1);
  return weaveU * weaveV * 0.18 + dirt * 0.82;
};

/** Twisted hemp: strands running diagonally. */
const ropeHeight: Sample = (u, v) => {
  const strand = Math.sin((u * 5 + v * 22) * Math.PI * 2) * 0.5 + 0.5;
  const fibre = fbm(u, v, 64, 2, 17.9);
  return strand * 0.7 + fibre * 0.3;
};

/** Painted steel with wear and a few rust blooms. */
const steelHeight: Sample = (u, v) => {
  const dents = fbm(u, v, 6, 2, 71.3);
  const grain = fbm(u, v, 64, 2, 23.1);
  return dents * 0.4 + grain * 0.6;
};

const hash2 = (x: number, y: number): number => {
  const value = Math.sin(x * 127.1 + y * 311.7 + 41.7) * 43758.5453;
  return value - Math.floor(value);
};

export interface MaterialLibrary {
  readonly sand: StandardMaterial;
  readonly sandBox: StandardMaterial;
  readonly sandCut: StandardMaterial;
  readonly sandCutBox: StandardMaterial;
  readonly strata: StandardMaterial;
  readonly mudbrick: StandardMaterial;
  readonly limestone: StandardMaterial;
  readonly timber: StandardMaterial;
  readonly canvas: StandardMaterial;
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
  dispose(): void;
}

/**
 * The engine adapter: the one place a descriptor becomes a PlayCanvas material.
 *
 * Everything the descriptor states — tiling, gloss, metalness, the albedo it
 * reads at, whether it consumes vertex colour, whether it is lit, what it emits
 * — is applied here and nowhere else, so a material cannot drift from its
 * description. Nothing in this function decides anything.
 */
const makeMaterial = (surfaceMap: Surface | null, descriptor: MaterialDescriptor): StandardMaterial => {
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
  material.update();
  return material;
};

export const adoptMaps = (target: StandardMaterial, source: StandardMaterial | undefined, trim = 0.58): void => {
  if (source === undefined) return;
  if (source.diffuseMap !== null) {
    target.diffuseMap = source.diffuseMap;
    target.diffuseMapTiling = target.diffuseMapTiling;
  }
  if (source.normalMap !== null) target.normalMap = source.normalMap;
  if (source.glossMap !== null) target.glossMap = source.glossMap;
  if (source.metalnessMap !== null) target.metalnessMap = source.metalnessMap;
  if (source.aoMap !== null) target.aoMap = source.aoMap;
  // An environment atlas lights these surfaces on top of the sun, so the
  // albedo comes down to keep the grain readable in the middle distance
  // instead of blowing out to white.
  // The albedo arrives already graded: the runtime leaves the hue alone and
  // lets the light put the warmth in. Tinting the hue here would fight the
  // asset. This is an exposure trim, not a colour: with the maps passed
  // through untouched the sand renders at a median luminance of 173 out of
  // 255 and the grain flattens, so the albedo comes down evenly instead.
  target.diffuse = new Color(trim, trim, trim * 0.97);
  target.useMetalness = true;
  // Ground maps tile at 1 to 2 m and the plateau is seen at a grazing angle for
  // hundreds of metres: without anisotropy the normal map aliases into a field
  // of dark tufts that reads as scrub. Anisotropy is the fix, not a coarser
  // normal map, because the grain has to survive at 2 m as well.
  for (const map of [target.diffuseMap, target.normalMap, target.glossMap]) {
    if (map !== null && map !== undefined) map.anisotropy = 8;
  }
  target.update();
};

export const createMaterialLibrary = (app: Application): MaterialLibrary => {
  const surfaces = {
    sand: surface(app, {
      size: 512,
      height: sandHeight,
      normalStrength: 1.0,
      tint: (height, u, v) => {
        const drift = fbm(u, v, 3, 2, 88.1) * 0.16 + 0.94;
        return scale(SAND, drift * (0.88 + height * 0.24));
      },
    }),
    strata: surface(app, {
      size: 512,
      height: strataHeight,
      normalStrength: 2.2,
      tint: (height, _u, v) => {
        const index = Math.min(STRATA.length - 1, Math.floor(v * STRATA.length));
        return scale(STRATA[index] as Rgb, 0.9 + height * 0.2);
      },
    }),
    sandCut: surface(app, {
      size: 256,
      height: sandCutHeight,
      normalStrength: 1.5,
      tint: (height, u, v) => {
        const damp = fbm(u, v, 4, 2, 44.9) * 0.2 + 0.9;
        return scale(SAND_DEEP, damp * (0.84 + height * 0.26));
      },
    }),
    mudbrick: surface(app, {
      size: 256,
      height: mudbrickHeight,
      normalStrength: 2.4,
      tint: (height) => scale(MUD, 0.78 + height * 0.4),
    }),
    limestone: surface(app, {
      size: 256,
      height: limestoneHeight,
      normalStrength: 2.0,
      tint: (height) => scale(STONE, 0.8 + height * 0.34),
    }),
    timber: surface(app, {
      size: 256,
      height: timberHeight,
      normalStrength: 1.6,
      tint: (height) => scale(TIMBER, 0.82 + height * 0.34),
    }),
    canvas: surface(app, {
      size: 256,
      height: canvasHeight,
      normalStrength: 1.1,
      tint: (height) => scale(CANVAS, 0.86 + height * 0.2),
    }),
    tarp: surface(app, {
      size: 128,
      height: canvasHeight,
      normalStrength: 1.4,
      tint: (height) => scale(TARP, 0.84 + height * 0.26),
    }),
    steel: surface(app, {
      size: 128,
      height: steelHeight,
      normalStrength: 1.2,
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
    }),
    rope: surface(app, {
      size: 128,
      height: ropeHeight,
      normalStrength: 2.2,
      tint: (height) => scale(ROPE, 0.78 + height * 0.36),
    }),
    accent: surface(app, {
      size: 128,
      height: steelHeight,
      normalStrength: 0.8,
      tint: (height) => scale(ACCENT, 0.8 + height * 0.3),
    }),
  };

  const sand = makeMaterial(surfaces.sand, materialById("sand"));
  const sandBox = makeMaterial(surfaces.sand, materialById("sandBox"));
  const sandCut = makeMaterial(surfaces.sandCut, materialById("sandCut"));
  const sandCutBox = makeMaterial(surfaces.sandCut, materialById("sandCutBox"));
  const mudbrick = makeMaterial(surfaces.mudbrick, materialById("mudbrick"));
  const limestone = makeMaterial(surfaces.limestone, materialById("limestone"));
  const timber = makeMaterial(surfaces.timber, materialById("timber"));
  const canvas = makeMaterial(surfaces.canvas, materialById("canvas"));
  const tarp = makeMaterial(surfaces.tarp, materialById("tarp"));
  const steel = makeMaterial(surfaces.steel, materialById("steel"));
  const strata = makeMaterial(surfaces.strata, materialById("strata"));
  const rope = makeMaterial(surfaces.rope, materialById("rope"));
  const accent = makeMaterial(surfaces.accent, materialById("accent"));
  const paper = makeMaterial(null, materialById("paper"));
  const interior = makeMaterial(null, materialById("interior"));
  const tentInterior = makeMaterial(null, materialById("tentInterior"));
  const lamp = makeMaterial(null, materialById("lamp"));
  // Distant dunes are haze, not hills: unlit and tinted just under the horizon
  // colour, so they read as a silhouette fading into the sky instead of as a
  // dark ridge or a bright band. The descriptor says `lit: false` and carries
  // the colour; the adapter applies it.
  const dune = makeMaterial(null, materialById("dune"));
  // The pit floor's scan, and its second pass turned ninety degrees. Both are
  // matte: a gloss on dug earth catches the sky and reads as a varnished table.
  const floorDirt = makeMaterial(null, materialById("floorDirt"));
  floorDirt.useMetalness = false;
  floorDirt.update();
  const contactShadow = makeMaterial(null, materialById("contactShadow"));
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
  footprint.update();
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
  dust.update();
  const floorDirtSecond = makeMaterial(null, materialById("floorDirtSecond"));
  floorDirtSecond.useMetalness = false;
  floorDirtSecond.update();

  const materials = [sand, sandBox, sandCut, sandCutBox, strata, mudbrick, limestone, timber, canvas, tarp, steel, rope, accent, paper, interior, tentInterior, lamp, dune, floorDirt, floorDirtSecond, contactShadow, footprint, dust];
  const textures = Object.values(surfaces).flatMap((entry) => [entry.colour, entry.normal]);

  return {
    sand,
    sandBox,
    sandCut,
    sandCutBox,
    strata,
    mudbrick,
    limestone,
    timber,
    canvas,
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
    dispose: () => {
      for (const material of materials) material.destroy();
      for (const texture of textures) texture.destroy();
    },
  };
};
