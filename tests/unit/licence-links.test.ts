/**
 * The two things that broke by hand, checked by machine.
 *
 * Twice today a merge left the registry pointing at a licence row that no
 * longer existed, or at a runtime file that had been renamed underneath it, and
 * both times it was caught by an audit that ran after the merge rather than by
 * anything that would have stopped it. These two assertions are that audit as a
 * test, so the next hand-edit fails here first.
 */
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { REPO_ROOT } from "../helpers/repo.js";

interface RegistryEntry {
  readonly assetId: string;
  readonly status?: string;
  readonly licenseRecordId?: string;
  readonly runtimePath?: string;
}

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

const registry = JSON.parse(
  readFileSync(resolve(REPO_ROOT, "assets/manifests/asset-registry.json"), "utf8"),
) as { assets: RegistryEntry[] };

const licenceRows = parseCsv(readFileSync(resolve(REPO_ROOT, "assets/licenses/ASSET_LICENSES.csv"), "utf8"));
const licenceIds = new Set(licenceRows.slice(1).map((row) => (row[0] ?? "").trim()).filter((id) => id.length > 0));

describe("registry and licence records", () => {
  it("points every entry at a licence row that exists", () => {
    // The project's own work carries a record id the audit exempts by design:
    // there is no third-party licence to record for something we made.
    const dangling = registry.assets
      .filter((entry) => entry.licenseRecordId !== undefined)
      .filter((entry) => entry.licenseRecordId !== "project-original")
      .filter((entry) => !licenceIds.has(entry.licenseRecordId as string))
      .map((entry) => `${entry.assetId} -> ${String(entry.licenseRecordId)}`);
    expect(dangling).toEqual([]);
  });

  it("points every ready entry at a runtime file that exists", () => {
    const missing = registry.assets
      .filter((entry) => entry.status === "ready" && entry.runtimePath !== undefined)
      .filter((entry) => !existsSync(resolve(REPO_ROOT, entry.runtimePath as string)))
      .map((entry) => `${entry.assetId} -> ${String(entry.runtimePath)}`);
    expect(missing).toEqual([]);
  });
});
