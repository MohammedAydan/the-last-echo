/**
 * Licence audit. AGENTS.md: "Every third-party asset must have a completed
 * licence record before it enters the runtime build."
 *
 * Rules enforced:
 *  - every registry entry marked "ready" has a file at its runtimePath;
 *  - a ready third-party asset has an approved row in ASSET_LICENSES.csv;
 *  - a row's asset_id matches a registry entry (no orphan approvals);
 *  - project-original assets need no CSV row.
 *
 * Run: pnpm validate:licenses
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PROJECT_ORIGINAL_LICENSE, type AssetRegistry } from "@echo/shared-contracts";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const REGISTRY_PATH = resolve(REPO_ROOT, "assets/manifests/asset-registry.json");
const CSV_PATH = resolve(REPO_ROOT, "assets/licenses/ASSET_LICENSES.csv");

/** Minimal RFC 4180 reader: quoted fields, doubled quotes, CRLF. */
export const parseCsv = (text: string): string[][] => {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      row.push(field);
      field = "";
      if (row.some((cell) => cell.trim().length > 0)) rows.push(row);
      row = [];
    } else if (char !== "\r") {
      field += char;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell.trim().length > 0)) rows.push(row);
  }
  return rows;
};

const main = (): void => {
  const registry = JSON.parse(readFileSync(REGISTRY_PATH, "utf8")) as AssetRegistry;
  const csvRows = parseCsv(readFileSync(CSV_PATH, "utf8"));
  const header = csvRows[0] ?? [];
  const assetIdColumn = header.indexOf("asset_id");
  const statusColumn = header.indexOf("status");
  if (assetIdColumn < 0 || statusColumn < 0) {
    console.error("ASSET_LICENSES.csv is missing the asset_id or status column");
    process.exitCode = 1;
    return;
  }

  const approvals = new Map<string, string>();
  for (const row of csvRows.slice(1)) {
    const assetId = row[assetIdColumn] ?? "";
    if (assetId === "" || assetId === "TEMPLATE_ONLY") continue;
    approvals.set(assetId, row[statusColumn] ?? "pending");
  }

  const problems: string[] = [];
  const usedLicenceIds = new Set<string>();

  for (const entry of registry.assets) {
    const filePath = resolve(REPO_ROOT, entry.runtimePath);
    if (entry.status === "ready") {
      if (entry.licenseRecordId !== PROJECT_ORIGINAL_LICENSE) usedLicenceIds.add(entry.licenseRecordId);
      if (!existsSync(filePath)) {
        problems.push(`${entry.assetId}: marked ready but ${entry.runtimePath} does not exist`);
      }
      if (entry.licenseRecordId !== PROJECT_ORIGINAL_LICENSE) {
        const status = approvals.get(entry.licenseRecordId);
        if (status === undefined) {
          problems.push(`${entry.assetId}: no licence row with asset_id "${entry.licenseRecordId}"`);
        } else if (status !== "approved") {
          problems.push(`${entry.assetId}: licence row "${entry.licenseRecordId}" is "${status}", not "approved"`);
        }
      }
    }
  }

  for (const licenceId of approvals.keys()) {
    // The project's own work is recorded once, under the sentinel id, and no
    // entry "uses" it: it is the absence of a third-party record, not one.
    if (licenceId === PROJECT_ORIGINAL_LICENSE) continue;
    if (!usedLicenceIds.has(licenceId)) {
      problems.push(`${licenceId}: licence row is not used by any ready registry entry`);
    }
  }

  for (const problem of problems) console.log(`FAIL ${problem}`);
  console.log(`\n${registry.assets.length} registry entr(ies), ${approvals.size} licence row(s), ${problems.length} problem(s)`);
  if (problems.length > 0) process.exitCode = 1;
};

main();
