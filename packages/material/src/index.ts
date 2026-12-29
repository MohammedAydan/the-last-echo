/**
 * @echo/material — what a surface is made of, and how much of a face it may take.
 *
 * Data only. This package never imports an engine, never creates a material and
 * never samples a texture: the renderer keeps an adapter that reads a descriptor
 * and builds whatever the engine needs. The rules that have cost this project
 * real time were all rules about the description — a metal whose albedo was a
 * tenth of what it depicts, a vertex-colour stream multiplied by nothing, a
 * shoring that covered 92 per cent of a face — so they live here, where they can
 * be stated, measured and tested without a GPU.
 */
export type {
  AlbedoIntent,
  AlbedoRole,
  ChannelIntent,
  CoverageBudget,
  DefinedMaterial,
  MaterialDescriptor,
  MaterialFamily,
  NormalIntent,
  Rgb,
  RoughnessIntent,
  VertexColourChannel,
} from "./descriptor.js";
export {
  defineMaterial,
  linearLuminance,
  MaterialDescriptorError,
  MIN_REFLECTANCE,
  problemsWith,
  vertexColourRequirement,
} from "./descriptor.js";
export { MATERIALS, materialById, TINTS } from "./descriptors.js";
export type {
  CoverageReport,
  CoverageViolation,
  FaceAssignment,
  SurfacePatch,
  UnbudgetedCoverage,
} from "./policy.js";
export { auditCoverage, COVERAGE_LIMITS, sharesOf } from "./policy.js";

// Masonry: the fixed input the generated block kit is built against.
export type {
  BlockWeathering,
  BuriedJunction,
  StoneTexture,
  StoneVariant,
  TexelVerdict,
  UvBreak,
  WeatheringSpec,
} from "./masonry.js";
export {
  blockSeed,
  BURIED_JUNCTION,
  checkTexelDensity,
  hashSeed,
  junctionShade,
  MASONRY_TEXTURES,
  MASONRY_TEXTURE_BYTES,
  samplingRatio,
  SCREEN_PIXEL_MILLIMETRES_AT_1M,
  screenMillimetresPerPixel,
  STONE_TEXTURE_CEILING,
  STONE_VARIANTS,
  TEXEL_BUDGET_MILLIMETRES,
  texelMillimetresPerPixel,
  unitFrom,
  uvBreakFor,
  variantFor,
  WEATHERING,
  weatheringFor,
} from "./masonry.js";
