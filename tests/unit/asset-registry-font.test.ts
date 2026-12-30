import { describe, expect, it } from "vitest";
import { auditLicences } from "../../packages/assets/src/licences.js";
import { validateAgainstSchema } from "@echo/level-loader";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { loadRegistry } from "../helpers/repo.js";

/**
 * A font is a shipped runtime asset, and the registry could not name one: the
 * runtimePath pattern listed every extension the game had shipped and stopped at
 * json, and the assetId pattern forbade the hyphens a font name wants. Both are
 * widened rather than exempted, because an exemption for the licence audit would
 * let an unlicensed asset ship while a wider whitelist keeps every asset audited.
 */
describe("a font in the asset registry", () => {
  it("registers a woff2 interface asset that passes the schema", () => {
    const registry = loadRegistry();
    expect(validateAgainstSchema("assetRegistry", registry)).toEqual([]);
  });

  it("has a file on disk for every font entry it ships", () => {
    const registry = loadRegistry();
    const fonts = registry.assets.filter((entry) => entry.assetId.startsWith("ui.font."));
    expect(fonts.length).toBeGreaterThan(0);
    for (const font of fonts) {
      expect(existsSync(join(process.cwd(), font.runtimePath))).toBe(true);
    }
  });

  it("audits clean: the licence row is attached to the file it covers", () => {
    const registry = loadRegistry();
    const csv = readFileSync(join(process.cwd(), "assets", "licenses", "ASSET_LICENSES.csv"), "utf8");
    const report = auditLicences({ registry, csvText: csv, fileExists: (path) => existsSync(join(process.cwd(), path)) });
    expect(report.problems).toEqual([]);
  });
});
