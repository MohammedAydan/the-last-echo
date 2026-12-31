/**
 * Puts the Basis transcoder in the bundle, from the dependency that already
 * ships it.
 *
 * The engine decodes KTX2 through a transcoder it does not bundle:
 * `basisInitialize` takes `glueUrl` and `wasmUrl` and fetches them at runtime.
 * Serving them from the app's own files rather than a CDN is what makes a level
 * open offline, and it is also the only version whose bytes are locked - they
 * come from `@babylonjs/core`, already a dependency of this repo, so nothing is
 * fetched from the network at build time either.
 *
 * Run: node tools/build/copy-basis-transcoder.mjs [dest-dir ...]
 *
 * The destination defaults to the web build's public directory; the desktop
 * package passes its own, because the two builds have separate public
 * directories and a file in one is not in the other. Paths are resolved from
 * this script's own location, not from the working directory, so a package
 * script that runs it from a package folder still finds the store.
 */
import { copyFileSync, mkdirSync, existsSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
const destinations = process.argv.slice(2);
if (destinations.length === 0) destinations.push("packages/game-runtime/public/basis");

// pnpm keeps @babylonjs/core in the store and links it only into the package
// that depends on it, so the path is resolved rather than assumed.
const storeDir = join(repoRoot, "node_modules", ".pnpm");
if (!existsSync(storeDir)) throw new Error("copy-basis-transcoder: node_modules/.pnpm is missing; run pnpm install");
const store = readdirSync(storeDir).filter((name) => name.startsWith("@babylonjs+core@"));
if (store.length === 0) throw new Error("copy-basis-transcoder: @babylonjs/core is not installed");
const source = join(storeDir, store[0], "node_modules", "@babylonjs", "core", "assets", "Basis");

for (const destination of destinations) {
  const dest = join(repoRoot, destination);
  mkdirSync(dest, { recursive: true });
  for (const name of ["basis_transcoder.js", "basis_transcoder.wasm"]) {
    const from = join(source, name);
    if (!existsSync(from)) {
      // Loud, because a build that quietly ships no transcoder produces a bundle
      // whose KTX2 textures cannot decode, and that failure appears as a level
      // that never loads rather than as a missing file.
      throw new Error(`copy-basis-transcoder: ${from} is missing; @babylonjs/core must be installed`);
    }
    copyFileSync(from, join(dest, name));
  }
  console.log(`basis: transcoder copied to ${relative(repoRoot, dest)}`);
}
