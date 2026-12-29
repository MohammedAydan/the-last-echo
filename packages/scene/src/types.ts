/**
 * The baked form: what the runtime consumes, produced from the storage form by
 * `bakeLevel` and never edited by hand.
 *
 * See docs/LEVEL_DATA.md. The shape is deliberately flat and boring: defaults are
 * already values, references are already indices, and the order is already fixed,
 * so the loader has nothing left to decide.
 */

/** Bumped whenever the baked shape changes. The loader refuses anything else. */
export const BAKED_FORMAT_VERSION = 1;

export interface BakedWorldBounds {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface BakedEntity {
  readonly id: string;
  /** Index into `assets`, not an asset id. */
  readonly asset: number;
  readonly position: readonly [number, number, number];
  readonly yaw: number;
  readonly pitch?: number | undefined;
  /** Absent when the level omitted it; the resolver applies 1, not the bake. */
  readonly scale?: number | undefined;
  readonly interactive: boolean;
  /**
   * The interaction this entity answers to. Left absent when the level did not set
   * one: absent means "not interactable", which is a different thing from an empty
   * string, and the bake dropped this field once already.
   */
  readonly interactionId?: string | undefined;
  /**
   * How this placement met the ground. The contract allows it and no level uses it
   * yet, so without this the dropped-field guard would fail the first level that
   * did — loudly, and about a field nobody meant to drop.
   */
  readonly foundation?: string | undefined;
}

export type BakedAudioZoneShape = "box" | "sphere";

export interface BakedAudioZone {
  readonly id: string;
  readonly shape: BakedAudioZoneShape;
  /** Box: [width, height, depth]. Sphere: [diameter, diameter, diameter]. */
  readonly bounds: readonly [number, number, number];
  /** Already defaulted to the origin, which is where a whole-level bed sits. */
  readonly position: readonly [number, number, number];
  readonly profile: string;
}

export interface BakedSpawn {
  readonly position: readonly [number, number, number];
  readonly rotationY: number;
}

/**
 * The environment block as the level wrote it. Its defaults are the runtime's, so
 * the bake copies the object rather than filling fields in; `null` means the level
 * said nothing, which is different from an object that says nothing.
 */
export interface BakedEnvironment {
  readonly skyAsset: string | null;
  readonly [key: string]: unknown;
}

export interface BakedAudioEmitter {
  readonly id: string;
  /** A catalog id from the audio contract, never a file. */
  readonly event: string;
  readonly position: readonly [number, number, number];
  readonly loop: boolean;
  /** Offset from the catalog gain in dB; already zero, which is what absent meant. */
  readonly gainDb: number;
  /**
   * Left absent on purpose when the level did not set it: absent means "inherit
   * the distance from the event definition", which is a different thing from a
   * number, and filling one in would cut the sound off at a range nobody chose.
   */
  readonly maxDistance?: number;
}

export interface BakedCollider {
  readonly id: string;
  readonly min: readonly [number, number, number];
  readonly max: readonly [number, number, number];
  /** What the player's footsteps sound like on it. */
  readonly surface: string;
}

export interface BakedStructure {
  readonly id: string;
  readonly kind: string;
  readonly position: readonly [number, number, number];
  readonly size: readonly [number, number, number];
  /** Absent when the level omitted it, which is not the same as an authored 0. */
  readonly yaw?: number | undefined;
  /** Which built variant of the structure; absent means the kind's default. */
  readonly variant?: string | undefined;
  /** Index into `assets` of the model to build; absent means the procedural builder. */
  readonly model?: number | undefined;
}

export interface BakedLevel {
  readonly formatVersion: number;
  readonly schemaVersion: number;
  readonly levelId: string;
  readonly displayName: string;
  readonly worldBounds: BakedWorldBounds;
  /** The asset table: entity `asset` indices point into this, sorted by id. */
  readonly assets: readonly string[];
  readonly entities: readonly BakedEntity[];
  readonly structures: readonly BakedStructure[];
  readonly audioZones: readonly BakedAudioZone[];
  readonly colliders: readonly BakedCollider[];
  readonly audioEmitters: readonly BakedAudioEmitter[];
  /** A set: sorted, because order carries no meaning. */
  readonly storyTriggers: readonly string[];
  /** A set: sorted, because order carries no meaning. */
  readonly assetPack: readonly string[];
  readonly spawn: BakedSpawn;
  readonly environment: BakedEnvironment | null;
  readonly environmentProfile: string | null;
  readonly lightingProfile: string | null;
  /**
   * Nothing is left in `rest` today: every collection and the header are packed.
   * The field stays in the type because the next collection the contract grows will
   * land here first, and it is absent when it is empty. Carried through unchanged so nothing is lost, and
   * each one leaves this field in its own commit as its packing rules are written.
   * The field is **absent** when everything is packed: an empty `rest` would be a
   * promise that something else goes in it.
   */
  readonly rest?: Readonly<Record<string, unknown>> | undefined;
}
