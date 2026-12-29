/**
 * Licence: every asset the runtime can load has a licence record that says it
 * may ship in a public repository.
 *
 * The repository is public, so the licence is not paperwork, it is the thing
 * that makes the build legal to publish. The failure this rule was built on is
 * real: 37 assets in the registry name a licence record the CSV does not have,
 * so nobody has checked them at all.
 */
import type { Issue, Repo, Rule } from "../types.js";

/** Names the project has accepted, with the reason each one is here. */
const ACCEPTED_LICENCES = new Map<string, string>([
  ["CC0", "public domain dedication"],
  ["CC0 1.0", "public domain dedication"],
  ["Public Domain", "public domain"],
  ["Public Domain Mark 1.0", "public domain"],
  ["Public domain (US federal)", "US federal public domain"],
  ["CC-BY 3.0", "attribution required"],
  ["CC-BY 4.0", "attribution required"],
  ["CC BY 4.0", "attribution required"],
  ["project-owned", "authored for this project"],
  ["project-original", "authored for this project"],
]);

/** Licences that need a decision rather than a rejection. */
const REVIEW_LICENCES = new Map<string, string>([
  ["CC BY-SA 4.0", "share-alike: the derivative must stay share-alike"],
  ["CC BY-SA 3.0", "share-alike: the derivative must stay share-alike"],
  ["per asset (CC0 / CC BY)", "per-asset mix: the record does not say which"],
]);

const needsAttribution = (licence: string): boolean => /^CC[- ]BY/i.test(licence);

export const licenceRule: Rule = {
  id: "licence",
  title: "every loadable asset has an approved licence record that permits redistribution",
  run(repo: Repo): readonly Issue[] {
    const issues: Issue[] = [];
    const records = new Map(repo.licenceRows.map((row) => [row.asset_id ?? "", row]));

    for (const asset of repo.registry) {
      const path = `assets/manifests/asset-registry.json#/assets/${asset.assetId}/licenseRecordId`;
      const record = records.get(asset.licenseRecordId);
      if (record === undefined) {
        issues.push({
          rule: "licence",
          severity: "error",
          path,
          message: `${asset.assetId} names licence record "${asset.licenseRecordId}", which the licence CSV does not contain`,
        });
        continue;
      }
      if (record.status !== "approved") {
        issues.push({
          rule: "licence",
          severity: "error",
          path,
          message: `${asset.assetId} uses licence record "${asset.licenseRecordId}", whose status is "${record.status}"`,
        });
      }
      const licence = record.license_name ?? "";
      if (REVIEW_LICENCES.has(licence)) {
        issues.push({
          rule: "licence",
          severity: "warning",
          path,
          message: `${asset.assetId} ships under "${licence}" (${REVIEW_LICENCES.get(licence)})`,
        });
      } else if (!ACCEPTED_LICENCES.has(licence)) {
        issues.push({
          rule: "licence",
          severity: "error",
          path,
          message: `${asset.assetId} ships under "${licence}", which is not an accepted licence name`,
        });
      }
      if (record.commercial_ok !== "yes") {
        issues.push({
          rule: "licence",
          severity: "error",
          path,
          message: `${asset.assetId} is not cleared for commercial use (commercial_ok="${record.commercial_ok}")`,
        });
      }
      if (needsAttribution(licence) && (record.attribution_text ?? "").trim().length === 0) {
        issues.push({
          rule: "licence",
          severity: "error",
          path,
          message: `${asset.assetId} ships under "${licence}" with no attribution text`,
        });
      }
      if ((record.redistribution_notes ?? "").trim().length === 0) {
        issues.push({
          rule: "licence",
          severity: "error",
          path,
          message: `${asset.assetId} has no redistribution note, and the repository is public`,
        });
      }
    }

    // A row nothing references is not shipped, but it is also the row that gets
    // copied next time: the CSV carries a pending TEMPLATE_ONLY row today.
    const referenced = new Set(repo.registry.map((asset) => asset.licenseRecordId));
    for (const row of repo.licenceRows) {
      const id = row.asset_id ?? "";
      if (referenced.has(id)) continue;
      if (row.status === "approved" && (row.asset_type ?? "") !== "example") continue;
      issues.push({
        rule: "licence",
        severity: "warning",
        path: `assets/licenses/ASSET_LICENSES.csv#${id}`,
        message: `licence row "${id}" is not referenced by the registry and its status is "${row.status}"`,
      });
    }
    return issues;
  },
};
