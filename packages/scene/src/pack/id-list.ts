/**
 * The two id lists in a level: `storyTriggers` and `assetPack`.
 *
 * Both are `uniqueItems` arrays of strings in the contract, so they are sets and
 * their order carries no meaning today. They share one implementation because they
 * share one rule; two copies would be two places to forget.
 *
 * They are sorted rather than left in authoring order. Inserting a trigger in the
 * middle of a level then changes one line of the baked file instead of renumbering
 * the rest — and if a consumer ever needs order to mean something, it needs a
 * different field, not this one.
 *
 * The bake does not check for duplicates: the schema forbids them and validation
 * runs before the bake. Re-checking would be a second opinion on a question that
 * already has an answer.
 */
import { err, issue, joinPath, ok, type ContractIssue, type Result } from "@echo/shared-contracts";

export const packIdList = (
  name: string,
  raw: unknown,
): Result<readonly string[], readonly ContractIssue[]> => {
  if (raw === undefined) return ok([]);
  if (!Array.isArray(raw)) {
    return err([issue(name, "bake.bad-id-list", `${name} must be an array when present`)]);
  }

  const issues: ContractIssue[] = [];
  const ids: string[] = [];

  raw.forEach((entry, index) => {
    if (typeof entry !== "string" || entry.length === 0) {
      issues.push(issue(joinPath(name, index), "bake.bad-id", "an entry must be a non-empty string"));
      return;
    }
    ids.push(entry);
  });

  if (issues.length > 0) return err(issues);
  return ok(ids.sort());
};
