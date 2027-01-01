/**
 * What of assets/runtime/ ships.
 *
 * The build used to copy the whole folder, so every file in it travelled with
 * the player whether or not anything named it: 853 files, 208 of them in no
 * manifest, 73.55 MB. The rule now is the asset registry plus the Vorbis
 * fallback of every audio entry, and nothing else.
 *
 * A file may stay in the repository and still not ship. Those are listed here
 * by exact path with the reason, so `check-runtime-allowlist.ts` can tell a
 * decision from a stray file that someone forgot to register.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** Repository-relative prefix every shipped runtime path starts with. */
export const RUNTIME_PREFIX = "assets/runtime/";

/**
 * Kept in the repository, deliberately not shipped.
 *
 * Nothing in the game loads these: they are build inputs and dev variants that
 * happened to live under assets/runtime/. They are excluded by name rather than
 * by folder, because the same folders also hold files that do ship.
 */
export const RUNTIME_EXCLUSIONS: ReadonlyMap<string, string> = new Map([
  // Dev ground and sandbag variants. Their shipped counterparts are the props
  // and materials the registry names; these are inputs to silhouette-iou.mjs,
  // boxprev.mjs and build-sack-variants.mjs.
  ...[
    "test/ground_brown_mud_03.glb",
    "test/ground_brown_mud_dry.glb",
    "test/ground_rocks_ground_02.glb",
    "test/ground_rocky_trail_02.glb",
    "test/sandbag_compressed.glb",
    "test/sandbag_flat.glb",
    "test/sandbag_inflated.glb",
    "test/sandbag_intact.glb",
    "test/sandbag_pile.glb",
    "test/sandbag_slumped.glb",
  ].map((path) => [RUNTIME_PREFIX + path, "dev variant, loaded by no manifest"] as const),
  // Tiers with no registry entry, so nothing can ask for them. The two statues
  // are also untextured: COLOR_0 and POSITION only.
  ...[
    "lod/iron_01_l2.glb",
    "lod/lantern_metal_l2.glb",
    "lod/pottery_vase_l2.glb",
    "lod/rock_namaqualand_cliff_02_l2.glb",
    "lod/veg_dead_tree_trunk_02_l2.glb",
    "lod/sarcophagus_aset_iri_khites_l1.glb",
    "lod/sarcophagus_aset_iri_khites_l2.glb",
    "lod/statue_yuny_renenutet_l1.glb",
    "lod/statue_yuny_renenutet_l2.glb",
  ].map((path) => [RUNTIME_PREFIX + path, "no registry entry, nothing loads it"] as const),
  // Collider copies that no registry entry points at: the shipped colliders are
  // the 76 under colliders/, named by colliderPath.
  [RUNTIME_PREFIX + "env/deck_pier_collider.glb", "unreferenced collider copy"],
  [RUNTIME_PREFIX + "env/rocks_cluster_collider.glb", "unreferenced collider copy"],
  // Output of make-hessian.mjs, read only by that script.
  [RUNTIME_PREFIX + "materials/fabric_hessian.glb", "tool output, not a shipped asset"],
]);

/** Every repository-relative path the asset registry names. */
const registryPaths = (repoRoot: string): string[] => {
  const registry: unknown = JSON.parse(readFileSync(join(repoRoot, "assets/manifests/asset-registry.json"), "utf8"));
  const found: string[] = [];
  const walk = (node: unknown): void => {
    if (typeof node === "string") {
      if (node.startsWith(RUNTIME_PREFIX)) found.push(node);
      return;
    }
    if (Array.isArray(node)) {
      for (const child of node) walk(child);
      return;
    }
    if (node !== null && typeof node === "object") {
      for (const child of Object.values(node)) walk(child);
    }
  };
  walk(registry);
  return found;
};

/**
 * The surfaces manifest `pnpm assets:surfaces` writes next to the maps it bakes.
 *
 * It is the record of what is generated: every PNG, with its sha256, keyed by
 * surface. Reading it is how this module knows those files are made by the build
 * rather than stray, and it stays honest on its own - a map the code stops
 * baking drops out of the manifest, so the check reports it again.
 */
export const SURFACE_MANIFEST = `${RUNTIME_PREFIX}textures/surfaces/manifest.json`;

interface SurfaceEntry {
  readonly files?: Readonly<Record<string, { readonly file?: string }>>;
}

/** Every repository-relative path `pnpm assets:surfaces` writes, with the reason. */
export const generatedSurfaces = (repoRoot: string): Map<string, string> => {
  const generated = new Map<string, string>();
  const manifestPath = join(repoRoot, SURFACE_MANIFEST);
  // A checkout with no baked surfaces is a real state, and an honest one: nothing
  // is generated, so nothing is excused, and the check reports the files as stray.
  if (!existsSync(manifestPath)) return generated;
  const manifest: unknown = JSON.parse(readFileSync(manifestPath, "utf8"));
  const dir = `${RUNTIME_PREFIX}textures/surfaces/`;
  if (manifest === null || typeof manifest !== "object") return generated;
  for (const entry of Object.values(manifest as Record<string, SurfaceEntry>)) {
    for (const map of Object.values(entry?.files ?? {})) {
      if (typeof map?.file === "string") generated.set(dir + map.file, "baked by `pnpm assets:surfaces`, imported through SURFACE_URLS");
    }
  }
  generated.set(SURFACE_MANIFEST, "the manifest that names every baked surface");
  return generated;
};

export interface RuntimeAssets {
  /** Repository-relative paths that ship. */
  readonly included: ReadonlySet<string>;
  /** Repository-relative paths that stay behind, each with its reason. */
  readonly excluded: ReadonlyMap<string, string>;
  /**
   * Repository-relative paths the build generates, each with the reason.
   *
   * Not shipped by the data plugin: the surfaces reach the bundle as imports, so
   * `included` stays exactly the set the registry names. This exists so the
   * allowlist can tell a generated file from a file someone forgot to register.
   */
  readonly generated: ReadonlyMap<string, string>;
}

export const runtimeAssets = (repoRoot: string): RuntimeAssets => {
  const included = new Set<string>();
  for (const path of registryPaths(repoRoot)) {
    included.add(path);
    // The runtime asks for the Vorbis copy when a webm does not decode
    // (audio-runtime.ts, the `did not decode` path), and the registry names
    // only the webm. The fallback has to travel with it.
    if (path.endsWith(".webm")) included.add(`${path.slice(0, -".webm".length)}.ogg`);
  }
  return { included, excluded: RUNTIME_EXCLUSIONS, generated: generatedSurfaces(repoRoot) };
};
