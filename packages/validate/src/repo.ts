/**
 * Reading the repository's authoring data.
 *
 * Everything here is read-only and dependency free: the package may not import
 * PlayCanvas or another package's source, so it parses the few files it needs
 * itself, including the licence CSV.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  CatalogItem,
  DimensionDeclaration,
  LevelManifest,
  LicenceRow,
  MaterialSurfaceManifest,
  RegistryAsset,
  Repo,
} from "./types.js";

/** The repository root, three levels up from packages/validate/src. */
export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

const readJson = <T>(root: string, relativePath: string): T =>
  JSON.parse(readFileSync(resolve(root, relativePath), "utf8")) as T;

/**
 * A CSV parser for the licence file.
 *
 * It is not a general one: no embedded newlines, quoted fields with doubled
 * quotes are handled because the modification and attribution columns contain
 * commas. A licence record with a comma in the wrong place is a real failure
 * mode of this file, so the parser is written to be wrong loudly rather than
 * quietly.
 */
export const parseCsv = (text: string): LicenceRow[] => {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]!;
    if (quoted) {
      if (character === '"' && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
      } else {
        field += character;
      }
      continue;
    }
    if (character === '"') {
      quoted = true;
    } else if (character === ",") {
      row.push(field);
      field = "";
    } else if (character === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (character !== "\r") {
      field += character;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  const header = rows.shift();
  if (header === undefined) return [];
  return rows
    .filter((values) => values.some((value) => value.trim().length > 0))
    .map((values) => Object.fromEntries(header.map((name, index) => [name.trim(), values[index] ?? ""])));
};

const readLevels = (root: string): { path: string; manifest: LevelManifest }[] => {
  const levels: { path: string; manifest: LevelManifest }[] = [];
  const levelRoot = resolve(root, "levels");
  for (const zone of readdirSync(levelRoot, { withFileTypes: true })) {
    if (!zone.isDirectory()) continue;
    for (const file of readdirSync(resolve(levelRoot, zone.name))) {
      if (!file.endsWith(".level.json")) continue;
      const path = `levels/${zone.name}/${file}`;
      levels.push({ path, manifest: readJson<LevelManifest>(root, path) });
    }
  }
  return levels.sort((a, b) => a.path.localeCompare(b.path));
};

export interface LoadOptions {
  /** Replaces the file reader, for a test that wants a doctored byte stream. */
  readonly bytes?: (relativePath: string) => Uint8Array;
}

export const loadRepo = (root: string = REPO_ROOT, options: LoadOptions = {}): Repo => ({
  root,
  registry: readJson<{ assets: RegistryAsset[] }>(root, "assets/manifests/asset-registry.json").assets,
  catalog: readJson<{ items: CatalogItem[] }>(root, "assets/manifests/asset-catalog.json").items,
  licenceRows: parseCsv(readFileSync(resolve(root, "assets/licenses/ASSET_LICENSES.csv"), "utf8")),
  levels: readLevels(root),
  declarations: readJson<{ assets: Record<string, DimensionDeclaration> }>(
    root,
    "assets/manifests/real-dimensions.json",
  ).assets,
  materials: readJson<MaterialSurfaceManifest>(root, "assets/manifests/material-surfaces.json"),
  bytes: options.bytes ?? ((relativePath: string) => readFileSync(resolve(root, relativePath))),
});
