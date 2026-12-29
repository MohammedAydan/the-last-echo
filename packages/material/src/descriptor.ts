/**
 * What a material is, as data.
 *
 * A descriptor says what a surface is made of and what each texture channel is
 * *for*. It never creates an engine material and never samples a texture: the
 * renderer keeps an adapter that reads a descriptor and builds whatever the
 * engine needs. That split is the point — every material rule that has cost this
 * project a night was a rule about the description, not about the engine.
 */

/** The families the site is built from. Coverage policy is set per family. */
export type MaterialFamily = "ground" | "stone" | "timber" | "textile" | "metal" | "paint" | "light" | "atmosphere" | "shadow";

/** A colour as the eye sees it: sRGB, 0-255 per channel. */
export interface Rgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

/**
 * What the albedo channel means for this material.
 *
 * `pigment` is the ordinary case: the colour of a surface that scatters light.
 * `reflectance` is a metal: its albedo is the fraction of light it reflects, so
 * a dark albedo is not a dark paint, it is a surface that reflects almost
 * nothing. The compass read as a black box for a night because a reflectance
 * map at 0.06 linear was treated as if it were pigment.
 */
export type AlbedoRole = "pigment" | "reflectance";

export interface AlbedoIntent {
  readonly role: AlbedoRole;
  /** The colour the material reads at, in sRGB. For a metal this is its F0. */
  readonly reference: Rgb;
  readonly note: string;
}

export interface RoughnessIntent {
  /** Where the authored or measured roughness sits, as a fraction of 1. */
  readonly min: number;
  readonly max: number;
  /** `measured` means somebody read the map; `authored` means it was chosen. */
  readonly source: "authored" | "measured";
  readonly note: string;
}

export interface NormalIntent {
  /** How far the normal map is allowed to tilt the surface, as a multiplier. */
  readonly strength: number;
  readonly note: string;
}

export interface ChannelIntent {
  readonly albedo: AlbedoIntent;
  readonly roughness: RoughnessIntent;
  readonly normal: NormalIntent;
}

/**
 * How much of a face a material may cover.
 *
 * `maxShare` is a fraction of the face's area. `null` means nobody has measured
 * this family yet, which the checker reports as unbudgeted rather than passing
 * it silently: a rule that only covers the families that have failed is still a
 * rule, and pretending otherwise would hide the next one.
 */
export interface CoverageBudget {
  readonly maxShare: number | null;
  /** Where the number came from. Required, because a number without one is a guess. */
  readonly basis: string;
}

/** What the renderer must do with a descriptor's vertex colour declaration. */
export type VertexColourChannel = "rgb" | "a" | null;

/**
 * Where the material's colour comes from.
 *
 * `map` means a texture carries it and the descriptor's reference is only what
 * the map was authored to read at. `reference` means the colour is the surface,
 * with no map at all. Saying which one is not bookkeeping: a material that fell
 * through to white because nobody had decided was a white mesh two millimetres
 * above the pit floor for as long as it existed.
 */
export type AlbedoSource = "map" | "reference";

export interface MaterialDescriptor {
  readonly id: string;
  readonly family: MaterialFamily;
  /** The surface the material draws on: a generated set or a scanned set. */
  readonly surface: string | null;
  readonly albedoSource: AlbedoSource;
  /** Texture repeats across one metre of surface, as the material was tuned. */
  readonly tiling: number;
  /** 0 matte to 1 mirror. The engine's glossiness, not its roughness. */
  readonly gloss: number;
  readonly metalness: number;
  /**
   * `rgb` when the material multiplies its albedo by the mesh's vertex colours.
   * A renderer that ignores this multiplies the tints by nothing, which is
   * exactly what happened to every bed, joint and clod in the Giza cut for a
   * whole night.
   */
  readonly vertexColour: VertexColourChannel;
  /** Light the surface emits on its own, or null. Lamps and nothing else. */
  readonly emissive: Rgb | null;
  /** How hard the emissive colour is driven. Only read when `emissive` is set. */
  readonly emissiveIntensity: number;
  /** False for the far dunes, which are haze: a lit surface there reads as a ridge. */
  readonly lit: boolean;
  /** 1 for an opaque surface. A shadow patch is the only thing under 1. */
  readonly opacity: number;
  /** True when the material blends with what is behind it instead of hiding it. */
  readonly blended: boolean;
  readonly channels: ChannelIntent;
  readonly coverage: CoverageBudget;
}

/** A descriptor that passed `defineMaterial`. */
export type DefinedMaterial = MaterialDescriptor & { readonly defined: true };

export class MaterialDescriptorError extends Error {
  public readonly problems: readonly string[];

  public constructor(id: string, problems: readonly string[]) {
    super(`material "${id}" is not a valid descriptor:\n  ${problems.join("\n  ")}`);
    this.name = "MaterialDescriptorError";
    this.problems = problems;
  }
}

/** Linear luminance of an sRGB colour, 0-1. The number the eye integrates. */
export const linearLuminance = (colour: Rgb): number => {
  const toLinear = (channel: number): number => {
    const value = Math.min(255, Math.max(0, channel)) / 255;
    return value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(colour.r) + 0.7152 * toLinear(colour.g) + 0.0722 * toLinear(colour.b);
};

/**
 * The floor under a metal's albedo.
 *
 * A metal's albedo is its reflectance, so a dark map is not a dark paint: it is
 * a surface that reflects almost nothing and reads as a black box however much
 * light is in the scene. The compass measured 0.06 linear against brass at about
 * 0.79 and spent a night being blamed on roughness and the environment. Half of
 * brass is a generous floor: anything under it is not the metal it claims to be.
 */
export const MIN_REFLECTANCE = 0.35;

const isShare = (value: number): boolean => Number.isFinite(value) && value >= 0 && value <= 1;

/** Everything a descriptor has to satisfy before a renderer is allowed to build it. */
export const problemsWith = (descriptor: MaterialDescriptor): readonly string[] => {
  const problems: string[] = [];

  if (descriptor.id.trim() === "") problems.push("id is empty");
  if (!Number.isFinite(descriptor.tiling) || descriptor.tiling <= 0) problems.push("tiling must be greater than 0");

  // Where the colour comes from has to be a decision, not a fall-through.
  if (descriptor.albedoSource === "map" && descriptor.surface === null) {
    problems.push('albedo comes from a map but the material has no surface: nothing will be drawn');
  }
  if (descriptor.surface === null && descriptor.albedoSource !== "reference") {
    problems.push('no surface and no albedo reference: the surface would render white');
  }
  const { r, g, b } = descriptor.channels.albedo.reference;
  if (descriptor.albedoSource === "reference" && r === 255 && g === 255 && b === 255) {
    problems.push("albedo reference is pure white: that is a placeholder, not a colour");
  }
  if (!isShare(descriptor.gloss)) problems.push("gloss must be between 0 and 1");
  if (!isShare(descriptor.metalness)) problems.push("metalness must be between 0 and 1");

  const { albedo, roughness, normal } = descriptor.channels;
  if (!isShare(roughness.min) || !isShare(roughness.max)) problems.push("roughness range must be between 0 and 1");
  if (roughness.min > roughness.max) problems.push("roughness min is above its max");
  if (!Number.isFinite(normal.strength) || normal.strength < 0) problems.push("normal strength must be zero or more");

  // A metal's albedo is its reflectance. Say so, and be bright enough to be one.
  if (descriptor.metalness >= 0.5) {
    if (albedo.role !== "reflectance") {
      problems.push(`metalness ${descriptor.metalness} with an albedo role of "${albedo.role}": a metal's albedo is its reflectance`);
    }
    const luminance = linearLuminance(albedo.reference);
    if (luminance < MIN_REFLECTANCE) {
      problems.push(
        `reflectance ${luminance.toFixed(3)} linear is under the ${MIN_REFLECTANCE} floor: ` +
          "at that albedo the surface reflects almost nothing and reads as a black box",
      );
    }
  } else if (albedo.role === "reflectance") {
    problems.push("albedo role is reflectance but the material is not metal: use pigment");
  }

  if (descriptor.coverage.maxShare !== null) {
    if (!isShare(descriptor.coverage.maxShare)) problems.push("coverage maxShare must be between 0 and 1");
    if (descriptor.coverage.basis.trim() === "") problems.push("coverage maxShare needs a basis: a number without one is a guess");
  } else if (descriptor.coverage.basis.trim() === "") {
    problems.push("an unbudgeted material still needs a basis saying why");
  }

  if (!isShare(descriptor.opacity)) problems.push("opacity must be between 0 and 1");
  if (descriptor.blended !== (descriptor.opacity < 1)) {
    problems.push("a blended material has an opacity under 1, and an opaque one has 1: the two cannot disagree");
  }
  if (!Number.isFinite(descriptor.emissiveIntensity) || descriptor.emissiveIntensity < 0) {
    problems.push("emissive intensity must be zero or more");
  }
  if (descriptor.emissive !== null) {
    const { r, g, b } = descriptor.emissive;
    if (![r, g, b].every((channel) => Number.isFinite(channel) && channel >= 0 && channel <= 255)) {
      problems.push("emissive channels must be between 0 and 255");
    }
    if (descriptor.family !== "light") problems.push(`emissive on a "${descriptor.family}" material: only a light emits`);
  }
  if (!descriptor.lit && descriptor.family !== "atmosphere" && descriptor.family !== "shadow") {
    problems.push(`an unlit "${descriptor.family}" material: only the atmosphere and a shadow patch are drawn without lighting`);
  }
  return problems;
};

/** Check a descriptor and hand it back, or throw with every problem at once. */
export const defineMaterial = (descriptor: MaterialDescriptor): DefinedMaterial => {
  const problems = problemsWith(descriptor);
  if (problems.length > 0) throw new MaterialDescriptorError(descriptor.id, problems);
  return { ...descriptor, defined: true };
};

/** The channel the renderer must switch on for this descriptor, if any. */
export const vertexColourRequirement = (descriptor: MaterialDescriptor): VertexColourChannel => descriptor.vertexColour;
