/**
 * Duplicate ids in the real data, and the doctored case that proves the rule
 * has teeth. The repository is clean today, which is exactly when a rule with
 * no test stops working without anyone noticing.
 */
import { describe, expect, it } from "vitest";
import { duplicateIdsRule, loadRepo } from "../index.js";
import type { Repo } from "../types.js";

const repo = loadRepo();

describe("duplicate-ids", () => {
  it("finds no duplicate ids inside any one level in the repository as it stands", () => {
    const errors = duplicateIdsRule.run(repo).filter((issue) => issue.severity === "error");
    expect(errors).toEqual([]);
  });

  it("notes the entity id the test levels share with Giza, without failing the build", () => {
    const warnings = duplicateIdsRule.run(repo).filter((issue) => issue.severity === "warning");
    expect(warnings.map((issue) => issue.message).join("\n")).toMatch(/recorder_case_01/);
  });

  it("fails an entity id used twice, across levels", () => {
    const level = repo.levels[0]!;
    const entity = level.manifest.entities![0]!;
    const doctored: Repo = {
      ...repo,
      levels: [
        {
          path: level.path,
          manifest: { ...level.manifest, entities: [...level.manifest.entities!, { ...entity }] },
        },
        ...repo.levels.slice(1),
      ],
    };
    const issues = duplicateIdsRule.run(doctored);
    expect(issues.some((issue) => issue.message.includes(`entity id "${entity.id}" appears more than once`))).toBe(
      true,
    );
  });

  it("fails an entity that collides with a structure of the same id", () => {
    const level = repo.levels.find((candidate) => (candidate.manifest.structures ?? []).length > 0)!;
    const structure = level.manifest.structures![0]!;
    const doctored: Repo = {
      ...repo,
      levels: repo.levels.map((candidate) =>
        candidate.path !== level.path
          ? candidate
          : {
              path: candidate.path,
              manifest: {
                ...candidate.manifest,
                entities: [
                  ...(candidate.manifest.entities ?? []),
                  { id: structure.id, asset: "prop.sandbag.filled_01", position: [0, 0, 0] },
                ],
              },
            },
      ),
    };
    const issues = duplicateIdsRule.run(doctored);
    expect(issues.some((issue) => issue.message.includes("collides with a structure of the same id"))).toBe(true);
  });

  it("fails a licence record id used twice", () => {
    const row = repo.licenceRows[0]!;
    const issues = duplicateIdsRule.run({ ...repo, licenceRows: [...repo.licenceRows, { ...row }] });
    expect(issues.some((issue) => issue.message.includes("appears more than once"))).toBe(true);
  });
});
