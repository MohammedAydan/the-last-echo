import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { REPO_ROOT } from "../helpers/repo.js";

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

describe("credits", () => {
  const rows = parseCsv(readFileSync(resolve(REPO_ROOT, "assets/licenses/ASSET_LICENSES.csv"), "utf8"));
  const header = rows[0] ?? [];
  const column = (name: string): number => header.indexOf(name);
  const credits = readFileSync(resolve(REPO_ROOT, "docs/CREDITS.md"), "utf8");

  it("credits every asset whose licence requires attribution", () => {
    const needsCredit = rows.slice(1).filter((row) => /CC-?BY/i.test(row[column("license_name")] ?? ""));
    expect(needsCredit.length).toBeGreaterThan(0);
    for (const row of needsCredit) {
      const assetId = row[column("asset_id")] ?? "";
      const creator = row[column("creator")] ?? "";
      expect(credits, `${assetId} needs a credit entry`).toContain(assetId);
      expect(credits, `${creator} must be named for ${assetId}`).toContain(creator);
      expect(credits, `${assetId} needs its licence URL`).toContain("creativecommons.org/licenses/by");
    }
  });

  it("does not pretend a CC0 asset needs credit", () => {
    const cc0 = rows.slice(1).filter((row) => /^CC0/i.test(row[column("license_name")] ?? ""));
    expect(cc0.length).toBeGreaterThan(0);
    for (const row of cc0) {
      const assetId = row[column("asset_id")] ?? "";
      expect(credits).not.toContain(`Used in: \`${assetId}\``);
    }
  });
});
