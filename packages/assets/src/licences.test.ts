import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { AssetRegistry } from "@echo/shared-contracts";
import { auditLicences } from "./licences.js";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const registry = JSON.parse(
  readFileSync(resolve(REPO_ROOT, "assets/manifests/asset-registry.json"), "utf8"),
) as AssetRegistry;
const csvText = readFileSync(resolve(REPO_ROOT, "assets/licenses/ASSET_LICENSES.csv"), "utf8");
const allFilesExist = (): boolean => true;

describe("auditLicences", () => {
  it("reports zero problems on the registry the game actually ships", () => {
    const report = auditLicences({ registry, csvText, fileExists: allFilesExist });
    expect(report.problems).toEqual([]);
    expect(report.registryEntries).toBeGreaterThan(0);
    expect(report.licenceRows).toBeGreaterThan(0);
  });

  it("fails a ready third-party asset whose licence row is missing", () => {
    const thirdParty = registry.assets.find((entry) => entry.status === "ready" && entry.licenseRecordId !== "project-original");
    expect(thirdParty).toBeDefined();
    const withoutRow = csvText
      .split("\n")
      .filter((line) => !line.startsWith(`${thirdParty?.licenseRecordId},`))
      .join("\n");
    const report = auditLicences({ registry, csvText: withoutRow, fileExists: allFilesExist });
    expect(report.problems.some((problem) => problem.includes("no licence row"))).toBe(true);
  });

  it("fails a row that is pending instead of approved", () => {
    const target = registry.assets.find((entry) => entry.status === "ready" && entry.licenseRecordId !== "project-original");
    expect(target).toBeDefined();
    const pattern = new RegExp(`^${target?.licenseRecordId},(.*),approved$`, "m");
    const planted = csvText.replace(pattern, `${target?.licenseRecordId},$1,pending`);
    // The fixture has to be planted before the audit can be asked about it. When
    // the CSV's shape moved - a trailing comma, a CRLF - this pattern matched
    // nothing, nothing was planted, and the failure arrived on the assertion
    // below as "expected false to be true": a message that reads as the change
    // having broken the licence audit, when the truth was that this test never
    // edited the file. A setup step that silently does nothing turns its own
    // failure into the failure of whatever it was setting up.
    expect(
      planted,
      `could not plant the fixture: ${String(pattern)} matched no row of ASSET_LICENSES.csv`,
    ).not.toBe(csvText);
    const report = auditLicences({ registry, csvText: planted, fileExists: allFilesExist });
    expect(report.problems.some((problem) => problem.includes("not \"approved\""))).toBe(true);
  });

  it("fails an approved row that no ready asset uses", () => {
    const planted = `${csvText.trimEnd()}\nGHOST_ASSET,ghost.glb,prop,nowhere,n/a,someone,CC0,n/a,2026-12-29,n/a,none,none,yes,none,agent,approved\n`;
    const report = auditLicences({ registry, csvText: planted, fileExists: allFilesExist });
    expect(report.problems.some((problem) => problem.includes("GHOST_ASSET"))).toBe(true);
  });

  it("does not treat the project-original sentinel as an orphan row", () => {
    // The sentinel records the project's own work once. No entry "uses" it,
    // because it is the absence of a third-party record rather than one.
    const withSentinel = `asset_id,filename,asset_type,source_name,source_url,creator,license_name,license_url,download_date,proof_file,modifications,attribution_text,commercial_ok,redistribution_notes,reviewer,status\nproject-original,n/a,project,original work,n/a,THE LAST ECHO,project-owned,n/a,2026-12-29,n/a,none,Original work,yes,embedded-in-game,agent,approved\n`;
    const projectOnly = { schemaVersion: 1, assets: [{ assetId: "audio.test", kind: "audio", status: "ready", runtimePath: "x.wav", licenseRecordId: "project-original" }] } as unknown as AssetRegistry;
    const report = auditLicences({ registry: projectOnly, csvText: withSentinel, fileExists: () => true });
    expect(report.problems).toEqual([]);
  });

  it("fails a ready asset whose file is missing", () => {
    const report = auditLicences({ registry, csvText, fileExists: () => false });
    expect(report.problems.some((problem) => problem.includes("does not exist"))).toBe(true);
  });
});
