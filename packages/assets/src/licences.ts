/**
 * Licence records. AGENTS.md: "Every third-party asset must have a completed
 * licence record before it enters the runtime build."
 *
 * Rules, unchanged from the script this replaces:
 *  - every ready entry has a file at its runtimePath;
 *  - a ready third-party asset has an approved row in ASSET_LICENSES.csv;
 *  - a row's asset_id matches a ready registry entry (no orphan approvals);
 *  - project-original assets need no CSV row.
 *
 * Pure: the caller supplies the CSV text and a file-existence probe, so the
 * audit can run against a fixture instead of a checkout.
 */
import { PROJECT_ORIGINAL_LICENSE, type AssetRegistry } from "@echo/shared-contracts";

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

export interface LicenceRow {
  readonly assetId: string;
  readonly status: string;
  readonly cells: readonly string[];
}

export const parseLicenceRows = (text: string): readonly LicenceRow[] => {
  const rows = parseCsv(text);
  const header = rows[0] ?? [];
  const assetIdColumn = header.indexOf("asset_id");
  const statusColumn = header.indexOf("status");
  if (assetIdColumn < 0 || statusColumn < 0) {
    throw new Error("ASSET_LICENSES.csv is missing the asset_id or status column");
  }
  const out: LicenceRow[] = [];
  for (const cells of rows.slice(1)) {
    const assetId = cells[assetIdColumn] ?? "";
    if (assetId === "" || assetId === "TEMPLATE_ONLY") continue;
    out.push({ assetId, status: cells[statusColumn] ?? "pending", cells });
  }
  return out;
};

export interface LicenceAuditInput {
  readonly registry: AssetRegistry;
  readonly csvText: string;
  /** Whether the file exists, relative to the repository root. */
  readonly fileExists: (runtimePath: string) => boolean;
}

export interface LicenceAuditReport {
  readonly registryEntries: number;
  readonly licenceRows: number;
  readonly problems: readonly string[];
}

export const auditLicences = ({ registry, csvText, fileExists }: LicenceAuditInput): LicenceAuditReport => {
  const rows = parseLicenceRows(csvText);
  const approvals = new Map<string, string>();
  for (const row of rows) approvals.set(row.assetId, row.status);

  const problems: string[] = [];
  const usedLicenceIds = new Set<string>();

  for (const entry of registry.assets) {
    if (entry.status !== "ready") continue;
    if (entry.licenseRecordId !== PROJECT_ORIGINAL_LICENSE) usedLicenceIds.add(entry.licenseRecordId);
    if (!fileExists(entry.runtimePath)) {
      problems.push(`${entry.assetId}: marked ready but ${entry.runtimePath} does not exist`);
    }
    if (entry.licenseRecordId === PROJECT_ORIGINAL_LICENSE) continue;
    const status = approvals.get(entry.licenseRecordId);
    if (status === undefined) {
      problems.push(`${entry.assetId}: no licence row with asset_id "${entry.licenseRecordId}"`);
    } else if (status !== "approved") {
      problems.push(`${entry.assetId}: licence row "${entry.licenseRecordId}" is "${status}", not "approved"`);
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

  return { registryEntries: registry.assets.length, licenceRows: approvals.size, problems };
};
