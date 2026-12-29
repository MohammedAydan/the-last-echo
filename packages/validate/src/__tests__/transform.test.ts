/**
 * The transform rule, and why it exists: nothing else in the repository notices
 * a scale that removes an entity from the world.
 *
 * The data is clean today, so the failure is proved by doctoring it, the same
 * way duplicate ids and material-on-surface are proved.
 */
import { describe, expect, it } from "vitest";
import { loadRepo, transformRule } from "../index.js";
import type { Repo } from "../types.js";

const repo = loadRepo();

const withScale = (scale: number): Repo => {
  const level = repo.levels[0]!;
  const entity = level.manifest.entities![0]!;
  return {
    ...repo,
    levels: repo.levels.map((candidate) =>
      candidate.path !== level.path
        ? candidate
        : {
            path: candidate.path,
            manifest: {
              ...candidate.manifest,
              entities: [{ ...entity, scale }, ...candidate.manifest.entities!.slice(1)],
            },
          },
    ),
  };
};

describe("transform", () => {
  it("passes the repository's own level data", () => {
    expect(transformRule.run(repo)).toEqual([]);
  });

  it("fails a zero scale, which removes the prop without an error", () => {
    const issues = transformRule.run(withScale(0));
    expect(issues.some((issue) => issue.message.includes("makes the prop vanish or draw inside out"))).toBe(true);
  });

  it("fails a negative scale, which draws the prop inside out", () => {
    const issues = transformRule.run(withScale(-1));
    expect(issues[0]?.severity).toBe("error");
    expect(issues[0]?.message).toContain("scale -1");
  });

  it("warns on a scale far from the authored size", () => {
    const issues = transformRule.run(withScale(12));
    expect(issues[0]?.severity).toBe("warning");
    expect(issues[0]?.message).toContain("units mistake");
  });
});
