/**
 * Fails when the typecheck did not actually reach every package.
 *
 * `tsc -b` builds project references in dependency order and stops at the first
 * project that fails, so every package after it is never looked at. Two more
 * things hide that: build mode is incremental, so a second run on an unchanged
 * tree prints nothing and exits 0; and a checkout whose workspace links are
 * missing fails in the first package and never reaches the last. A green
 * `tsc -b` therefore says nothing about the packages it skipped, and a check
 * that cannot fail is worse than no check at all.
 *
 * What this asks instead is what `tsc -b --dry` would still build once the real
 * build has run. A project that was reached and built is up to date and is not
 * listed. A project that was skipped because something before it failed is
 * still stale, and is.
 *
 * It also asserts that every package carrying a `tsconfig.json` is typechecked
 * somewhere: inside `tsconfig.build.json`'s project graph, or by the
 * per-package typecheck the libraries workflow runs. A package that nobody
 * typechecks fails here rather than in a release.
 *
 * Run: pnpm check:typecheck-reach   (CI runs it right after `pnpm typecheck`)
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const BUILD_CONFIG = resolve(REPO_ROOT, "tsconfig.build.json");
const LIBRARIES_WORKFLOW = resolve(REPO_ROOT, ".github/workflows/libraries.yml");
const TSC = resolve(REPO_ROOT, "node_modules/typescript/bin/tsc");

interface TsConfig {
  readonly references?: { readonly path: string }[];
}

const readConfig = (path: string): TsConfig => {
  const text = readFileSync(path, "utf8");
  // The build configs are plain JSON with comments in one place; a JSONC
  // stripper here would be a second parser to get wrong, so a comment in the
  // file is a failure the author sees immediately instead of a silent skip.
  return JSON.parse(text) as TsConfig;
};

/**
 * Every project reachable from `tsconfig.build.json` through its references,
 * as absolute tsconfig paths. This is the set `tsc -b` is supposed to build.
 */
const projectGraph = (): Set<string> => {
  const seen = new Set<string>();
  const walk = (configPath: string): void => {
    if (seen.has(configPath)) return;
    seen.add(configPath);
    if (!existsSync(configPath)) return;
    for (const reference of readConfig(configPath).references ?? []) {
      walk(resolve(dirname(configPath), reference.path, "tsconfig.json"));
    }
  };
  walk(BUILD_CONFIG);
  seen.delete(BUILD_CONFIG);
  return seen;
};

/**
 * The projects `tsc -b --dry` still wants to build, which is exactly the ones
 * the real build did not finish.
 */
const stillStale = (): string[] => {
  if (!existsSync(TSC)) {
    console.error(`typescript is not installed at ${relative(REPO_ROOT, TSC)}`);
    process.exitCode = 1;
    return [];
  }
  const output = execFileSync(process.execPath, [TSC, "-b", "tsconfig.build.json", "--dry", "--pretty", "false"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  const stale: string[] = [];
  for (const line of output.split("\n")) {
    if (!line.includes("would build") && !line.includes("would update timestamps")) continue;
    const match = /project '([^']+)'/.exec(line);
    if (match?.[1] !== undefined) stale.push(relative(REPO_ROOT, match[1]));
  }
  return stale;
};

/** Package names the libraries workflow typechecks one at a time. */
const librariesPackages = (): string[] => {
  if (!existsSync(LIBRARIES_WORKFLOW)) return [];
  const lines = readFileSync(LIBRARIES_WORKFLOW, "utf8").split("\n");
  const start = lines.findIndex((line) => line === "  ts:");
  if (start < 0) return [];
  const names: string[] = [];
  for (const line of lines.slice(start + 1)) {
    // The job ends at the next key indented to the same depth as `ts:`.
    if (/^ {2}[A-Za-z0-9_-]+:/.test(line)) break;
    const name = /^\s+- "(@echo\/[^"]+)"\s*$/.exec(line)?.[1];
    if (name !== undefined) names.push(name);
  }
  return names;
};

const packageName = (directory: string): string => {
  const path = join(directory, "package.json");
  if (!existsSync(path)) return "";
  return (JSON.parse(readFileSync(path, "utf8")) as { name?: string }).name ?? "";
};

const main = (): void => {
  const graph = projectGraph();

  // Walked separately so a package and a tool that share a name cannot shadow
  // each other.
  const directories = ["packages", "tools"].flatMap((root) =>
    readdirSync(resolve(REPO_ROOT, root)).map((entry) => resolve(REPO_ROOT, root, entry)),
  );

  const unreached = stillStale();
  const inGraph = (directory: string): boolean => graph.has(resolve(directory, "tsconfig.json"));
  const coveredElsewhere = new Set(librariesPackages());

  const unchecked: string[] = [];
  for (const directory of directories) {
    if (!existsSync(join(directory, "tsconfig.json"))) continue;
    if (inGraph(directory)) continue;
    const name = packageName(directory);
    if (name !== "" && coveredElsewhere.has(name)) continue;
    unchecked.push(`${relative(REPO_ROOT, directory)}${name === "" ? "" : ` (${name})`}`);
  }

  // Reading the libraries matrix is part of the check: an empty list would make
  // every package look unchecked, and a list that silently came back empty
  // would make the coverage half of this file vacuous.
  if (coveredElsewhere.size === 0) {
    console.error(`could not read the package list from ${relative(REPO_ROOT, LIBRARIES_WORKFLOW)}`);
    process.exitCode = 1;
    return;
  }

  console.log(
    `typecheck reach: ${String(graph.size)} projects in the build graph, ` +
      `${String(coveredElsewhere.size)} packages typechecked per package`,
  );

  let failed = false;
  if (unreached.length > 0) {
    failed = true;
    console.error("");
    console.error("the typecheck did not reach these projects - they are still stale after the build:");
    for (const project of unreached) console.error(`  ${project}`);
    console.error("A failing project stops the build, and everything after it is never typechecked.");
  }
  if (unchecked.length > 0) {
    failed = true;
    console.error("");
    console.error("these packages are typechecked nowhere in CI:");
    for (const directory of unchecked) console.error(`  ${directory}`);
    console.error("Add the package to tsconfig.build.json, or to the libraries workflow's package list.");
  }
  if (failed) process.exitCode = 1;
};

main();
