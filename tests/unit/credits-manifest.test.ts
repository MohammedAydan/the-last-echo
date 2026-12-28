/**
 * The credits screen is a release gate, so what it renders is checked here.
 *
 * `pnpm credits:build` generates `assets/manifests/credits.json` from the
 * library index (and from the licence CSV for anything the index does not
 * cover). These tests fail when the manifest is stale: an asset that requires
 * attribution but is missing from it, an asset a level places that the credits
 * do not know about, or a share-alike asset mixed into the plain attribution
 * list where the different term would be lost.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { REPO_ROOT } from "../helpers/repo.js";

interface CreditEntry {
  readonly assetId: string;
  readonly creator: string;
  readonly licence: string;
  readonly licenceUrl: string;
}

interface CreditsManifest {
  readonly generatedFrom: string;
  readonly attribution: readonly CreditEntry[];
  readonly shareAlike: readonly CreditEntry[];
  readonly original: readonly CreditEntry[];
  readonly publicDomain: readonly CreditEntry[];
}

const manifest = JSON.parse(
  readFileSync(resolve(REPO_ROOT, "assets/manifests/credits.json"), "utf8"),
) as CreditsManifest;

const index = JSON.parse(
  readFileSync(resolve(REPO_ROOT, "assets/manifests/asset-index.json"), "utf8"),
) as { entries: { assetId: string; licence?: string; attributionRequired?: boolean; owner?: string }[] };

const all = [...manifest.attribution, ...manifest.shareAlike, ...manifest.original, ...manifest.publicDomain];

describe("credits manifest", () => {
  it("is generated from the library index, not written by hand", () => {
    expect(manifest.generatedFrom).toBe("assets/manifests/asset-index.json");
  });

  it("credits every index asset whose licence requires it, with its creator and licence link", () => {
    const missing = index.entries
      .filter((entry) => entry.attributionRequired === true || /CC[ -]?BY/i.test(entry.licence ?? ""))
      .filter((entry) => !all.some((credit) => credit.assetId === entry.assetId))
      .map((entry) => entry.assetId);
    expect(missing).toEqual([]);
    for (const credit of [...manifest.attribution, ...manifest.shareAlike]) {
      expect(credit.creator.length, `${credit.assetId} needs a creator`).toBeGreaterThan(0);
      expect(credit.licenceUrl.length, `${credit.assetId} needs a licence URL`).toBeGreaterThan(0);
    }
  });

  it("does not quietly grow the list of assets with an unresolved licence", () => {
    // Seven Sketchfab models carry "per asset (CC0 / CC BY)" instead of the
    // licence that actually applies, so nobody reading the screen learns which
    // term they are under. The CSV supplement repeats four of them under their
    // SKF_* ids (over-crediting is safe, under-crediting is not), so eleven
    // lines are ambiguous for seven models. That is the library's data to
    // resolve; this fails if another model arrives while it is unresolved.
    const ambiguous = all.filter((credit) => /per asset/i.test(credit.licence)).map((credit) => credit.assetId);
    expect(ambiguous.length).toBeLessThanOrEqual(11);
  });

  it("keeps share-alike material in its own section", () => {
    const misplaced = manifest.attribution.filter((credit) => /BY-SA/i.test(credit.licence));
    expect(misplaced.map((credit) => credit.assetId)).toEqual([]);
    const wrongSection = manifest.shareAlike.filter((credit) => !/BY-SA/i.test(credit.licence));
    expect(wrongSection.map((credit) => credit.assetId)).toEqual([]);
  });

  it("lists every asset the levels place", () => {
    const ids = new Set(all.map((credit) => credit.assetId));
    const used = readFileSync(resolve(REPO_ROOT, "levels/giza/GIZA_FIELD_BASE.level.json"), "utf8");
    const level = JSON.parse(used) as { entities: { asset?: string | { assetId?: string } }[] };
    const placed = level.entities
      .map((entity) => (typeof entity.asset === "string" ? entity.asset : entity.asset?.assetId))
      .filter((id): id is string => typeof id === "string");
    const unknown = [...new Set(placed)].filter((id) => !ids.has(id));
    expect(unknown).toEqual([]);
  });
});
