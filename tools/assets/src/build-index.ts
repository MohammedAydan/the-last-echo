/**
 * Builds one machine-readable index of the asset library.
 *
 * The registry answers "what can the game load", the catalogue answers "how
 * big is it", and the licence CSV answers "who do we credit". The credits
 * screen and the visual agents need all three in one row, so this joins them
 * and writes JSON (rich, for tooling) and CSV (same schema as
 * ASSET_LICENSES.csv plus the extra columns, so a build step can read it
 * without a converter).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dirname, "../../..");
const REGISTRY = "assets/manifests/asset-registry.json";
const CATALOG = "assets/manifests/asset-catalog.json";
const LICENCES = "assets/licenses/ASSET_LICENSES.csv";
const OUT_JSON = "assets/manifests/asset-index.json";
const OUT_CSV = "assets/manifests/asset-index.csv";

interface RegistryEntry {
  readonly assetId: string;
  readonly kind: string;
  readonly status: string;
  readonly runtimePath: string;
  readonly licenseRecordId: string;
  readonly triangles?: number;
  readonly colliderPath?: string | null;
  readonly lods?: readonly { readonly level: number; readonly path: string; readonly triangles: number }[];
}

interface CatalogEntry {
  readonly assetId: string;
  readonly sizeMeters?: readonly [number, number, number] | null;
  readonly bytes?: number;
  readonly textureCapPixels?: number;
}

const OWNER_BY_HOST: readonly (readonly [string, string])[] = [
  ["metmuseum.org", "Met"],
  ["commons.wikimedia.org", "Wikimedia"],
  ["polyhaven.com", "Poly Haven"],
  ["ambientcg.com", "ambientCG"],
  ["archive.org", "Internet Archive"],
  ["sketchfab.com", "Sketchfab"],
];

const readCsv = (path: string): string[][] => {
  const text = readFileSync(resolve(REPO_ROOT, path), "utf8").trimEnd();
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { cell += '"'; i += 1; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") { row.push(cell); cell = ""; }
    else if (char === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else if (char !== "\r") cell += char;
  }
  if (cell.length > 0 || row.length > 0) { row.push(cell); rows.push(row); }
  return rows;
};

const csvCell = (value: string | number | null | undefined): string => {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

const humanise = (assetId: string): string => {
  const parts = assetId.split(".").slice(1);
  return parts
    .map((part) => part.split("_").map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" "))
    .join(" ");
};

const ownerOf = (url: string): string => {
  const host = url.replace(/^https?:\/\//, "").split("/")[0] ?? "";
  for (const [suffix, owner] of OWNER_BY_HOST) if (host.endsWith(suffix)) return owner;
  return host;
};

const tagsOf = (assetId: string, kind: string): string[] => {
  const parts = assetId.split(".").slice(1);
  const tags = new Set<string>([kind, ...parts]);
  if (parts.includes("statue") || parts.includes("relief")) tags.add("sculpture");
  if (kind === "material") tags.add("material");
  if (kind === "env") tags.add("environment");
  return [...tags];
};

const main = (): void => {
  const registry = JSON.parse(readFileSync(resolve(REPO_ROOT, REGISTRY), "utf8")) as { assets: readonly RegistryEntry[] };
  const catalog = JSON.parse(readFileSync(resolve(REPO_ROOT, CATALOG), "utf8")) as { items: readonly CatalogEntry[] };
  const catalogueByAsset = new Map(catalog.items.map((item) => [item.assetId, item]));
  const licenceRows = readCsv(LICENCES);
  const header = licenceRows[0] ?? [];
  const licenceByRecord = new Map<string, Record<string, string>>();
  for (const row of licenceRows.slice(1)) {
    const record: Record<string, string> = {};
    header.forEach((column, index) => { record[column] = row[index] ?? ""; });
    if (record["asset_id"]) licenceByRecord.set(record["asset_id"], record);
  }

  const entries = registry.assets.map((asset) => {
    const licence = licenceByRecord.get(asset.licenseRecordId) ?? {};
    const catalogue = catalogueByAsset.get(asset.assetId);
    // Assets the project itself made (the probe, the recorder, the synthesised
    // ambience) have no licence row. They are not "attribution required with no
    // text": they are original work, and the credits screen must say so.
    const licenceName = (licence["license_name"] ?? "").trim() || "project-original";
    const attributionRequired = !/^cc0|public domain|^cc-zero|^project-original/i.test(licenceName);
    const size = catalogue?.sizeMeters ?? null;
    return {
      assetId: asset.assetId,
      name: humanise(asset.assetId),
      kind: asset.kind,
      status: asset.status,
      libraryPath: asset.runtimePath,
      colliderPath: asset.colliderPath ?? null,
      lods: asset.lods ?? [],
      owner: ownerOf(licence["source_url"] ?? ""),
      sourceUrl: licence["source_url"] ?? "",
      licence: licenceName,
      licenceUrl: licence["license_url"] ?? "",
      attributionRequired,
      attributionText: licence["attribution_text"] ?? "",
      triangles: asset.triangles ?? null,
      sizeMeters: size,
      sizeNote: size ? "measured from the built GLB" : "not recorded",
      textureCapPixels: catalogue?.textureCapPixels ?? null,
      bytes: catalogue?.bytes ?? null,
      tags: tagsOf(asset.assetId, asset.kind),
    };
  });

  const payload = {
    schemaVersion: 1,
    generatedBy: "tools/assets/src/build-index.ts",
    libraryRoot: "assets/runtime",
    note: "The library lives inside the game repository: the runtime files are the ones the game loads, resolved through packages/level-loader/src/asset-resolver.ts. There is no copy step.",
    counts: {
      assets: entries.length,
      byKind: entries.reduce<Record<string, number>>((acc, entry) => ({ ...acc, [entry.kind]: (acc[entry.kind] ?? 0) + 1 }), {}),
      attributionRequired: entries.filter((entry) => entry.attributionRequired).length,
    },
    entries,
  };
  writeFileSync(resolve(REPO_ROOT, OUT_JSON), `${JSON.stringify(payload, null, 2)}\n`);

  const csvColumns = [
    ...header,
    "asset_id_index",
    "name",
    "library_path",
    "owner",
    "attribution_required",
    "triangles",
    "size_meters",
    "tags",
  ];
  const lines = [csvColumns.join(",")];
  for (const entry of entries) {
    const licence = licenceByRecord.get(registry.assets.find((asset) => asset.assetId === entry.assetId)?.licenseRecordId ?? "") ?? {};
    const base = header.map((column) => licence[column] ?? "");
    const size = entry.sizeMeters ? entry.sizeMeters.map((value) => value.toFixed(3)).join("x") : "";
    lines.push([
      ...base.map(csvCell),
      csvCell(entry.assetId),
      csvCell(entry.name),
      csvCell(entry.libraryPath),
      csvCell(entry.owner),
      csvCell(entry.attributionRequired ? "yes" : "no"),
      csvCell(entry.triangles ?? ""),
      csvCell(size),
      csvCell(entry.tags.join(" ")),
    ].join(","));
  }
  writeFileSync(resolve(REPO_ROOT, OUT_CSV), `${lines.join("\n")}\n`);

  console.log(`${OUT_JSON}: ${entries.length} assets (${payload.counts.attributionRequired} need attribution)`);
  console.log(`${OUT_CSV}: ${lines.length - 1} rows`);
};

main();
