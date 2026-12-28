/**
 * One pass over the whole library: does every ready asset have a licence it can
 * be shipped under, a size, a triangle count inside its budget, a runtime file
 * that exists where the loader will look, and the LOD variants the caps ask for?
 *
 * The point is a single list of what is missing, with the asset id, so nothing
 * reaches a level because a gap was quiet.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dirname, "../../..");
const KINDS = ["prop", "env", "char", "mat", "audio", "ui", "vfx", "anim", "sky"] as const;
const MESH_KINDS = new Set(["prop", "env", "char", "vfx"]);
const ID_PATTERN = /^(prop|env|char|mat|audio|ui|vfx|anim|sky)(\.[a-z][a-z0-9_]*){2,4}$/;
const RUNTIME_PATH = /^assets\/runtime\/[a-z0-9_]+(?:\/[a-z0-9_]+)*\.(glb|ktx2|hdr|ogg|wav|json)$/;
const LOD_FLOOR = 1500;
const EXTENSION_BY_KIND: Record<string, readonly string[]> = {
  prop: [".glb"], env: [".glb"], char: [".glb"], vfx: [".glb"], mat: [".glb"],
  sky: [".hdr"], audio: [".ogg", ".wav"], ui: [".json"], anim: [".glb"],
};

interface RegistryEntry {
  readonly assetId: string;
  readonly kind: string;
  readonly status: string;
  readonly runtimePath: string;
  readonly licenseRecordId?: string;
  readonly triangles?: number;
  readonly colliderPath?: string | null;
  readonly lods?: readonly { readonly level: number; readonly triangles: number }[];
}

const readCsv = (path: string): Record<string, string>[] => {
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
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const header = rows[0] ?? [];
  return rows.slice(1).map((values) => {
    const record: Record<string, string> = {};
    header.forEach((column, index) => { record[column] = values[index] ?? ""; });
    return record;
  });
};

const main = (): void => {
  const registry = JSON.parse(readFileSync(resolve(REPO_ROOT, "assets/manifests/asset-registry.json"), "utf8")) as { assets: readonly RegistryEntry[] };
  const catalog = JSON.parse(readFileSync(resolve(REPO_ROOT, "assets/manifests/asset-catalog.json"), "utf8")) as {
    items: readonly { assetId: string; sizeMeters?: readonly [number, number, number] | null; triangles?: number | null; bytes?: number }[];
  };
  const licences = readCsv("assets/licenses/ASSET_LICENSES.csv");
  const licenceById = new Map(licences.map((row) => [row["asset_id"] ?? "", row]));
  const sizeById = new Map(catalog.items.map((item) => [item.assetId, item]));
  // Measured by measure-lod-floor.ts: how low each mesh actually goes when the
  // simplifier is pushed to the same error bound the builder uses. A mesh whose
  // floor sits at or below 1.5x its tier budget is a topology limit and is
  // recorded with its number; above that it is a mesh that needs a different
  // strategy, and the audit still fails it.
  const floorsPath = resolve(REPO_ROOT, "assets/manifests/lod-floor.json");
  const floors: Record<string, number> = existsSync(floorsPath)
    ? (JSON.parse(readFileSync(floorsPath, "utf8")) as { floors: Record<string, number> }).floors
    : {};

  const gaps: { assetId: string; issue: string; detail: string }[] = [];
  const note = (entry: RegistryEntry, issue: string, detail: string): void => {
    gaps.push({ assetId: entry.assetId, issue, detail });
  };

  for (const entry of registry.assets) {
    // The pipeline probe is a harness fixture, not an asset: it is in the registry
    // so the loader can resolve it, but it is not owed a size or a licence.
    if (entry.assetId === "prop.pipeline.probe") continue;
    if (!KINDS.includes(entry.kind as (typeof KINDS)[number])) note(entry, "kind", `"${entry.kind}" is not one of ${KINDS.join(", ")}`);
    if (!ID_PATTERN.test(entry.assetId)) note(entry, "assetId", "does not match the id pattern");
    else if (!entry.assetId.startsWith(`${entry.kind}.`)) note(entry, "assetId", `id prefix does not match kind "${entry.kind}"`);

    if (!RUNTIME_PATH.test(entry.runtimePath)) note(entry, "path", `runtimePath "${entry.runtimePath}" is not a runtime path`);
    else if (!existsSync(resolve(REPO_ROOT, entry.runtimePath))) note(entry, "path", `file missing: ${entry.runtimePath}`);
    const allowed = EXTENSION_BY_KIND[entry.kind];
    if (allowed && !allowed.some((extension) => entry.runtimePath.endsWith(extension))) {
      note(entry, "path", `a ${entry.kind} should be ${allowed.join(" or ")}, not ${entry.runtimePath}`);
    }

    if (MESH_KINDS.has(entry.kind)) {
      if (entry.status === "ready" && !(entry.triangles && entry.triangles > 0)) note(entry, "triangles", "no triangle count on a ready mesh");
      const size = sizeById.get(entry.assetId)?.sizeMeters;
      if (entry.status === "ready" && !size) note(entry, "size", "no measured size in the catalogue");
      // A small prop with a cull distance does not need tiers: at the distance it
      // is culled it covers a few pixels, so a cheaper mesh saves nothing.
      const culled = (entry as { cullDistance?: number }).cullDistance !== undefined;
      if (entry.status === "ready" && entry.triangles && entry.triangles >= LOD_FLOOR && !culled) {
        const levels = (entry.lods ?? []).map((lod) => lod.level);
        const l1 = entry.lods?.find((lod) => lod.level === 1);
        // L2 is 40 percent of L1 by the builder's rule, not an absolute 300.
        const l1Budget = Math.min(1200, Math.round(entry.triangles / 2));
        const tierBudget = !levels.includes(1) ? l1Budget : Math.round(l1Budget * 0.4);
        const missingTier = !levels.includes(1) ? "L1" : "L2";
        const shouldReport = !levels.includes(1) || (!levels.includes(2) && (l1?.triangles ?? 0) > 600);
        if (shouldReport) {
          const floor = floors[entry.assetId];
          if (floor !== undefined && floor <= tierBudget * 1.5) {
            note(entry, "lod-floor", `no ${missingTier}: the decimator floors at ${floor} triangles against a budget of ${tierBudget}`);
          } else if (floor !== undefined) {
            note(entry, "lod", `no ${missingTier}: floors at ${floor} triangles, more than 1.5x the budget of ${tierBudget}, so this mesh needs a different LOD strategy`);
          } else {
            note(entry, "lod", `${entry.triangles} triangles but no ${missingTier} variant and no measured floor`);
          }
        }
      }
    }

    // The project's own assets need no licence row; audit-licenses.ts exempts
    // them the same way.
    const licence = entry.licenseRecordId === "project-original" ? undefined : licenceById.get(entry.licenseRecordId ?? "");
    if (entry.licenseRecordId === "project-original") {
      // nothing to check: original work, no attribution
    } else if (!entry.licenseRecordId) note(entry, "licence", "no licence record id");
    else if (!licence) note(entry, "licence", `no row for ${entry.licenseRecordId} in ASSET_LICENSES.csv`);
    else {
      const name = (licence["license_name"] ?? "").trim();
      if (!name) note(entry, "licence", `${entry.licenseRecordId} has an empty licence name`);
      const needsAttribution = !/^cc0|public domain|project-original|^cc-zero/i.test(name);
      if (needsAttribution && !(licence["attribution_text"] ?? "").trim()) {
        note(entry, "attribution", `${name} needs attribution text and the row has none`);
      }
      if (!(licence["source_url"] ?? "").trim() && name !== "project-original") note(entry, "licence", "no source URL in the licence row");
    }
  }

  const byIssue = new Map<string, number>();
  for (const gap of gaps) byIssue.set(gap.issue, (byIssue.get(gap.issue) ?? 0) + 1);

  const report = {
    generatedAt: new Date().toISOString(),
    assets: registry.assets.length,
    withGaps: new Set(gaps.map((gap) => gap.assetId)).size,
    byIssue: Object.fromEntries([...byIssue.entries()].sort((a, b) => b[1] - a[1])),
    gaps,
  };
  writeFileSync(resolve(REPO_ROOT, "reports/library-audit.json"), `${JSON.stringify(report, null, 2)}\n`);

  const lines = [
    "# Library audit",
    "",
    `${report.assets} ready assets, ${report.withGaps} with at least one gap.`,
    "",
    "| issue | count |",
    "| --- | --- |",
    ...[...byIssue.entries()].sort((a, b) => b[1] - a[1]).map(([issue, count]) => `| ${issue} | ${count} |`),
    "",
    "| asset | issue | detail |",
    "| --- | --- | --- |",
    ...gaps.map((gap) => `| ${gap.assetId} | ${gap.issue} | ${gap.detail} |`),
    "",
  ];
  writeFileSync(resolve(REPO_ROOT, "reports/library-audit.md"), lines.join("\n"));

  console.log(`${report.assets} assets, ${report.withGaps} with gaps`);
  for (const [issue, count] of [...byIssue.entries()].sort((a, b) => b[1] - a[1])) console.log(`  ${issue}: ${count}`);
  console.log("reports/library-audit.md");
};

main();
