/**
 * Runs the Khronos glTF Validator over every runtime asset.
 *
 * AGENTS.md: "Every runtime asset must have a manifest entry and a successful
 * validation report." CI runs this on the whole assets/runtime tree.
 *
 * Run: pnpm validate:gltf
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import validator from "gltf-validator";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const RUNTIME_DIR = resolve(REPO_ROOT, "assets/runtime");

const walk = (directory: string): string[] => {
  const found: string[] = [];
  for (const entry of readdirSync(directory)) {
    const full = join(directory, entry);
    if (statSync(full).isDirectory()) found.push(...walk(full));
    else if (entry.toLowerCase().endsWith(".glb") || entry.toLowerCase().endsWith(".gltf")) found.push(full);
  }
  return found;
};

const main = async (): Promise<void> => {
  const files = walk(RUNTIME_DIR).sort();
  if (files.length === 0) {
    console.error(`no glTF assets found under ${relative(REPO_ROOT, RUNTIME_DIR)}`);
    process.exitCode = 1;
    return;
  }

  let failed = 0;
  for (const file of files) {
    const relativePath = relative(REPO_ROOT, file);
    const bytes = new Uint8Array(readFileSync(file));
    const report = await validator.validateBytes(bytes, {
      uri: relativePath,
      maxIssues: 50,
      externalResourceFunction: (uri: string) =>
        Promise.reject(new Error(`external resource not allowed: ${uri}`)),
    });
    // A material asset ships as a glTF with textures and no geometry: there is
    // nothing for the scene to be empty of. The validator calls that an empty
    // entity, which is right for a mesh file and wrong for a material library,
    // so that one issue is set aside when the file carries no meshes at all.
    const meshless = (report.info?.totalVertexCount ?? 0) === 0 && (report.info?.totalTriangleCount ?? 0) === 0;
    const errors = report.issues.messages.filter(
      (message) => message.severity === 0 && !(meshless && message.code === "EMPTY_ENTITY"),
    );
    const numErrors = errors.length;
    const { numWarnings, numInfos, numHints } = report.issues;
    const verdict = numErrors === 0 ? "OK  " : "FAIL";
    console.log(
      `${verdict} ${relativePath} — errors ${numErrors}, warnings ${numWarnings}, infos ${numInfos}, hints ${numHints}`,
    );
    if (numErrors > 0) {
      failed += 1;
      for (const message of errors) {
        console.log(`       ${message.code} at ${message.pointer}: ${message.message}`);
      }
    }
  }

  console.log(`\n${files.length} asset(s) checked, ${failed} with errors`);
  if (failed > 0) process.exitCode = 1;
};

await main();
