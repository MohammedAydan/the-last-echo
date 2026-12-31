/**
 * A drawing function that nothing calls is not a drawing function.
 *
 * Four times in one day this project shipped a function that was written,
 * tested, and never wired in: the far ground, the masonry builder, the far
 * ground tiling, and a ground macro sampler whose test outlived its caller. Each
 * one looked finished from inside its own file, and the frames were debugged as
 * if the feature existed. This is the check that would have caught all four.
 *
 * The rule is one reference from outside the declaring file and outside the
 * tests, in a statement that is not an import. A symbol that is deliberately not
 * wired yet says so in a `// UNUSED:` comment with the reason, which is a
 * decision someone made rather than a thread nobody pulled.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));
// The rule is about the renderer, but it is a repo-wide static audit, so it
// lives beside the licence audit: same package, same node types, same walk from
// the repository root. The renderer package is browser-only and cannot read a
// file at all, which is why this is not there.
const REPO = join(HERE, "..", "..", "..");
const VISUALS = join(REPO, "packages", "game-runtime", "src", "visuals");

/** Directories that are build output or other people's code. */
const SKIP = new Set(["node_modules", ".git", "dist", ".types", "reports", "build", "target", ".pnpm"]);
const SOURCE = /\.(ts|tsx|mjs|js)$/;
/** Only names that read as a build step: the rule is about drawing, not about types. */
const BUILD_EXPORT = /^export\s+(?:const|function)\s+(build[A-Za-z0-9_$]*)/gm;
/** The escape hatch. Deliberately a prefix, so it is a decision and not a shrug. */
const UNUSED = /\/\/\s*UNUSED:\s*\S/;

/**
 * Exports that are called from outside this repository.
 *
 * Empty today. It exists so the next one is a line here with a name on it,
 * rather than a loosened rule.
 */
const EXTERNAL_API: ReadonlySet<string> = new Set<string>([]);

const sources = (dir: string, found: string[] = []): string[] => {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sources(path, found);
    else if (SOURCE.test(name)) found.push(path);
  }
  return found;
};

/** Every source file in the repository that could call something. */
const allSources = (): Map<string, string> => {
  const map = new Map<string, string>();
  for (const path of sources(REPO)) map.set(path, withoutImports(readFileSync(path, "utf8")));
  return map;
};

const isTest = (path: string): boolean => path.endsWith(".test.ts") || path.endsWith(".d.ts");

/**
 * A file with its import and re-export statements removed.
 *
 * An import is not a caller. `import { buildFarGround } from "./site.js";`
 * satisfied the first version of this rule while nothing called the function, so
 * the check passed on a symbol that had no caller at all - the exact failure it
 * exists to catch, dressed as a pass. The rule is now about a reference that is
 * not a statement about where the name comes from.
 */
const IMPORT = /^[ \t]*import\b[\s\S]*?;[ \t]*$/gm;
const REEXPORT = /^[ \t]*export\s*\{[\s\S]*?\}\s*from\s*["'][^"']+["'];?/gm;
const withoutImports = (body: string): string => body.replace(IMPORT, "").replace(REEXPORT, "");

describe("every build step is called", () => {
  it("has a caller outside its own file and its own tests, or says why not", () => {
    const corpus = allSources();
    const missing: string[] = [];
    for (const file of sources(VISUALS)) {
      if (isTest(file)) continue;
      const text = corpus.get(file) ?? "";
      for (const match of text.matchAll(BUILD_EXPORT)) {
        const name = match[1] as string;
        if (EXTERNAL_API.has(name)) continue;
        const word = new RegExp(`(?<![\\w$.])${name}(?![\\w$])`);
        let calls = 0;
        for (const [other, body] of corpus) {
          if (other === file || isTest(other)) continue;
          calls += word.test(body) ? 1 : 0;
        }
        if (calls > 0) continue;
        // The comment has to sit directly above the definition it excuses.
        const lineStart = text.lastIndexOf("\n", match.index ?? 0);
        const above = text.slice(Math.max(0, lineStart - 1500), lineStart);
        if (UNUSED.test(above)) continue;
        missing.push(`${name} (${relative(REPO, file)}) - 0 callers outside its file and its tests`);
      }
    }
    expect(missing, `build steps nothing calls:\n  ${missing.join("\n  ")}`).toEqual([]);
  });
});
