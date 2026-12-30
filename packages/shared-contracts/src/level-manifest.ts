/**
 * Level manifest contract (plan section 5.4: "level design as data").
 *
 * The JSON Schema in ./schemas/level-manifest.schema.json is the normative
 * definition. The interfaces below mirror it for TypeScript consumers; the two
 * are kept in step by tests/unit/level-manifest.contract.test.ts, which asserts
 * that a manifest typed here validates against the schema.
 */
import type { AssetId, AudioZoneId, EntityId, InteractionId, LevelId, StoryTriggerId } from "./ids.js";

export const LEVEL_MANIFEST_SCHEMA_VERSION = 1 as const;

export type Vec3 = readonly [x: number, y: number, z: number];

export interface WorldBounds {
  /** Size of the playable area in metres, on each axis. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface SpawnPoint {
  readonly position: Vec3;
  /** Yaw in degrees, clockwise from +Z. */
  readonly rotationY: number;
}

export type AudioZoneShape = "box" | "sphere";

export interface AudioZone {
  readonly id: AudioZoneId;
  readonly shape: AudioZoneShape;
  /** Box: [width, height, depth] in metres. Sphere: [diameter, diameter, diameter]. */
  readonly bounds: Vec3;
  /** Centre of the zone; defaults to the origin, which is where a whole-level bed sits. */
  readonly position?: Vec3;
  readonly profile: string;
}

/**
 * A point source the level places: a generator, a dripping pipe, a radio. The
 * event is a catalog id from ./audio.js, never a file, and the emitter is what
 * makes distance and occlusion audible in a level without any code.
 */
export interface AudioEmitter {
  readonly id: string;
  readonly event: string;
  readonly position: Vec3;
  /** True for beds that run the whole time the level is loaded. */
  readonly loop: boolean;
  /** Offset from the catalog gain, in dB. */
  readonly gainDb?: number;
  readonly maxDistance?: number;
}

/**
 * How a placed piece met the ground, as the party that placed it sampled it.
 *
 * "cut-edge" is a piece sitting on the modelled lip of an excavation,
 * "cut-floor" is one whose height comes from the structure rectangle's depth
 * rather than from the relief field, "sampled" is one whose footing was
 * measured from the terrain at its own position, and "fallback-0.44" is the
 * 0.44 m default used where nothing could be sampled. "cut-floor" is separate
 * from "sampled" because it answers a different maintenance question: deepen
 * the pit from 2.80 to 3.20 and every cut-floor piece must move while no
 * sampled piece may; change the relief amplitude and the reverse. Collapsing
 * the two would make that audit impossible to write.
 * It describes one placement, so it lives on the entity, not on the structure
 * that describes the excavation or on the registry entry that describes the
 * asset type. The masonry owner fills it when it places pieces; nothing
 * generates it.
 */
export const FOUNDATION_KINDS = [
  "cut-edge",
  "cut-floor",
  "sampled",
  "fallback-0.44",
  /**
   * The piece rests on another placed piece, not on the ground: a second course
   * of shoring, a lintel, a cap. It is authored, not derived, because no ground
   * sample can tell you what is standing on what. Without it a stacked course
   * has to claim a ground label it does not have, which is how a 1.46 m high
   * block came to be recorded as resting on a pit floor 1.3 m below it.
   */
  "stacked",
] as const;
export type FoundationKind = (typeof FOUNDATION_KINDS)[number];

export interface PlacedEntity {
  readonly id: EntityId;
  readonly asset: AssetId;
  readonly position: Vec3;
  /** Yaw in degrees, clockwise from +Z. */
  readonly yaw: number;
  /** Lean about the entity's own X axis, in degrees; absent means upright. */
  readonly pitch?: number;
  /** Uniform scale on the asset's authored size; defaults to 1. */
  readonly scale?: number;
  readonly interactive: boolean;
  /** Required when interactive is true; resolves against the interaction registry. */
  readonly interactionId?: InteractionId;
  /** How this placement met the ground. Set by the party that placed it. */
  readonly foundation?: FoundationKind;
}

export const SURFACE_TYPES = ["sand", "stone", "wood", "water", "metal", "gravel", "mud", "rubble", "debris"] as const;
export type SurfaceType = (typeof SURFACE_TYPES)[number];

/** A blockout collision volume: an axis-aligned box with the surface it exposes. */
export interface ColliderSpec {
  readonly id: string;
  readonly min: Vec3;
  readonly max: Vec3;
  readonly surface: SurfaceType;
}


export const STRUCTURE_KINDS = [
  "excavation",
  "trench",
  "revetment",
  "scaffold",
  "ladder",
  "rope",
  "stake",
  "tent",
  "canopy",
  "crate",
  "table",
  "lamp",
  "sign",
  "spoil",
  // A way down through a cut wall. It is not an excavation: it takes no ground
  // out of the plateau, so it is deliberately absent from the cut set that
  // `supportContext` builds and from everything measured against it.
  "stairs",
] as const;

export type StructureKind = (typeof STRUCTURE_KINDS)[number];

/**
 * Architecture placed by the level: the dig, the camp and everything that
 * reads as a working site. Positions are the centre of the footprint in world
 * metres; size is width, height, depth. For an excavation the height is the
 * depth of the cut, so the structure extends downwards from its position.
 *
 * The geometry lives in the runtime's structure builders; this record is the
 * layout, which is why the level stays data.
 */
export interface StructureSpec {
  readonly id: string;
  readonly kind: StructureKind;
  readonly position: Vec3;
  readonly size: Vec3;
  readonly yaw?: number;
  /** Optional builder hint, e.g. "lit" for a lamp or "flag" for a stake. */
  readonly variant?: string;
  /**
   * Registry asset id of a model to build instead of the procedural one, e.g.
   * "prop.crate.wooden_01". Absent means the builder draws it as it does today,
   * so every manifest written before models existed still loads unchanged.
   */
  readonly model?: string;
}

/** What the level draws when it has no usable sky texture. */
export type SkyFallback = "procedural" | "flat";

/**
 * How a level is lit and what sits beyond its play area. Optional: without it
 * the runtime keeps its procedural sky, which is why every manifest written
 * before HDR skies existed still loads.
 */
/** The grid the plateau is built from, in metres. */
export interface GroundCellsSpec {
  /** Edge length of one cell. Default 16. */
  readonly size?: number;
  /** World x/z the grid is laid out from. Default [0, 0]. */
  readonly origin?: readonly [number, number];
}

export interface EnvironmentSpec {
  /** Registry asset id of an equirectangular .hdr sky, or null for none. */
  readonly skyAsset: string | null;
  /**
   * The .hdr drawn as the skybox when it is not the one that lights the scene.
   * An HDR carries the landscape it was shot in below its horizon; drawn as a
   * skybox that landscape reads as real ground. Absent means skyAsset is drawn.
   */
  readonly skyboxAsset?: string | null;
  /** Multiplier on the environment's contribution. Default 1. */
  readonly skyIntensity?: number;
  /** Used when skyAsset is null or its asset is not ready. Default "procedural". */
  readonly fallback?: SkyFallback;
  /** Ground cell grid. Optional: without it the plateau keeps the 16 m default. */
  readonly groundCells?: GroundCellsSpec;
  /**
   * Smallest mesh extent that casts a shadow, in metres. Optional; 0.6 by
   * default. A level with a different scale of detail sets its own rather than
   * inheriting a number tuned for one camp.
   */
  readonly shadowMinExtent?: number;
  /** Metres. Beyond this nothing casts. Optional; 45 by default. */
  readonly shadowDistance?: number;
}

export interface LevelManifest {
  readonly schemaVersion: typeof LEVEL_MANIFEST_SCHEMA_VERSION;
  readonly levelId: LevelId;
  readonly displayName: string;
  readonly worldBounds: WorldBounds;
  readonly environmentProfile: string;
  readonly lightingProfile: string;
  readonly assetPack: readonly string[];
  readonly spawn: SpawnPoint;
  readonly entities: readonly PlacedEntity[];
  readonly audioZones: readonly AudioZone[];
  /** Optional point sources. Zones describe a space; emitters are objects in it. */
  readonly audioEmitters?: readonly AudioEmitter[];
  readonly storyTriggers: readonly StoryTriggerId[];
  /** Optional in Phase 0 manifests; required once a level is walkable. */
  readonly colliders?: readonly ColliderSpec[];
  /** Dig and camp architecture. Optional so older manifests stay valid. */
  readonly structures?: readonly StructureSpec[];
  /** Sky and image-based lighting. Optional: absent means the procedural sky. */
  readonly environment?: EnvironmentSpec;
}
