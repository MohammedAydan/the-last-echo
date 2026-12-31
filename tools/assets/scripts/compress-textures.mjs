// Convert every texture inside the runtime GLBs to KTX2 / Basis Universal.
//
// Why: 1,046 images ship as PNG and JPEG, which are decompressed into VRAM at
// load. That is the double cost - the installer is 242 MB and the decoded set is
// 2,314 MB on a device with 1,982 MB, which is why the Giza level runs out of
// memory. A KTX2 texture stays compressed in GPU memory and is transcoded to the
// platform's own format at load.
//
// Two encoders, chosen per map type, because they fail in different places:
//
//   UASTC  - normal maps and anything with alpha. ETC1S smooths exactly the
//            relief a normal map exists to carry, and smears alpha edges.
//   ETC1S  - base colour, emissive, occlusion/roughness/metallic. These carry
//            broad colour and smooth channels, where ETC1S's error is invisible
//            and its size is a third of UASTC's.
//
// The slot is what decides, not the file name: a texture bound to a material's
// normalTexture is a normal map whatever it is called.
//
//   node tools/assets/scripts/compress-textures.mjs --check
//   node tools/assets/scripts/compress-textures.mjs [--only <substring>]
//
// `--check` reports what each folder would cost and changes nothing.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import sharp from "sharp";

const REPO_ROOT = resolve(import.meta.dirname, "../../..");
/** The glTF Transform CLI, run through node: the .bin shim is not executable here. */
const RUNTIME = resolve(REPO_ROOT, "assets/runtime");
const CLOTH_SLOTS = new Set(["normalTexture", "occlusionTexture"]);

const args = process.argv.slice(2);
const check = args.includes("--check");
const only = args.find((argument) => argument.startsWith("--only="))?.slice("--only=".length);

// The encoder is a separate download, and gltf-transform answers a missing one
// with "converted 0 textures" - the same line a pattern that matched nothing
// prints. Check before touching a file, so a missing encoder reads as itself.
const encoderPath = (() => {
  const dirs = [process.env.KTX_BIN, ...(process.env.PATH ?? "").split(":")].filter(Boolean);
  for (const dir of dirs) {
    const candidate = join(dir, "toktx");
    if (existsSync(candidate)) return candidate;
  }
  return null;
})();
if (encoderPath === null) {
  console.error(
    "compress-textures: no toktx on PATH. KTX-Software provides it; set KTX_BIN to its bin directory " +
      "or put that directory on PATH. Without it every pass reports 0 textures converted and no file changes.",
  );
  process.exit(1);
}

const walk = (directory) => {
  const found = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = join(directory, entry.name);
    if (entry.isDirectory()) found.push(...walk(full));
    else if (entry.name.endsWith(".glb")) found.push(full);
  }
  return found.sort();
};

/** Which slots bind each texture, so the encoder can be chosen by use. */
const slotsOf = (doc) => {
  const slots = new Map();
  for (const material of doc.getRoot().listMaterials()) {
    const bindings = [
      ["baseColorTexture", material.getBaseColorTexture()],
      ["emissiveTexture", material.getEmissiveTexture()],
      ["metallicRoughnessTexture", material.getMetallicRoughnessTexture()],
      ["occlusionTexture", material.getOcclusionTexture()],
      ["normalTexture", material.getNormalTexture()],
    ];
    for (const [name, texture] of bindings) {
      if (texture === null) continue;
      const list = slots.get(texture) ?? [];
      list.push(name);
      slots.set(texture, list);
    }
  }
  return slots;
};

const hasAlpha = async (bytes) => {
  try {
    const metadata = await sharp(Buffer.from(bytes)).metadata();
    return metadata.hasAlpha === true;
  } catch {
    return false;
  }
};

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const folders = new Map();
const record = (folder, before, after, images, uastc, etc1s) => {
  const entry = folders.get(folder) ?? { files: 0, before: 0, after: 0, images: 0, uastc: 0, etc1s: 0 };
  entry.files += 1;
  entry.before += before;
  entry.after += after;
  entry.images += images;
  entry.uastc += uastc;
  entry.etc1s += etc1s;
  folders.set(folder, entry);
};

const files = walk(RUNTIME).filter((file) => only === undefined || file.includes(only));
let converted = 0;
let failed = 0;

for (const file of files) {
  const bytes = readFileSync(file);
  const doc = await io.read(file);
  // Already converted: a run that was interrupted picks up where it stopped
  // instead of re-encoding the files it finished.
  if (doc.getRoot().listExtensionsUsed().some((extension) => extension.extensionName === "KHR_texture_basisu")) {
    continue;
  }
  const slots = slotsOf(doc);
  const textures = doc.getRoot().listTextures();
  if (textures.length === 0) continue;

  // Name each texture by the encoder it needs, so the CLI's --pattern can pick
  // them apart in two passes. A texture bound to no material is left alone: it
  // is not drawn, and converting it would spend time on bytes nothing reads.
  let uastc = 0;
  let etc1s = 0;
  for (const [index, texture] of textures.entries()) {
    const bound = slots.get(texture) ?? [];
    if (bound.length === 0) {
      texture.setName(`unused-${index}`);
      continue;
    }
    // A tier is only ever seen from a distance. At LOD1 and beyond the relief a
    // normal map carries falls below a pixel, so UASTC buys nothing there and
    // costs about three times the bytes. LOD0 is the base mesh in props/, the
    // one the player walks up to, and keeps UASTC. Alpha always keeps it: ETC1S
    // smears a cut edge whatever the distance.
    const isTier = /\/lod\/[^/]+_l[1-9]\d*\.glb$/.test(file);
    const needsQuality =
      (await hasAlpha(texture.getImage() ?? new Uint8Array())) ||
      (!isTier && bound.some((slot) => CLOTH_SLOTS.has(slot)));
    texture.setName(`${needsQuality ? "uastc" : "etc1s"}-${index}`);
    if (needsQuality) uastc += 1;
    else etc1s += 1;
  }

  const folder = relative(RUNTIME, dirname(file));
  if (check) {
    record(folder, bytes.length, bytes.length, textures.length, uastc, etc1s);
    continue;
  }

  const work = mkdtempSync(join(tmpdir(), "ktx-"));
  try {
    const named = join(work, "named.glb");
    const uastcOut = join(work, "uastc.glb");
    const final = join(work, "final.glb");
    await io.write(named, doc);
    const run = (command, input, output, pattern, extra) => {
      // Through npx: the package's .bin shim is not executable on this mount,
      // and the CLI's entry module exits silently when it is run by path.
      try {
        execFileSync("npx", ["gltf-transform", command, input, output, "--pattern", pattern, "--jobs", "4", ...extra], {
          stdio: "pipe",
          env: { ...process.env, PATH: `${process.env.KTX_BIN ?? ""}:${process.env.PATH ?? ""}` },
        });
      } catch (error) {
        // execFileSync's message is the command line only. The encoder's own
        // words are on stderr, and they are the whole diagnosis.
        const detail = [String(error.stderr ?? ""), String(error.stdout ?? "")]
          .join("\n")
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean)
          .slice(-3)
          .join(" | ");
        throw new Error(`${command} pass failed (pattern ${pattern}): ${detail || error.message}`);
      }
    };
    // The CLI matches a texture by its URI or its name, and the name has to be
    // in the written file, not only in this process. Read it back and say what
    // is in there: a pattern that matches nothing converts nothing and leaves a
    // PNG in place of a KTX2.
    const written = await io.read(named);
    const names = written.getRoot().listTextures().map((texture) => texture.getName() ?? "");
    const namedUastc = names.filter((name) => name.startsWith("uastc-")).length;
    const namedEtc1s = names.filter((name) => name.startsWith("etc1s-")).length;
    if (namedUastc !== uastc || namedEtc1s !== etc1s) {
      throw new Error(
        `names did not reach the written GLB: expected ${uastc} uastc-* and ${etc1s} etc1s-*, ` +
          `found ${namedUastc} and ${namedEtc1s} in [${names.join(", ")}]`,
      );
    }
    if (uastc > 0) run("uastc", named, uastcOut, "uastc-*", ["--level", "2", "--rdo", "--rdo-lambda", "4"]);
    else execFileSync("cp", [named, uastcOut]);
    if (etc1s > 0) run("etc1s", uastcOut, final, "etc1s-*", ["--quality", "192", "--compression", "2", "--rdo"]);
    else execFileSync("cp", [uastcOut, final]);
    // Count what actually came out. "converted 0 textures" and a clean run look
    // the same in the CLI's summary, so the file decides.
    const encoded = (await io.read(final)).getRoot().listTextures().filter((texture) => texture.getMimeType() === "image/ktx2").length;
    if (encoded !== uastc + etc1s) {
      throw new Error(`expected ${uastc + etc1s} KTX2 textures in the output, found ${encoded}`);
    }
    writeFileSync(file, readFileSync(final));
    record(folder, bytes.length, statSync(file).size, textures.length, uastc, etc1s);
    converted += 1;
    console.log(
      `ok   ${relative(REPO_ROOT, file)}  ${(bytes.length / 1024).toFixed(0)} -> ${(statSync(file).size / 1024).toFixed(0)} KB  ` +
        `(${uastc} uastc, ${etc1s} etc1s) [${names.join(", ")}]`,
    );
  } catch (error) {
    failed += 1;
    console.error(`FAIL ${relative(REPO_ROOT, file)}: ${String(error).slice(0, 200)}`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

const total = [...folders.values()].reduce((sum, entry) => sum + entry.before, 0);
const totalAfter = [...folders.values()].reduce((sum, entry) => sum + entry.after, 0);
const images = [...folders.values()].reduce((sum, entry) => sum + entry.images, 0);
const uastcCount = [...folders.values()].reduce((sum, entry) => sum + entry.uastc, 0);
const etc1sCount = [...folders.values()].reduce((sum, entry) => sum + entry.etc1s, 0);
console.log(`\n${check ? "would convert" : "converted"} ${images} textures in ${files.length} files: ` +
  `${uastcCount} UASTC (normal, alpha), ${etc1sCount} ETC1S`);
console.log("folder".padEnd(28), "files".padStart(6), "before".padStart(10), "after".padStart(10), "saving".padStart(8));
for (const [folder, entry] of [...folders].sort((a, b) => b[1].before - a[1].before)) {
  const saving = entry.before === 0 ? 0 : 100 - (entry.after / entry.before) * 100;
  console.log(
    folder.padEnd(28),
    String(entry.files).padStart(6),
    `${(entry.before / 1048576).toFixed(1)} MB`.padStart(10),
    `${(entry.after / 1048576).toFixed(1)} MB`.padStart(10),
    `${saving.toFixed(0)}%`.padStart(8)
  );
}
console.log(
  "total".padEnd(28),
  String(files.length).padStart(6),
  `${(total / 1048576).toFixed(1)} MB`.padStart(10),
  `${(totalAfter / 1048576).toFixed(1)} MB`.padStart(10),
  `${(100 - (totalAfter / Math.max(total, 1)) * 100).toFixed(0)}%`.padStart(8)
);
if (failed > 0) {
  console.error(`\n${failed} file(s) failed`);
  process.exit(1);
}
