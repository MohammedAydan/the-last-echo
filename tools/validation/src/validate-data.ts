/**
 * Validates every level manifest and dialogue document in the repository
 * against the contract schemas and their semantic rules.
 *
 * Run: pnpm validate:data   (CI runs the same command)
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { AssetId, AssetRegistry, ContractIssue } from "@echo/shared-contracts";
import { loadLevel, validateAgainstSchema } from "@echo/level-loader";
import { validateDialogueDocument } from "@echo/narrative";
import { knownStoryTriggerIds } from "@echo/narrative";
import { createDefaultInteractions } from "@echo/gameplay";
import { generatedAssetIds } from "@echo/masonry";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const LEVELS_DIR = resolve(REPO_ROOT, "levels");
const REGISTRY_PATH = resolve(REPO_ROOT, "assets/manifests/asset-registry.json");

const walk = (directory: string, suffix: string): string[] => {
  const found: string[] = [];
  for (const entry of readdirSync(directory)) {
    const full = join(directory, entry);
    if (statSync(full).isDirectory()) found.push(...walk(full, suffix));
    else if (entry.endsWith(suffix)) found.push(full);
  }
  return found.sort();
};

const formatIssue = (issue: ContractIssue): string =>
  `${issue.path === "" ? "<root>" : issue.path} [${issue.code}] ${issue.message}`;

const main = (): void => {
  const registry = JSON.parse(readFileSync(REGISTRY_PATH, "utf8")) as AssetRegistry;
  const registryIssues = validateAgainstSchema("assetRegistry", registry);
  if (registryIssues.length > 0) {
    console.error("asset registry is invalid:");
    for (const problem of registryIssues) console.error(`  ${formatIssue(problem)}`);
    process.exitCode = 1;
    return;
  }

  const interactions = createDefaultInteractions();
  let failures = 0;
  let warnings = 0;

  const levelFiles = walk(LEVELS_DIR, ".level.json");
  for (const file of levelFiles) {
    const display = relative(REPO_ROOT, file);
    const raw = JSON.parse(readFileSync(file, "utf8")) as unknown;
    const result = loadLevel(raw, {
      registry,
      // The same set the runtime passes: a kit piece has no registry entry.
      generatedAssets: generatedAssetIds() as readonly AssetId[],
      knownStoryTriggers: knownStoryTriggerIds,
      knownInteractions: interactions.ids(),
    });
    if (!result.ok) {
      failures += 1;
      console.error(`FAIL ${display}`);
      for (const problem of result.error) console.error(`  ${formatIssue(problem)}`);
      continue;
    }
    warnings += result.value.warnings.length;
    console.log(
      `OK   ${display} — ${result.value.level.entities.length} entities, ${result.value.level.manifest.storyTriggers.length} triggers, ${result.value.warnings.length} warning(s)`,
    );
    for (const warning of result.value.warnings) console.log(`     warn: ${formatIssue(warning)}`);
  }

  const dialogueFiles = walk(LEVELS_DIR, ".dialogue.json");
  for (const file of dialogueFiles) {
    const display = relative(REPO_ROOT, file);
    const raw = JSON.parse(readFileSync(file, "utf8")) as unknown;
    const result = validateDialogueDocument(raw);
    if (!result.ok) {
      failures += 1;
      console.error(`FAIL ${display}`);
      for (const problem of result.error) console.error(`  ${formatIssue(problem)}`);
      continue;
    }
    console.log(`OK   ${display} — ${result.value.lines.length} lines`);
  }

  const total = levelFiles.length + dialogueFiles.length;
  console.log(
    `\n${total} document(s) checked (${levelFiles.length} level, ${dialogueFiles.length} dialogue), ${failures} failing, ${warnings} warning(s)`,
  );
  if (failures > 0) process.exitCode = 1;
};

main();
