/**
 * Bakes the generated surfaces to PNG, and checks that the files still match
 * the code that made them.
 *
 * The library builds twelve surfaces at boot: the height field, the colour map,
 * the normal map, the gloss map, for each. On the owner's rig that is 35.4 of a
 * 46 second boot, and none of it changes between boots - the fields are pure
 * functions of a hash. Generating them every start is repeated work.
 *
 * So they are written once, here, and the runtime loads the files. The risk
 * that buys is a baked file that is not what the code would have produced,
 * which would make the PNG a second source of truth and the code a decoration.
 * Two things hold that shut: this script writes the manifest with a sha256 per
 * map, and `--check` regenerates every map in memory and fails if any hash
 * moved. A surface parameter changed without running `pnpm assets:surfaces` is
 * a red build, not a quiet drift.
 *
 * PNG, losslessly: the maps are already 8-bit RGBA, so a lossless container
 * round-trips byte for byte and the comparison is exact. Compressing them would
 * mean a tolerance, and a tolerance is where the two sources of truth start.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { SURFACE_SPECS, surfacePixels, type SurfacePixels } from "../src/visuals/materials.js";

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = join(HERE, "..", "..", "..");
/** Where the runtime expects them, and where the loader looks. */
export const SURFACE_DIR = join(REPO_ROOT, "assets", "runtime", "textures", "surfaces");
export const MANIFEST = join(SURFACE_DIR, "manifest.json");

export interface SurfaceFile {
  readonly file: string;
  readonly bytes: number;
  readonly sha256: string;
}

export interface SurfaceEntry {
  readonly size: number;
  readonly glossSize: number;
  readonly files: Record<"colour" | "normal" | "gloss", SurfaceFile>;
}

export type SurfaceManifest = Record<string, SurfaceEntry>;

const MAPS = ["colour", "normal", "gloss"] as const;

const sha = (buffer: Buffer): string => createHash("sha256").update(buffer).digest("hex");

/** One map as PNG bytes. Raw RGBA in, lossless out: no colour profile, no palette. */
export const encode = async (pixels: Uint8ClampedArray, size: number): Promise<Buffer> =>
  sharp(Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength), { raw: { width: size, height: size, channels: 4 } })
    .png({ compressionLevel: 9 })
    .toBuffer();

/** Every surface's every map, in memory. What the runtime would have built. */
export const buildAll = async (): Promise<Map<string, { maps: SurfacePixels; pngs: Record<string, Buffer> }>> => {
  const built = new Map<string, { maps: SurfacePixels; pngs: Record<string, Buffer> }>();
  for (const [key, entry] of Object.entries(SURFACE_SPECS)) {
    const maps = surfacePixels(entry.spec, entry.roughness);
    const pngs: Record<string, Buffer> = {};
    pngs.colour = await encode(maps.colour, maps.size);
    pngs.normal = await encode(maps.normal, maps.size);
    pngs.gloss = await encode(maps.gloss, maps.glossSize);
    built.set(key, { maps, pngs });
  }
  return built;
};

const manifestOf = (built: Awaited<ReturnType<typeof buildAll>>): SurfaceManifest => {
  const manifest: SurfaceManifest = {};
  for (const [key, { maps, pngs }] of built) {
    const files = {} as Record<"colour" | "normal" | "gloss", SurfaceFile>;
    for (const map of MAPS) {
      const buffer = pngs[map] as Buffer;
      files[map] = { file: `${key}-${map}.png`, bytes: buffer.byteLength, sha256: sha(buffer) };
    }
    manifest[key] = { size: maps.size, glossSize: maps.glossSize, files };
  }
  return manifest;
};

/** What is on disk, or null when nothing has been baked yet. */
export const readManifest = (): SurfaceManifest | null => {
  if (!existsSync(MANIFEST)) return null;
  return JSON.parse(readFileSync(MANIFEST, "utf8")) as SurfaceManifest;
};

export interface CheckResult {
  readonly ok: boolean;
  readonly missing: string[];
  readonly stale: string[];
  readonly totalBytes: number;
}

/**
 * Regenerate in memory and compare with what is on disk.
 *
 * Missing files, a missing manifest, a hash that moved, a surface in the code
 * that is not in the manifest, a surface in the manifest that the code no
 * longer has: all of them are failures. A file that is byte-identical is the
 * only pass.
 */
export const check = async (): Promise<CheckResult> => {
  const built = await buildAll();
  const manifest = manifestOf(built);
  const onDisk = readManifest();
  const missing: string[] = [];
  const stale: string[] = [];
  let totalBytes = 0;
  if (onDisk === null) missing.push("manifest.json");
  for (const [key, entry] of Object.entries(manifest)) {
    totalBytes += MAPS.reduce((sum, map) => sum + entry.files[map].bytes, 0);
    const disk = onDisk?.[key];
    if (disk === undefined) {
      missing.push(`${key} (not in the manifest)`);
      continue;
    }
    for (const map of MAPS) {
      const file = join(SURFACE_DIR, entry.files[map].file);
      if (!existsSync(file)) {
        missing.push(relative(REPO_ROOT, file));
        continue;
      }
      if (sha(readFileSync(file)) !== entry.files[map].sha256) stale.push(relative(REPO_ROOT, file));
    }
  }
  for (const key of Object.keys(onDisk ?? {})) {
    if (!(key in manifest)) stale.push(`${key} (in the manifest, not in the code)`);
  }
  return { ok: missing.length === 0 && stale.length === 0, missing, stale, totalBytes };
};

/** Where the loader imports the maps from, relative to this module. */
export const GENERATED = join(REPO_ROOT, "packages", "game-runtime", "src", "visuals", "surfaces.generated.ts");

/**
 * The module the runtime imports the maps through.
 *
 * A fixed path such as `/assets/runtime/textures/surfaces/...` is only correct
 * if that directory is served as a static root, which is true in neither the dev
 * server nor the desktop bundle. `import ... ?url` is the form Vite rewrites at
 * build time, so the URL is whatever the bundler actually emitted - the one path
 * that cannot be wrong.
 */
const generatedModule = (manifest: SurfaceManifest): string => {
  const keys = Object.keys(manifest).sort();
  const lines: string[] = [
    "/**",
    " * Generated by `pnpm assets:surfaces`. Do not edit.",
    " *",
    " * The loader imports every baked map through this file so the bundler decides",
    " * the URL. `pnpm assets:surfaces --check` fails the build if these files stop",
    " * matching the code that generated them, so this list cannot drift silently.",
    " */",
  ];
  for (const key of keys) {
    for (const map of MAPS) {
      const identifier = `${key}_${map}`;
      lines.push(`import ${identifier} from "../../../../assets/runtime/textures/surfaces/${key}-${map}.png?url";`);
    }
  }
  lines.push("", "/** One URL per baked map, keyed as `SURFACE_SPECS` keys them. */");
  lines.push("export const SURFACE_URLS: Record<string, Record<\"colour\" | \"normal\" | \"gloss\", string>> = {");
  for (const key of keys) {
    lines.push(`  ${key}: { colour: ${key}_colour, normal: ${key}_normal, gloss: ${key}_gloss },`);
  }
  lines.push("};", "");
  return lines.join("\n");
};

const main = async (): Promise<void> => {
  const checkOnly = process.argv.includes("--check");
  if (checkOnly) {
    const result = await check();
    const megabytes = (result.totalBytes / 1048576).toFixed(2);
    if (!result.ok) {
      console.error(`baked surfaces are out of date (${megabytes} MB in the manifest)`);
      for (const item of result.missing) console.error(`  missing: ${item}`);
      for (const item of result.stale) console.error(`  stale:   ${item}`);
      console.error("run `pnpm assets:surfaces` and commit the files");
      process.exitCode = 1;
      return;
    }
    console.log(`baked surfaces match the code: ${Object.keys(SURFACE_SPECS).length} surfaces, ${megabytes} MB`);
    return;
  }
  const built = await buildAll();
  const manifest = manifestOf(built);
  mkdirSync(SURFACE_DIR, { recursive: true });
  let totalBytes = 0;
  for (const [key, { pngs }] of built) {
    for (const map of MAPS) {
      const buffer = pngs[map] as Buffer;
      writeFileSync(join(SURFACE_DIR, `${key}-${map}.png`), buffer);
      totalBytes += buffer.byteLength;
    }
  }
  writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
  writeFileSync(GENERATED, generatedModule(manifest));
  console.log(`wrote ${built.size} surfaces, ${MAPS.length} maps each, ${(totalBytes / 1048576).toFixed(2)} MB, to ${relative(REPO_ROOT, SURFACE_DIR)}`);
};

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  await main();
}
