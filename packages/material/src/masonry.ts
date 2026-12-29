/**
 * Masonry: the fixed input the block kit is built against.
 *
 * The kit generates ashlar, casing wedges, drums, bases, steps, lintels, jambs
 * and mudbrick walls in code. Its problem is not geometry. Fourteen casing
 * blocks off one tiled texture visibly repeat, and a clean extrusion beside a
 * photogrammetry scan reads as two different games, because they are sitting next
 * to each other in the same frame.
 *
 * Everything here is a number the kit reads, not a discussion: tiling stone
 * textures with their cost, a weathering specification that varies per instance
 * from a seed, the dirt junction where a block meets sand, and the texel budget
 * that decides how much texture a stone is allowed.
 */
import type { Rgb } from "./descriptor.js";

/**
 * One stone texture. Whole, tiling, with its own mip chain.
 *
 * Not an atlas, and the reason is structural. A block's UVs are authored in
 * metres and tiled at the stone's scale, and a tiling UV cannot live inside an
 * atlas sub-rect: plain wrap repeats across the whole sheet, so at every tile
 * boundary the sampler bleeds into the neighbouring variant, and the top mip of
 * an atlas is a blend of every stone in it. The engine can bind a 2D texture
 * array on WebGL2 — `Texture` takes an `arrayLength` and the shader library
 * carries `sampler2DArray` — but the standard lit material samples a plain 2D
 * map, so a layer index would need a custom fragment chunk and a per-instance
 * attribute. That is real work, and it buys less than the texel it costs.
 */
export interface StoneTexture {
  readonly id: string;
  readonly pixels: number;
  /** Metres one repeat of the texture covers. */
  readonly tilingMetres: number;
  /** Bytes including the mip chain, at RGBA8. */
  readonly bytesWithMips: number;
  readonly note: string;
}

const textureBytes = (pixels: number): number => Math.round(pixels * pixels * 4 * (4 / 3));

/** 2K is the ceiling for stone: a 4K set costs about 75 MB to fix what a UV scale fixes. */
export const STONE_TEXTURE_CEILING = 2048;

/**
 * Two tiling textures, not six variants.
 *
 * The per-instance UV offset, rotation, tint jitter and seeded weathering already
 * break repetition, and at this texel density the variation that reads is the
 * silhouette, the arris and the dirt line, not the stone's colour pattern. Two
 * textures buy the one thing a tint cannot: a chert band running through a bed.
 * One draw call per texture, so the kit's budget is two batches, not six.
 *
 * The main texture is 1024, not 512, and that is the cheap part of the trade: at
 * 1.2 m across a block it is 1.17 mm per pixel, against 2.34 for a 512 tile. Two
 * 512 textures for six variants would cost more memory and resolve half as much.
 */
export const MASONRY_TEXTURES: readonly StoneTexture[] = [
  {
    id: "stone.limestone.ashlar",
    pixels: 1024,
    tilingMetres: 1.2,
    bytesWithMips: textureBytes(1024),
    note: "the dressed limestone face, tiled at the size of a casing block",
  },
  {
    id: "stone.limestone.chert",
    pixels: 512,
    tilingMetres: 1.2,
    bytesWithMips: textureBytes(512),
    note: "the same stone with a chert band through it: a pattern, so it cannot come from a tint",
  },
];

/** What the two textures cost, albedo and normal together. */
export const MASONRY_TEXTURE_BYTES =
  MASONRY_TEXTURES.reduce((total, texture) => total + texture.bytesWithMips, 0) * 2;

/** A stone variant as a block instance reads it: which texture, how tinted, how often. */
export interface StoneVariant {
  readonly id: string;
  /** The tiling texture this variant draws with. */
  readonly texture: string;
  /** What the stone reads at before any per-instance tint, in sRGB. */
  readonly tint: Rgb;
  /** How far a per-instance tint may move each channel, as a fraction. */
  readonly tintJitter: number;
  /** How often this variant is drawn. The shares sum to one. */
  readonly share: number;
  readonly note: string;
}

/**
 * The five stones. They are one family — Mokattam limestone, the bed the site is
 * cut through — so the variants differ in colour, in how far the block has
 * weathered and, for one in twelve, in a chert band. A kit that draws six
 * different rocks reads as a quarry, not as one wall.
 */
export const STONE_VARIANTS: readonly StoneVariant[] = [
  {
    id: "limestone-ashlar-fine",
    texture: "stone.limestone.ashlar",
    tint: { r: 199, g: 190, b: 170 },
    tintJitter: 0.05,
    share: 0.3,
    note: "the dressed face: fine bedding, few pits, the bed the casing is cut from",
  },
  {
    id: "limestone-ashlar-coarse",
    texture: "stone.limestone.ashlar",
    tint: { r: 191, g: 181, b: 160 },
    tintJitter: 0.06,
    share: 0.22,
    note: "the lower courses, quarried rough: the same texture, darker and more varied",
  },
  {
    id: "limestone-weathered",
    texture: "stone.limestone.ashlar",
    tint: { r: 186, g: 178, b: 161 },
    tintJitter: 0.07,
    share: 0.22,
    note: "the face that has been out in the sun: bleached, pitted, softer edges",
  },
  {
    id: "limestone-salt-bloomed",
    texture: "stone.limestone.ashlar",
    tint: { r: 205, g: 199, b: 186 },
    tintJitter: 0.05,
    share: 0.18,
    note: "salt lifted out of the stone: paler and chalkier, for the base course",
  },
  {
    id: "limestone-chert-banded",
    texture: "stone.limestone.chert",
    tint: { r: 176, g: 166, b: 148 },
    tintJitter: 0.04,
    share: 0.08,
    note: "a chert band through the bed, darker and cooler: one block in twelve, no more",
  },
];

/** How the kit picks a variant without a random generator: a stable hash of the block's identity. */
export const variantFor = (variants: readonly StoneVariant[], unit: number): StoneVariant => {
  let running = 0;
  for (const variant of variants) {
    running += variant.share;
    if (unit < running) return variant;
  }
  return variants[variants.length - 1] as StoneVariant;
};

/**
 * How a block erodes, per instance and from a seed.
 *
 * Evenness is what reads as CG. Every value here is drawn per block, so no two
 * blocks in a run erode alike, and the seed comes from the block's identity, so
 * they erode alike every run.
 */
export interface WeatheringSpec {
  /** How far the surface moves off the plane, in metres. The brief's 2 to 6 cm. */
  readonly displacement: { readonly min: number; readonly max: number };
  /** The rounded band along an edge: how wide, and how far it has gone. */
  readonly arris: { readonly minWidth: number; readonly maxWidth: number; readonly maxDepth: number };
  /** Salt erosion at the foot: how tall a band, and how far it has receded. */
  readonly salt: { readonly minHeight: number; readonly maxHeight: number; readonly maxDepth: number };
  /** A corner that broke off, as a fraction of the block, on a minority of blocks. */
  readonly chip: { readonly share: number; readonly maxSize: number };
}

export const WEATHERING: WeatheringSpec = {
  displacement: { min: 0.02, max: 0.06 },
  arris: { minWidth: 0.004, maxWidth: 0.012, maxDepth: 0.006 },
  salt: { minHeight: 0.12, maxHeight: 0.35, maxDepth: 0.03 },
  chip: { share: 0.15, maxSize: 0.09 },
};

/** A stable 32-bit hash. FNV-1a: small, no dependencies, same answer every run. */
export const hashSeed = (text: string): number => {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
};

/** The seed for one block: its place in the level, not the clock. */
export const blockSeed = (levelId: string, structureId: string, index: number): number =>
  hashSeed(`${levelId}/${structureId}/${index}`);

/** Turn a seed and a salt into a number in 0..1, without a random generator. */
export const unitFrom = (seed: number, salt: number): number => {
  let value = (seed ^ Math.imul(salt + 0x9e3779b9, 0x85ebca6b)) >>> 0;
  value ^= value >>> 15;
  value = Math.imul(value, 0x2c1b3c6d) >>> 0;
  value ^= value >>> 12;
  value = Math.imul(value, 0x297a2d39) >>> 0;
  value ^= value >>> 15;
  return (value >>> 0) / 4294967296;
};

export interface BlockWeathering {
  /** Metres the surface is pushed off the plane at its worst. */
  readonly displacement: number;
  /** Where on the block the displacement peaks, 0..1 up its height. */
  readonly displacementAt: number;
  readonly arrisWidth: number;
  readonly arrisDepth: number;
  readonly saltHeight: number;
  readonly saltDepth: number;
  readonly chipped: boolean;
  readonly chipSize: number;
  /** Per-instance tint multiplier, per channel, before the variant's own tint. */
  readonly tint: Rgb;
}

const between = (unit: number, min: number, max: number): number => min + (max - min) * unit;

/** Draw one block's weathering from its seed. Pure: the same seed is the same block. */
export const weatheringFor = (seed: number, variant: StoneVariant, spec: WeatheringSpec = WEATHERING): BlockWeathering => {
  const jitter = variant.tintJitter;
  return {
    displacement: between(unitFrom(seed, 1), spec.displacement.min, spec.displacement.max),
    displacementAt: between(unitFrom(seed, 2), 0.15, 0.85),
    arrisWidth: between(unitFrom(seed, 3), spec.arris.minWidth, spec.arris.maxWidth),
    arrisDepth: spec.arris.maxDepth * between(unitFrom(seed, 4), 0.35, 1),
    saltHeight: between(unitFrom(seed, 5), spec.salt.minHeight, spec.salt.maxHeight),
    saltDepth: spec.salt.maxDepth * between(unitFrom(seed, 6), 0.3, 1),
    chipped: unitFrom(seed, 7) < spec.chip.share,
    chipSize: spec.chip.maxSize * unitFrom(seed, 8),
    tint: {
      r: 1 + (unitFrom(seed, 9) * 2 - 1) * jitter,
      g: 1 + (unitFrom(seed, 10) * 2 - 1) * jitter,
      b: 1 + (unitFrom(seed, 11) * 2 - 1) * jitter,
    },
  };
};

/**
 * The UV break-up that makes two blocks of the same stone look like two blocks.
 *
 * With one tiling texture behind five variants, the offset and the rotation carry
 * the load: a block is never sampled at the same place on the texture as the
 * block beside it, and it is never aligned with it.
 */
export interface UvBreak {
  readonly offsetU: number;
  readonly offsetV: number;
  /** Degrees, quantised to a quarter turn so the bedding stays horizontal. */
  readonly rotation: number;
}

export const uvBreakFor = (seed: number): UvBreak => ({
  offsetU: unitFrom(seed, 31),
  offsetV: unitFrom(seed, 32),
  rotation: Math.floor(unitFrom(seed, 33) * 4) * 90,
});

/**
 * The buried junction: where a block comes out of the sand.
 *
 * Half of what sells an excavation is blocks emerging from sand, and it is not
 * geometry: a block that meets the ground on a hard line reads as a model placed
 * on a surface. The line is ragged, it sits at whatever height the sand actually
 * is at that point, and the stone takes the sand's colour for the last few
 * centimetres.
 */
export interface BuriedJunction {
  /** How far the dirt line sits above the sampled ground, in metres. */
  readonly lift: { readonly min: number; readonly max: number };
  /** The gradient's thickness, in metres. */
  readonly fade: { readonly min: number; readonly max: number };
  /** How far the line wanders along the block, in metres. */
  readonly raggedness: number;
  /** The share of the sand's colour the stone takes at the line. */
  readonly sandBleed: number;
}

export const BURIED_JUNCTION: BuriedJunction = {
  lift: { min: -0.02, max: 0.05 },
  fade: { min: 0.15, max: 0.4 },
  raggedness: 0.04,
  sandBleed: 0.55,
};

/**
 * How much of the junction a point on the block's face is in.
 *
 * Zero is bare sand at the line, one is untouched stone above the gradient. The
 * ground height is **sampled**, not the block's origin: the plateau is terrain
 * now, and a block on a slope meets the sand at a different height along its own
 * face. Sampling the origin puts the dirt line level and the block floats.
 */
export const junctionShade = (
  heightAboveFoot: number,
  groundHeightAtFoot: number,
  seed: number,
  spec: BuriedJunction = BURIED_JUNCTION,
): number => {
  const lift = between(unitFrom(seed, 21), spec.lift.min, spec.lift.max);
  const fade = between(unitFrom(seed, 22), spec.fade.min, spec.fade.max);
  const line = groundHeightAtFoot + lift;
  const above = heightAboveFoot - line;
  if (above <= 0) return 0;
  if (above >= fade) return 1;
  const t = above / fade;
  // Smoothstep: the sand does not stop on a straight line and neither does the
  // stone's colour.
  return t * t * (3 - 2 * t);
};

/**
 * How much ground one screen pixel covers, in millimetres, at a distance.
 *
 * A 1080p screen at a 60 degree vertical field of view: the frame is
 * 2 * tan(30) = 1.1547 m tall at one metre, so one of its 1080 rows covers
 * 1.069 mm there, and twice that at two metres.
 */
export const SCREEN_PIXEL_MILLIMETRES_AT_1M = (2 * Math.tan(Math.PI / 6) * 1000) / 1080;

export const screenMillimetresPerPixel = (distanceMetres: number): number =>
  SCREEN_PIXEL_MILLIMETRES_AT_1M * distanceMetres;

/** How much ground one texture pixel covers, in millimetres. */
export const texelMillimetresPerPixel = (tilingMetres: number, texturePixels: number): number =>
  (tilingMetres * 1000) / texturePixels;

/** The budget a stone's texel has to meet, from the 1080p-at-60-degrees measurement. */
export const TEXEL_BUDGET_MILLIMETRES = SCREEN_PIXEL_MILLIMETRES_AT_1M;

export interface TexelVerdict {
  readonly ok: boolean;
  readonly millimetresPerPixel: number;
  readonly message: string;
}

/**
 * Check one material's tiling against the budget, and say what tiling would pass
 * when it fails: the answer is almost never a bigger texture.
 */
export const checkTexelDensity = (id: string, tilingMetres: number, texturePixels: number): TexelVerdict => {
  const millimetresPerPixel = texelMillimetresPerPixel(tilingMetres, texturePixels);
  // The ceiling is a rule of its own: a 4K set that happens to pass the density
  // check still costs about 75 MB to solve what a UV scale solves, so it fails
  // on its own line rather than being allowed through by a good texel.
  const overCeiling = texturePixels > STONE_TEXTURE_CEILING;
  const tooCoarse = millimetresPerPixel > TEXEL_BUDGET_MILLIMETRES;
  if (!overCeiling && !tooCoarse) {
    return { ok: true, millimetresPerPixel, message: `${id}: ${millimetresPerPixel.toFixed(2)} mm/px at 1 m` };
  }
  const passing = (TEXEL_BUDGET_MILLIMETRES * texturePixels) / 1000;
  const parts = [`${id}: ${millimetresPerPixel.toFixed(2)} mm/px at 1 m against a ${TEXEL_BUDGET_MILLIMETRES.toFixed(2)} mm budget`];
  if (overCeiling) parts.push(`${texturePixels} px is over the ${STONE_TEXTURE_CEILING} ceiling for stone`);
  if (tooCoarse) parts.push(`tile at ${passing.toFixed(2)} m instead, not at a larger texture`);
  return { ok: false, millimetresPerPixel, message: `${parts.join(". ")}.` };
};

/**
 * Whether a texture is finer or coarser than the screen at a distance.
 *
 * Below one the texture carries more detail than the screen can show, which is
 * wasted but harmless. Above one the texture is being magnified before the eye
 * gets to it, which is the softness people read as low quality.
 */
export const samplingRatio = (textureMillimetresPerPixel: number, distanceMetres: number): number =>
  textureMillimetresPerPixel / screenMillimetresPerPixel(distanceMetres);
