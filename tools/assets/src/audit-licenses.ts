/**
 * Licence audit CLI. The rules live in @echo/assets so they can be tested
 * against planted bad rows; this file only reads the two files and prints.
 *
 * Run: pnpm validate:licenses
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { AssetRegistry } from "@echo/shared-contracts";
import { auditLicences } from "@echo/assets";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const REGISTRY_PATH = resolve(REPO_ROOT, "assets/manifests/asset-registry.json");
const CSV_PATH = resolve(REPO_ROOT, "assets/licenses/ASSET_LICENSES.csv");

const registry = JSON.parse(readFileSync(REGISTRY_PATH, "utf8")) as AssetRegistry;
const csvText = readFileSync(CSV_PATH, "utf8");

const report = auditLicences({
  registry,
  csvText,
  fileExists: (runtimePath) => existsSync(resolve(REPO_ROOT, runtimePath)),
});

for (const problem of report.problems) console.log(`FAIL ${problem}`);
console.log(
  `\n${report.registryEntries} registry entr(ies), ${report.licenceRows} licence row(s), ${report.problems.length} problem(s)`,
);
if (report.problems.length > 0) process.exitCode = 1;
