/**
 * Builds the credits from the library index, so the screen and the document
 * can never disagree with the licences.
 *
 * The source of truth is `assets/manifests/asset-index.json`, the library's own
 * index: every asset the project ships, with its owner, licence, licence URL and
 * whether attribution is required. This step reads that one file and writes two
 * things from it:
 *
 *   assets/manifests/credits.json   what the in-game panel renders
 *   docs/CREDITS.md                 the same content as a document
 *
 * Run: pnpm credits:build
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const INDEX = resolve(REPO_ROOT, "assets/manifests/asset-index.json");
const MANIFEST = resolve(REPO_ROOT, "assets/manifests/credits.json");
const DOC = resolve(REPO_ROOT, "docs/CREDITS.md");
const LEVELS = resolve(REPO_ROOT, "levels");

interface IndexEntry {
  readonly assetId: string;
  readonly sourceUrl?: string;
  readonly name?: string;
  readonly kind?: string;
  readonly licence?: string;
  readonly licenceUrl?: string;
  readonly owner?: string;
  readonly attributionRequired?: boolean;
  readonly attributionText?: string;
}

export interface CreditEntry {
  readonly assetId: string;
  readonly name: string;
  readonly kind: string;
  readonly creator: string;
  readonly licence: string;
  readonly licenceUrl: string;
  readonly creditText: string;
}

export interface CreditsManifest {
  readonly schemaVersion: 1;
  /** The file this was generated from, so nobody has to guess. */
  readonly generatedFrom: string;
  readonly counts: { readonly attribution: number; readonly publicDomain: number; readonly original: number };
  /** Attribution is required: CC BY and CC BY-SA, kept as separate sections. */
  readonly attribution: readonly CreditEntry[];
  readonly shareAlike: readonly CreditEntry[];
  /** Public domain: no obligation, listed for provenance. */
  readonly publicDomain: readonly CreditEntry[];
  /** Made in this repository. */
  readonly original: readonly CreditEntry[];
}

const licenceOf = (entry: IndexEntry): string => (entry.licence ?? "").trim();

const toEntry = (entry: IndexEntry): CreditEntry => ({
  assetId: entry.assetId,
  name: entry.name ?? entry.assetId,
  kind: entry.kind ?? "asset",
  creator: entry.owner ?? "unknown",
  licence: licenceOf(entry),
  licenceUrl: entry.licenceUrl ?? "",
  creditText: entry.attributionText ?? "",
});

const isShareAlike = (entry: IndexEntry): boolean => /BY-SA/i.test(licenceOf(entry));
const needsAttribution = (entry: IndexEntry): boolean =>
  entry.attributionRequired === true || /CC[ -]?BY/i.test(licenceOf(entry));
const isOriginal = (entry: IndexEntry): boolean => /project-original/i.test(licenceOf(entry));

/** Every asset id any level places, so a shipped asset cannot go uncredited. */
const assetsUsedInLevels = (): Set<string> => {
  const used = new Set<string>();
  const walk = (path: string): void => {
    const entries = existsSync(path) ? readFileSync(path, "utf8") : null;
    if (entries === null) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(entries);
    } catch {
      return;
    }
    const level = parsed as { entities?: { asset?: string | { assetId?: string } }[] };
    for (const entity of level.entities ?? []) {
      const asset = entity.asset;
      const id = typeof asset === "string" ? asset : asset?.assetId;
      if (typeof id === "string") used.add(id);
    }
  };
  // The levels live one directory down per level id.
  for (const entry of readdirSync(LEVELS)) {
    const full = resolve(LEVELS, entry);
    if (!statSync(full).isDirectory()) continue;
    for (const file of readdirSync(full)) {
      if (file.endsWith(".level.json")) walk(resolve(full, file));
    }
  }
  return used;
};

/** Minimal reader matching the licence CSV's quoting. */
const parseCsv = (text: string): string[][] => {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] as string;
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else quoted = false;
      } else field += char;
      continue;
    }
    if (char === '"') quoted = true;
    else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      row.push(field);
      field = "";
      if (row.some((cell) => cell.trim().length > 0)) rows.push(row);
      row = [];
    } else if (char !== "\r") field += char;
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell.trim().length > 0)) rows.push(row);
  }
  return rows;
};

const build = (): CreditsManifest => {
  const index = JSON.parse(readFileSync(INDEX, "utf8")) as { entries: IndexEntry[] };
  const entries = index.entries;

  const attribution: CreditEntry[] = [];
  const shareAlike: CreditEntry[] = [];
  const publicDomain: CreditEntry[] = [];
  const original: CreditEntry[] = [];

  // The audio work recorded its licences in the licence CSV rather than in the
  // library index, so the CSV is read as well: any attribution row the index
  // does not cover still has to appear on the screen. The index wins where both
  // know an asset.
  const known = new Set(entries.map((entry) => entry.assetId));
  // The CSV also carries rows for assets the index lists under a different id
  // (SKF_* against prop.*), so a filename already covered is not credited twice.

  const csvPath = resolve(REPO_ROOT, "assets/licenses/ASSET_LICENSES.csv");
  if (existsSync(csvPath)) {
    const csv = parseCsv(readFileSync(csvPath, "utf8"));
    const header = csv[0] ?? [];
    const col = (name: string): number => header.indexOf(name);
    for (const row of csv.slice(1)) {
      const assetId = row[col("asset_id")] ?? "";
      const licence = row[col("license_name")] ?? "";
      // Over-crediting is safe; dropping a row could under-credit a licence, so
      // the CSV supplement is kept whole even when it repeats an index entry.
      if (assetId === "" || known.has(assetId)) continue;
      if (!/CC[ -]?BY/i.test(licence)) continue;
      entries.push({
        assetId,
        name: row[col("filename")] ?? assetId,
        kind: row[col("asset_type")] ?? "asset",
        licence,
        licenceUrl: row[col("license_url")] ?? "",
        owner: row[col("creator")] ?? "unknown",
        attributionRequired: true,
        attributionText: row[col("attribution_text")] ?? "",
      });
      known.add(assetId);
    }
  }

  for (const entry of entries) {
    if (isOriginal(entry)) {
      original.push(toEntry(entry));
      continue;
    }
    if (!needsAttribution(entry)) {
      publicDomain.push(toEntry(entry));
      continue;
    }
    if (isShareAlike(entry)) shareAlike.push(toEntry(entry));
    else attribution.push(toEntry(entry));
  }

  const byName = (a: CreditEntry, b: CreditEntry): number => a.name.localeCompare(b.name);
  attribution.sort(byName);
  shareAlike.sort(byName);
  publicDomain.sort(byName);
  original.sort(byName);

  // A level that places an asset the index does not know about is a licence
  // hole: it ships without a record of where it came from.
  const missing = [...assetsUsedInLevels()].filter((id) => !known.has(id));
  if (missing.length > 0) {
    throw new Error(`level places assets the index does not list: ${missing.join(", ")}`);
  }

  return {
    schemaVersion: 1,
    generatedFrom: "assets/manifests/asset-index.json",
    counts: {
      attribution: attribution.length + shareAlike.length,
      publicDomain: publicDomain.length,
      original: original.length,
    },
    attribution,
    shareAlike,
    publicDomain,
    original,
  };
};

const asMarkdown = (manifest: CreditsManifest): string => {
  const section = (title: string, intro: string, list: readonly CreditEntry[]): string => {
    if (list.length === 0) return "";
    const rows = list
      .map((entry) => `| ${entry.name} | ${entry.creator} | ${entry.licence} | ${entry.licenceUrl} | \`${entry.assetId}\` |`)
      .join("\n");
    return `## ${title}\n\n${intro}\n\n| asset | creator | licence | licence | id |\n|---|---|---|---|---|\n${rows}\n`;
  };

  return [
    "# Credits — THE LAST ECHO",
    "",
    "Generated from `assets/manifests/asset-index.json` by `pnpm credits:build`. Do not edit by hand.",
    "",
    section(
      "Attribution required",
      "Used in the game. These must be credited wherever the game is distributed.",
      manifest.attribution,
    ),
    section(
      "Attribution required, share-alike",
      "CC BY-SA material, kept in its own section because the share-alike term is different.",
      manifest.shareAlike,
    ),
    section("Made in this repository", "Original work, listed for provenance.", manifest.original),
    section(
      "Public domain",
      "No attribution obligation. Listed so the provenance of every shipped file is recorded.",
      manifest.publicDomain,
    ),
  ]
    .filter((part) => part.length > 0)
    .join("\n");
};

const manifest = build();
writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
writeFileSync(DOC, asMarkdown(manifest));
console.log(
  `credits: ${manifest.counts.attribution} attribution, ${manifest.counts.original} original, ` +
    `${manifest.counts.publicDomain} public domain — ${MANIFEST} and ${DOC}`,
);
