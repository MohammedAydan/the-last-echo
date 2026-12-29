/**
 * The vocabulary every rule in this package speaks.
 *
 * An issue carries the data path it was found at, because the only useful thing
 * a validator can do for an author is point at the line of data to change. It
 * never carries a fix: this package reads and reports, and mutating data is not
 * its job.
 */
export type Severity = "error" | "warning";

export interface Issue {
  /** The rule that produced it, stable so CI output can be filtered. */
  readonly rule: string;
  readonly severity: Severity;
  /** Where in the repository's data the problem is, as a JSON-pointer-ish path. */
  readonly path: string;
  readonly message: string;
}

export interface Rule {
  readonly id: string;
  readonly title: string;
  run(repo: Repo): readonly Issue[];
}

/** An asset as the registry declares it to the runtime. */
export interface RegistryAsset {
  readonly assetId: string;
  readonly kind: string;
  readonly status: string;
  readonly runtimePath: string;
  readonly licenseRecordId: string;
  readonly triangles?: number;
  readonly notes?: string;
}

/** An asset as the library catalogue records where it came from. */
export interface CatalogItem {
  readonly assetId: string;
  readonly kind: string;
  readonly runtimePath: string;
  readonly licence?: string;
  readonly sizeMeters?: readonly number[];
  readonly notes?: string;
}

/** One row of the licence CSV. Every column is a string; that is what it is. */
export type LicenceRow = Readonly<Record<string, string>>;

export interface LevelEntity {
  readonly id: string;
  readonly asset: string;
  readonly position: readonly number[];
  readonly yaw?: number;
  readonly scale?: number;
}

export interface LevelStructure {
  readonly id: string;
  readonly kind: string;
  readonly model?: string;
}

export interface LevelManifest {
  readonly levelId?: string;
  readonly entities?: readonly LevelEntity[];
  readonly structures?: readonly LevelStructure[];
}

/**
 * A prop's real-world size, declared by an author with where the number came
 * from. The rule measures the GLB against this; the source is what makes the
 * number arguable instead of a magic constant.
 */
export interface DimensionDeclaration {
  readonly meters: readonly [number, number, number];
  readonly source: string;
}

/** A surface a material may cover, and the materials assigned to it. */
export interface MaterialSurfaceManifest {
  readonly surfaceClasses: readonly string[];
  readonly materials: Readonly<Record<string, readonly string[]>>;
  readonly surfaces: readonly { readonly id: string; readonly surfaceClass: string; readonly material: string }[];
}

export interface Repo {
  readonly root: string;
  readonly registry: readonly RegistryAsset[];
  readonly catalog: readonly CatalogItem[];
  readonly licenceRows: readonly LicenceRow[];
  readonly levels: readonly { readonly path: string; readonly manifest: LevelManifest }[];
  readonly declarations: Readonly<Record<string, DimensionDeclaration>>;
  readonly materials: MaterialSurfaceManifest;
  readonly bytes: (relativePath: string) => Uint8Array;
}
