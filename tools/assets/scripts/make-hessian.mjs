// Hessian (burlap) for the sandbags, generated instead of downloaded.
//
// ambientCG's API returns nothing for burlap/hessian and the library has no sack
// cloth, so the material is built here: a plain weave height field, its normal
// map, a matte roughness map and a beige albedo, all from one deterministic
// seed. Re-running the script reproduces the same textures byte for byte.
//
//   node tools/assets/scripts/make-hessian.mjs [outDir] [glbPath]
<<<<<<< HEAD
import { writeFileSync, readFileSync, mkdirSync } from "node:fs";
=======
import { writeFileSync, mkdirSync } from "node:fs";
>>>>>>> origin/main
import { dirname } from "node:path";
import sharp from "sharp";
import { NodeIO } from "@gltf-transform/core";

const outDir = process.argv[2] ?? "/tmp/hessian";
const glbPath = process.argv[3] ?? "assets/runtime/materials/fabric_hessian.glb";

const S = 1024; // texture size
<<<<<<< HEAD
const PITCH = 16; // px per thread. 1024 / 16 = 64 threads per tile, 5.5 mm wide
const THREADS = S / PITCH;
const TILE_M = 0.35; // one tile covers 25 cm, so a thread is ~1.95 mm wide
=======
const PITCH = 8; // px per thread. 1024 / 8 = 128 threads per tile
const THREADS = S / PITCH;
const TILE_M = 0.25; // one tile covers 25 cm, so a thread is ~1.95 mm wide
>>>>>>> origin/main
const SEED = 1337;

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(SEED);

const frac = (v) => v - Math.floor(v);
function hash2(i, j, seed) {
  return frac(Math.sin(i * 127.1 + j * 311.7 + seed * 74.7) * 43758.5453);
}
// Periodic value noise: the lattice wraps at `freq` so the texture tiles.
function vnoise(x, y, freq, seed) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const w = (i, j) => hash2(((i % freq) + freq) % freq, ((j % freq) + freq) % freq, seed);
  const a = w(xi, yi), b = w(xi + 1, yi), c = w(xi, yi + 1), d = w(xi + 1, yi + 1);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

// Per-thread irregularity: real hessian is never straight. Each warp and weft
// thread gets its own offset, thickness and brightness.
const colOff = new Float32Array(THREADS);
const rowOff = new Float32Array(THREADS);
const colBright = new Float32Array(THREADS);
const rowBright = new Float32Array(THREADS);
const colThick = new Float32Array(THREADS);
const rowThick = new Float32Array(THREADS);
<<<<<<< HEAD
const colSlub = new Float32Array(THREADS);
const rowSlub = new Float32Array(THREADS);
const colBroken = new Float32Array(THREADS);
const rowBroken = new Float32Array(THREADS);
// The per-thread variation has to be periodic in the thread index: random values
// make the last thread and the first one disagree, and the texture then shows a
// hard line at every tile edge on the bag.
const wave = (i, k, phase) => Math.sin((i / THREADS) * Math.PI * 2 * k + phase);
for (let i = 0; i < THREADS; i += 1) {
  colOff[i] = 1.1 * wave(i, 3, 0.2) + 0.7 * wave(i, 7, 1.1);
  rowOff[i] = 1.1 * wave(i, 3, 2.0) + 0.7 * wave(i, 7, 0.3);
  // Brightness and weight are random per thread, not smooth waves: a smooth
  // variation lines up into a visible grid about every 25 threads.
  colBright[i] = 1 + (rnd() - 0.5) * 0.13;
  rowBright[i] = 1 + (rnd() - 0.5) * 0.13;
  // Machine-woven hessian is regular in structure but every thread differs in
  // weight, and a few are slubs or snapped. Keep all of it periodic.
  colThick[i] = 0.90 + rnd() * 0.24;
  rowThick[i] = 0.90 + rnd() * 0.24;
  colSlub[i] = rnd() > 0.90 ? 1.45 : 1;
  rowSlub[i] = rnd() > 0.90 ? 1.45 : 1;
  colBroken[i] = rnd() > 0.965 ? 1 : 0;
  rowBroken[i] = rnd() > 0.965 ? 1 : 0;
=======
for (let i = 0; i < THREADS; i += 1) {
  colOff[i] = (rnd() - 0.5) * 2.6;
  rowOff[i] = (rnd() - 0.5) * 2.6;
  colBright[i] = 1 + (rnd() - 0.5) * 0.20;
  rowBright[i] = 1 + (rnd() - 0.5) * 0.20;
  colThick[i] = 0.86 + rnd() * 0.28;
  rowThick[i] = 0.86 + rnd() * 0.28;
>>>>>>> origin/main
}

const height = new Float32Array(S * S);
const shade = new Float32Array(S * S); // per-pixel multiplier carried into albedo

for (let y = 0; y < S; y += 1) {
  const row = y;
  const ri = Math.floor(row / PITCH) % THREADS;
  // The threads wander: a slow sine plus noise bends each one a little.
  const wob = Math.sin((row / S) * Math.PI * 2 * 3 + rowOff[ri] * 0.3) * 0.9;
  for (let x = 0; x < S; x += 1) {
    const ci = Math.floor(x / PITCH) % THREADS;
    // Warp runs along y, weft along x; each is sampled inside its own cell.
    const warpPos = frac((x + colOff[ci] + wob) / PITCH);
    const weftPos = frac((y + rowOff[ri] + wob * 0.5) / PITCH);
    // Rounded thread profile: flat on top, falling off at the edges.
<<<<<<< HEAD
    // slubs swell a thread, snapped threads all but vanish into the weave
    const wThick = colBroken[ci] ? 0.16 : colThick[ci] * colSlub[ci];
    const rThick = rowBroken[ri] ? 0.16 : rowThick[ri] * rowSlub[ri];
    const warp = Math.pow(Math.sin(Math.PI * warpPos), 0.65) * wThick;
    const weft = Math.pow(Math.sin(Math.PI * weftPos), 0.65) * rThick;
=======
    const warp = Math.pow(Math.sin(Math.PI * warpPos), 0.65) * colThick[ci];
    const weft = Math.pow(Math.sin(Math.PI * weftPos), 0.65) * rowThick[ri];
>>>>>>> origin/main
    // Plain weave: cells alternate which thread lies on top.
    const onTop = (ci + ri) % 2 === 0 ? warp : weft;
    const under = (ci + ri) % 2 === 0 ? weft : warp;
    const h = 0.30 + 0.62 * onTop + 0.12 * under;
    const i = y * S + x;
    height[i] = h;
    // Slubs and fibre density: two octaves, both periodic.
<<<<<<< HEAD
    const slub = vnoise((x / S) * 24, (y / S) * 24, 24, 7) * 0.10 + vnoise((x / S) * 64, (y / S) * 64, 64, 11) * 0.06;
    // slubs push a thread past 1.1, and a negative base under a fractional power is
    // NaN: every slubbed thread then painted a black line right across the tile
    const gap = 1 - 0.13 * Math.pow(Math.max(0, 1 - Math.max(warp, weft) / 1.1), 1.5);
    shade[i] = Math.max(0.06, Math.min(1.25, (0.94 + 0.12 * slub) * gap * (0.98 + 0.035 * hash2(x, y, 3)) * ((ci + ri) % 2 === 0 ? colBright[ci] : rowBright[ri])));
=======
    const slub = vnoise((x / S) * 24, (y / S) * 24, 24, 7) * 0.6 + vnoise((x / S) * 64, (y / S) * 64, 64, 11) * 0.4;
    const gap = 1 - 0.28 * Math.pow(1 - Math.max(warp, weft) / 1.1, 1.5);
    shade[i] = (0.94 + 0.12 * slub) * gap * (0.97 + 0.06 * hash2(x, y, 3)) * ((ci + ri) % 2 === 0 ? colBright[ci] : rowBright[ri]);
>>>>>>> origin/main
  }
}

// Normal map from the height field (wrapped sampling so the map tiles).
const normal = Buffer.alloc(S * S * 3);
<<<<<<< HEAD
const strength = 0.85; // at a metre a hessian weave is a soft tone, not a grid
=======
const strength = 2.6;
>>>>>>> origin/main
for (let y = 0; y < S; y += 1) {
  for (let x = 0; x < S; x += 1) {
    const xm = (x - 1 + S) % S, xp = (x + 1) % S;
    const ym = (y - 1 + S) % S, yp = (y + 1) % S;
    const dx = height[y * S + xp] - height[y * S + xm];
    const dy = height[yp * S + x] - height[ym * S + x];
    let nx = -dx * strength, ny = -dy * strength, nz = 1;
    const len = Math.hypot(nx, ny, nz);
    nx /= len; ny /= len; nz /= len;
    const o = (y * S + x) * 3;
    normal[o] = Math.round((nx * 0.5 + 0.5) * 255);
    normal[o + 1] = Math.round((ny * 0.5 + 0.5) * 255);
    normal[o + 2] = Math.round((nz * 0.5 + 0.5) * 255);
  }
}

// Albedo: sun-bleached jute, with the weave showing through the shade term.
const albedo = Buffer.alloc(S * S * 3);
const BASE = [201, 181, 143];
for (let i = 0; i < S * S; i += 1) {
<<<<<<< HEAD
  // stains: large, soft blotches that keep the cloth from reading as one flat tone
  const px = i % S, py2 = Math.floor(i / S);
  // Keep the stains faint: a strong low-frequency term makes the tile edge
  // visible as a plaid grid once the UVs repeat across a 0.55 m sack.
  const stain = 0.965 + 0.055 * vnoise((px / S) * 9, (py2 / S) * 9, 9, 21);
  const s = shade[i] * stain;
=======
  const s = shade[i];
>>>>>>> origin/main
  const o = i * 3;
  albedo[o] = Math.min(255, Math.round(BASE[0] * s));
  albedo[o + 1] = Math.min(255, Math.round(BASE[1] * s));
  albedo[o + 2] = Math.min(255, Math.round(BASE[2] * s));
}

// Roughness: hessian is matte everywhere; the gaps between threads are rougher.
// glTF metallic-roughness packs occlusion in R, roughness in G and metalness in B.
// Writing it as a plain greyscale image puts roughness in every channel, and a
// renderer that reads B as metalness turns the bag into black chrome.
const rough = Buffer.alloc(S * S * 3);
for (let i = 0; i < S * S; i += 1) {
  const h = height[i];
  const r = 0.88 + (1 - h) * 0.07 + (hash2(i % S, Math.floor(i / S), 5) - 0.5) * 0.03;
  const o = i * 3;
  rough[o] = 255;
  rough[o + 1] = Math.round(Math.min(1, Math.max(0, r)) * 255);
  rough[o + 2] = 0;
}

mkdirSync(outDir, { recursive: true });
const albedoPng = `${outDir}/hessian_albedo.png`;
const normalPng = `${outDir}/hessian_normal.png`;
const roughPng = `${outDir}/hessian_roughness.png`;
await sharp(albedo, { raw: { width: S, height: S, channels: 3 } }).png().toFile(albedoPng);
await sharp(normal, { raw: { width: S, height: S, channels: 3 } }).png().toFile(normalPng);
await sharp(rough, { raw: { width: S, height: S, channels: 3 } }).png().toFile(roughPng);

// Pack the three maps into a single material asset the build scripts can reuse.
const { Document } = await import("@gltf-transform/core");
const doc = new Document();
const buffer = doc.createBuffer();
const tex = async (path, name) => {
  const bytes = new Uint8Array(await sharp(path).toBuffer());
  return doc.createTexture(name).setImage(bytes).setMimeType("image/png");
};
<<<<<<< HEAD
// glTF leaves the sampler filters undefined, and a viewer that honours the
// omission samples the texture without mipmaps: a 2 mm weave then beats into a
// coarse plaid instead of averaging to a tone. Ask for trilinear explicitly.
=======
>>>>>>> origin/main
const mat = doc.createMaterial("mat.fabric.hessian_01")
  .setBaseColorTexture(await tex(albedoPng, "hessian_albedo"))
  .setNormalTexture(await tex(normalPng, "hessian_normal"))
  .setMetallicRoughnessTexture(await tex(roughPng, "hessian_roughness"))
  .setMetallicFactor(0)
  .setRoughnessFactor(1);
const seam = doc.createMaterial("mat.fabric.hessian_seam_01")
  .setBaseColorFactor([0.28, 0.22, 0.15, 1])
  .setNormalTexture(await tex(normalPng, "hessian_normal_seam"))
  .setRoughnessFactor(0.95)
  .setMetallicFactor(0);
doc.createScene("scene");
mkdirSync(dirname(glbPath), { recursive: true });
await new NodeIO().write(glbPath, doc);
<<<<<<< HEAD

// gltf-transform 4.5 does not expose sampler filters, so patch the GLB's JSON
// chunk: without an explicit minFilter a viewer samples with no mipmaps and the
// 2 mm weave beats into a coarse plaid instead of averaging to a tone.
function patchSampler(path) {
  const buf = readFileSync(path);
  const jsonLen = buf.readUInt32LE(12);
  const json = JSON.parse(buf.subarray(20, 20 + jsonLen).toString("utf8"));
  json.samplers = json.samplers ?? [{}];
  for (const s of json.samplers) {
    s.minFilter = 9987; // LINEAR_MIPMAP_LINEAR
    s.magFilter = 9728; // LINEAR
    s.wrapS = 10497;
    s.wrapT = 10497;
  }
  for (const t of json.textures ?? []) t.sampler = 0;
  // a material-only GLB has no nodes, so a scene points at nothing and the
  // Khronos validator rejects it with EMPTY_ENTITY. Never write one.
  if (!json.nodes || json.nodes.length === 0) {
    delete json.scenes;
    delete json.scene;
  }
  let text = JSON.stringify(json);
  while (text.length % 4 !== 0) text += " ";
  const jsonBuf = Buffer.from(text, "utf8");
  const rest = buf.subarray(20 + jsonLen);
  const header = Buffer.alloc(12);
  header.write("glTF", 0, "ascii");
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + jsonBuf.length + rest.length, 8);
  const chunk = Buffer.alloc(8);
  chunk.writeUInt32LE(jsonBuf.length, 0);
  chunk.write("JSON", 4, "ascii");
  writeFileSync(path, Buffer.concat([header, chunk, jsonBuf, rest]));
}
patchSampler(glbPath);
=======
>>>>>>> origin/main
writeFileSync(`${outDir}/hessian.json`, JSON.stringify({
  material: mat.getName(),
  seam: seam.getName(),
  size: S,
  threadPx: PITCH,
  threadsPerTile: THREADS,
  tileMetres: TILE_M,
  threadWidthMm: +((TILE_M / THREADS) * 1000).toFixed(2),
  seed: SEED,
}, null, 2));
console.log(`hessian: ${THREADS} threads/tile, ${((TILE_M / THREADS) * 1000).toFixed(2)} mm per thread, tile ${TILE_M} m -> ${glbPath}`);
