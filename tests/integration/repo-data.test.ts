import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { loadLevel } from "@echo/level-loader";
import { knownStoryTriggerIds, validateDialogueDocument } from "@echo/narrative";
import { createDefaultInteractions } from "@echo/gameplay";
import { REPO_ROOT, loadRegistry } from "../helpers/repo.js";

const walk = (directory: string, suffix: string): string[] => {
  const found: string[] = [];
  for (const entry of readdirSync(directory)) {
    const full = join(directory, entry);
    if (statSync(full).isDirectory()) found.push(...walk(full, suffix));
    else if (entry.endsWith(suffix)) found.push(full);
  }
  return found;
};

describe("repository data", () => {
  it("every level manifest in levels/ validates", () => {
    const files = walk(resolve(REPO_ROOT, "levels"), ".level.json");
    expect(files.length).toBeGreaterThan(0);
    const interactions = createDefaultInteractions();
    for (const file of files) {
      const raw = JSON.parse(readFileSync(file, "utf8")) as unknown;
      const result = loadLevel(raw, {
        registry: loadRegistry(),
        knownStoryTriggers: knownStoryTriggerIds,
        knownInteractions: interactions.ids(),
      });
      if (!result.ok) {
        throw new Error(`${file}: ${result.error.map((problem) => `${problem.path} ${problem.message}`).join("; ")}`);
      }
    }
  });

  it("every dialogue document in levels/ validates", () => {
    const files = walk(resolve(REPO_ROOT, "levels"), ".dialogue.json");
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const raw = JSON.parse(readFileSync(file, "utf8")) as unknown;
      const result = validateDialogueDocument(raw);
      if (!result.ok) {
        throw new Error(`${file}: ${result.error.map((problem) => `${problem.path} ${problem.message}`).join("; ")}`);
      }
    }
  });
});
