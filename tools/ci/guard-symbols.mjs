#!/usr/bin/env node
/**
 * Fail a pull request when a symbol that exists on the merge base has gone
 * missing from the head.
 *
 * Why this exists: a merge can silently revert work. If a branch forked before a
 * fix landed and the merge takes that branch's copy of a file wholesale, the fix
 * disappears, the diff looks like an ordinary merge and every check stays green.
 * That is how the sky dither was lost on 2026-12-30. See symbols.txt.
 *
 * The rule is deliberately narrow: a symbol that is absent now but was never on
 * the merge base has simply not landed yet, which is normal on a branch that is
 * about to add it, so it is not a failure. Only a symbol that was on the base and
 * is gone from the head fails.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const read = (args) => {
  try {
    return execFileSync("git", args, { encoding: "utf8" }).trim();
  } catch {
    return "";
  }
};

const has = (ref, symbol, path) => {
  try {
    const out = execFileSync("git", ["grep", "-c", "-F", symbol, ref, "--", path], { encoding: "utf8" });
    return out.trim().split("\n").some((line) => Number(line.split(":").pop()) > 0);
  } catch {
    return false;
  }
};

const base = process.env.SYMBOL_GUARD_BASE ?? "origin/main";
const head = process.env.SYMBOL_GUARD_HEAD ?? "HEAD";

if (read(["rev-parse", "--verify", base]) === "") {
  console.error(`symbol guard: cannot resolve ${base}; nothing to compare against`);
  process.exit(0);
}
const mergeBase = read(["merge-base", base, head]) || base;

const entries = readFileSync(new URL("./symbols.txt", import.meta.url), "utf8")
  .split("\n")
  .map((line) => line.trim())
  .filter((line) => line.length > 0 && !line.startsWith("#"))
  .map((line) => {
    const [symbol, path, ...why] = line.split("\t");
    return { symbol, path, why: why.join(" ").trim() };
  });

const failures = [];
for (const entry of entries) {
  if (has(head, entry.symbol, entry.path)) continue;
  if (!has(mergeBase, entry.symbol, entry.path)) continue;
  failures.push(entry);
}

if (failures.length > 0) {
  console.error("symbol guard: a symbol on the merge base is missing from this branch.");
  console.error("A merge can revert a fix without touching the diff. Check whether this branch took an older copy of the file.");
  for (const failure of failures) {
    console.error(`  ${failure.symbol}  in ${failure.path}`);
    console.error(`    ${failure.why}`);
  }
  process.exit(1);
}

console.log(`symbol guard: ${entries.length} symbols present or not yet landed on the base.`);
