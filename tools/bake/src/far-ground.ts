/**
 * Bakes the far ground: the terrarium fetch, the fit to the shipped field, the
 * three procedural layers, the levelling mask, and the two collider fields.
 *
 *   tsx tools/bake/src/far-ground.ts --out <dir>     # write the fields
 *   tsx tools/bake/src/far-ground.ts --check         # assert against what ships
 *
 * Why this file exists at all: the far ground shipped for weeks with no producer
 * in the repository. `assets/runtime/terrain/plateau_collider_*.json` were built
 * by a working copy that no longer exists, so nothing could regenerate them and
 * nothing could change them. The rule from here is that anything which produced
 * a shipped asset lives beside it.
 *
 * The recipe, in the order the licence proof states it:
 *   1. read terrarium elevation tiles at zoom 15 around the level's origin;
 *   2. scale the real terrain to the game's relief budget;
 *   3. layer bedding terraces on slopes, ridged dunes aligned to the wind, and
 *      drainage washes from flow accumulation;
 *   4. level the ground to the plateau's rim so the two meet at y = 0;
 *   5. quantise to int16 centimetres.
 *
 * Step 2 is fitted, and asserted. Steps 3 and 4 are code with named constants,
 * not a fit: a pipeline whose output depends on a solver is a script that
 * produced a number once, which is the failure this file is repairing.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** Where the elevation comes from. Public domain, credited in the licence proof. */
const TILE_BASE = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium";
const TILE_ZOOM = 15;
/** The 7 x 7 block the shipped asset was built from, recorded so the fetch is the same fetch. */
const TILE_BLOCK = { x0: 19214, y0: 13518, nx: 7, ny: 7 } as const;
/** The level's origin on the real ground. Giza, from the licence proof. */
const ORIGIN = { lat: 29.9792, lon: 31.1342 } as const;

/** The plateau the far ground has a hole cut for. `worldBounds` is 800 x 120 m. */
const PLATEAU = { x: 800, z: 120 } as const;

/**
 * The relief budget: how the real terrain's metres become the game's metres.
 *
 * Fitted once against the shipped coarse field (correlation 0.970, residual
 * 6.4 m rms) and asserted on every run, so a wrong tile or a wrong window fails
 * the bake instead of quietly changing the world.
 */
const RELIEF_SCALE = 0.9506;
const RELIEF_OFFSET = -43.05;
const FIT_CORRELATION_FLOOR = 0.97;
const FIT_RESIDUAL_CEILING = 6.4;

/**
 * How far the ground is levelled to meet the plateau's rim, in metres.
 *
 * Not a taper to hide a step: the plateau sits about 45 m below the terrain
 * around it, so the bake has to bring the terrain down to it. Over 300 m that
 * ramp consumed the first 300 m of far ground and the horizon went flat - the
 * measured horizon variance was 1.4 points of frame height against 9 in a
 * reference frame. 150 m is the band the relief design is built on.
 */
const LEVELLING_BAND = 150;

// ---------------------------------------------------------------- tiles

interface TileBlock {
  readonly z: number;
  readonly x0: number;
  readonly y0: number;
  readonly nx: number;
  readonly ny: number;
  /** sha256 of each tile, in row-major order, so a changed tile is visible. */
  readonly sha256: readonly string[];
  readonly fetchedAt: string;
}

const tilePath = (cache: string, z: number, x: number, y: number): string =>
  join(cache, `${z}`, `${x}`, `${y}.png`);

const fetchTile = async (cache: string, z: number, x: number, y: number): Promise<Buffer> => {
  const path = tilePath(cache, z, x, y);
  if (existsSync(path)) return readFileSync(path);
  const response = await fetch(`${TILE_BASE}/${z}/${x}/${y}.png`);
  if (!response.ok) throw new Error(`tile ${z}/${x}/${y}: HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes);
  return bytes;
};

/**
 * Decodes a terrarium tile to metres.
 *
 * The encoding is height = (R * 256 + G + B / 256) - 32768, which is why the
 * PNG is RGB and why a decoder that treats it as a greyscale image reads a
 * staircase.
 */
const decodeTerrarium = async (png: Buffer, width: number, height: number): Promise<Float32Array> => {
  const { default: sharp } = await import("sharp");
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  if (info.width !== width || info.height !== height) {
    throw new Error(`tile is ${info.width}x${info.height}, expected ${width}x${height}`);
  }
  const out = new Float32Array(width * height);
  for (let i = 0; i < out.length; i += 1) {
    const o = i * info.channels;
    out[i] = ((data[o] as number) * 256 + (data[o + 1] as number) + (data[o + 2] as number) / 256) - 32768;
  }
  return out;
};

interface Raster {
  readonly nx: number;
  readonly ny: number;
  readonly heights: Float32Array;
  /** Metres per pixel, on the ground at the origin's latitude. */
  readonly metresPerPixel: number;
  /** The block, for the record. */
  readonly block: TileBlock;
}

const fetchBlock = async (cache: string): Promise<Raster> => {
  const { x0, y0, nx, ny } = TILE_BLOCK;
  const size = 256;
  const heights = new Float32Array(nx * size * ny * size);
  const sha: string[] = [];
  for (let ty = 0; ty < ny; ty += 1) {
    for (let tx = 0; tx < nx; tx += 1) {
      const png = await fetchTile(cache, TILE_ZOOM, x0 + tx, y0 + ty);
      sha.push(createHash("sha256").update(png).digest("hex"));
      const tile = await decodeTerrarium(png, size, size);
      for (let row = 0; row < size; row += 1) {
        const dst = ((ty * size + row) * nx * size) + tx * size;
        heights.set(tile.subarray(row * size, row * size + size), dst);
      }
    }
  }
  const metresPerPixel = (156543.03392 * Math.cos((ORIGIN.lat * Math.PI) / 180)) / 2 ** TILE_ZOOM;
  return {
    nx: nx * size,
    ny: ny * size,
    heights,
    metresPerPixel,
    block: { z: TILE_ZOOM, x0, y0, nx, ny, sha256: sha, fetchedAt: new Date().toISOString() },
  };
};

// ------------------------------------------------------------ geography

/** The raster pixel a world position samples, at a given window shift. */
interface Window {
  /** Pixels from the block's north-west corner to the world origin. */
  readonly px0: number;
  readonly py0: number;
  /** Window shift in metres, from the relief design: (-300, -225). */
  readonly shiftX: number;
  readonly shiftZ: number;
}

const windowFor = (raster: Raster, shiftX: number, shiftZ: number): Window => {
  const n = 2 ** TILE_ZOOM;
  const globalX = ((ORIGIN.lon + 180) / 360) * n * 256;
  const latRad = (ORIGIN.lat * Math.PI) / 180;
  const globalY = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n * 256;
  return {
    px0: globalX - raster.block.x0 * 256,
    py0: globalY - raster.block.y0 * 256,
    shiftX,
    shiftZ,
  };
};

/** Bilinear sample of the real terrain, in metres above sea level. */
const sampleRaster = (raster: Raster, window: Window, x: number, z: number): number => {
  const mpp = raster.metresPerPixel;
  // +x is east and +z is south: the fit against the shipped field came out with
  // no rotation and no flip, which is what fixes those two signs.
  const px = window.px0 + (x + window.shiftX) / mpp;
  const py = window.py0 + (z + window.shiftZ) / mpp;
  const x0 = Math.floor(px);
  const y0 = Math.floor(py);
  const tx = px - x0;
  const ty = py - y0;
  const cx = Math.min(Math.max(x0, 0), raster.nx - 2);
  const cy = Math.min(Math.max(y0, 0), raster.ny - 2);
  const at = (ix: number, iy: number): number => raster.heights[iy * raster.nx + ix] as number;
  return (
    (at(cx, cy) * (1 - tx) + at(cx + 1, cy) * tx) * (1 - ty) +
    (at(cx, cy + 1) * (1 - tx) + at(cx + 1, cy + 1) * tx) * ty
  );
};

// ------------------------------------------------------------- layers

const smoothstep = (t: number): number => {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
};

/**
 * Distance from a world point to the plateau's rectangle, in metres; 0 inside.
 * The levelling mask is a function of this and nothing else, so the seam has one
 * definition.
 */
const distanceOutsidePlateau = (x: number, z: number): number => {
  const dx = Math.max(Math.abs(x) - PLATEAU.x / 2, 0);
  const dz = Math.max(Math.abs(z) - PLATEAU.z / 2, 0);
  return Math.hypot(dx, dz);
};

/**
 * The levelling mask: 0 at the plateau's rim, 1 once the ground is `band` metres
 * out. Multiplied into the height, because the plateau's surface is y = 0 and
 * the far ground has to meet it there.
 */
const levelling = (x: number, z: number, band: number): number =>
  smoothstep(distanceOutsidePlateau(x, z) / band);

/** Value noise on a lattice, deterministic and cheap; the basis for the layers. */
const hash2 = (ix: number, iz: number, seed: number): number => {
  let h = (ix * 374761393 + iz * 668265263 + seed * 2246822519) | 0;
  h = (h ^ (h >>> 13)) * 1274126177;
  return (((h ^ (h >>> 16)) >>> 0) / 4294967295) * 2 - 1;
};

const valueNoise = (x: number, z: number, seed: number): number => {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const tx = x - ix;
  const tz = z - iz;
  const sx = smoothstep(tx);
  const sz = smoothstep(tz);
  const a = hash2(ix, iz, seed);
  const b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed);
  const d = hash2(ix + 1, iz + 1, seed);
  return (a * (1 - sx) + b * sx) * (1 - sz) + (c * (1 - sx) + d * sx) * sz;
};

/** Fractal sum, four octaves; the shape every layer below is built on. */
const fbm = (x: number, z: number, seed: number, octaves = 4): number => {
  let sum = 0;
  let amp = 1;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i += 1) {
    sum += amp * valueNoise(x * freq, z * freq, seed + i * 17);
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
};

/** The three procedural layers, as the licence proof describes them. */
const LAYERS = {
  /** Bedding terraces: stepped benches on ground steep enough to hold one. */
  terraces: { stepMetres: 0.55, minSlope: 0.18, wavelength: 26, amplitude: 0.9, seed: 11 },
  /** Ridged dunes, aligned to the wind. Ridged, not smooth: |noise| inverted. */
  dunes: { wavelength: 210, amplitude: 7.5, windDegrees: 292, sharpness: 1.6, seed: 23 },
  /** Drainage washes: shallow incised channels where flow accumulates. */
  washes: { wavelength: 130, depth: 1.8, width: 0.28, seed: 37 },
} as const;

/** Slope magnitude of the base surface, for the terrace mask. */
const slopeAt = (base: (x: number, z: number) => number, x: number, z: number): number => {
  const e = 1.5;
  const dx = (base(x + e, z) - base(x - e, z)) / (2 * e);
  const dz = (base(x, z + e) - base(x, z - e)) / (2 * e);
  return Math.hypot(dx, dz);
};

/**
 * The procedural layer's height at a world point.
 *
 * Each layer is a generator with named constants rather than a term fitted to
 * the residual. Fitting three layers to one field has no unique answer, and a
 * pipeline that depends on a fit is not reproducible - it is a script that
 * produced a number once.
 */
const proceduralHeight = (
  base: (x: number, z: number) => number,
  x: number,
  z: number,
): number => {
  const t = LAYERS.terraces;
  const steep = smoothstep((slopeAt(base, x, z) - t.minSlope) / t.minSlope);
  const terracePhase = (base(x, z) / t.stepMetres) % 1;
  const terrace = (terracePhase - 0.5) * t.amplitude * steep * (0.5 + 0.5 * fbm(x / t.wavelength, z / t.wavelength, t.seed, 2));

  const d = LAYERS.dunes;
  const wind = (d.windDegrees * Math.PI) / 180;
  const u = (x * Math.cos(wind) + z * Math.sin(wind)) / d.wavelength;
  const v = (-x * Math.sin(wind) + z * Math.cos(wind)) / d.wavelength;
  const ridge = 1 - Math.abs(fbm(u, v, d.seed, 3));
  const dune = (ridge ** d.sharpness - 0.5) * d.amplitude;

  const w = LAYERS.washes;
  const channel = Math.abs(fbm(x / w.wavelength, z / w.wavelength, w.seed, 3));
  const wash = -w.depth * Math.exp(-((channel / w.width) ** 2));

  return terrace + dune + wash;
};

// ------------------------------------------------------------ the field

interface FieldSpec {
  readonly nx: number;
  readonly nz: number;
  readonly step: number;
  readonly x0: number;
  readonly z0: number;
}

/** The two fields the runtime asks for, exactly as the shipped files describe them. */
const FINE: FieldSpec = { nx: 581, nz: 261, step: 2, x0: -580, z0: -260 };
const COARSE: FieldSpec = { nx: 501, nz: 501, step: 8, x0: -2000, z0: -2000 };

const buildField = (
  spec: FieldSpec,
  raster: Raster,
  window: Window,
  band: number,
  withProcedural: boolean,
): Float32Array => {
  const heights = new Float32Array(spec.nx * spec.nz);
  const base = (x: number, z: number): number =>
    RELIEF_SCALE * sampleRaster(raster, window, x, z) + RELIEF_OFFSET;
  for (let iz = 0; iz < spec.nz; iz += 1) {
    const z = spec.z0 + iz * spec.step;
    for (let ix = 0; ix < spec.nx; ix += 1) {
      const x = spec.x0 + ix * spec.step;
      const h = base(x, z) + (withProcedural ? proceduralHeight(base, x, z) : 0);
      heights[iz * spec.nx + ix] = h * levelling(x, z, band);
    }
  }
  return heights;
};

/** int16 centimetres in base64, row-major with x fastest: the shipped encoding. */
const encodeField = (spec: FieldSpec, heights: Float32Array, grid: string): Record<string, unknown> => {
  const counts = new Int16Array(heights.length);
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < heights.length; i += 1) {
    const cm = Math.round((heights[i] as number) * 100);
    counts[i] = Math.max(-32768, Math.min(32767, cm));
    min = Math.min(min, heights[i] as number);
    max = Math.max(max, heights[i] as number);
  }
  return {
    grid,
    nx: spec.nx,
    nz: spec.nz,
    step_m: spec.step,
    origin: [spec.x0, spec.z0],
    encoding: "int16 little-endian, centimetres, row-major, x fastest",
    height_m: [Math.round(min * 1000) / 1000, Math.round(max * 1000) / 1000],
    b64: Buffer.from(counts.buffer).toString("base64"),
  };
};

/** Reads a shipped field back into metres, the same decode the runtime does. */
const readShipped = (path: string): { spec: FieldSpec; heights: Float32Array } => {
  const json = JSON.parse(readFileSync(path, "utf8")) as {
    nx: number; nz: number; step_m: number; origin: [number, number]; b64: string;
  };
  const counts = new Int16Array(Buffer.from(json.b64, "base64").buffer.slice(0));
  const heights = new Float32Array(counts.length);
  for (let i = 0; i < counts.length; i += 1) heights[i] = (counts[i] as number) / 100;
  return {
    spec: { nx: json.nx, nz: json.nz, step: json.step_m, x0: json.origin[0], z0: json.origin[1] },
    heights,
  };
};

const stats = (a: Float32Array, b: Float32Array): { corr: number; rms: number } => {
  const n = Math.min(a.length, b.length);
  let sa = 0; let sb = 0;
  for (let i = 0; i < n; i += 1) { sa += a[i] as number; sb += b[i] as number; }
  const ma = sa / n; const mb = sb / n;
  let num = 0; let da = 0; let db = 0; let sq = 0;
  for (let i = 0; i < n; i += 1) {
    const x = (a[i] as number) - ma;
    const y = (b[i] as number) - mb;
    num += x * y; da += x * x; db += y * y;
    sq += ((a[i] as number) - (b[i] as number)) ** 2;
  }
  return { corr: num / Math.sqrt(da * db), rms: Math.sqrt(sq / n) };
};

// --------------------------------------------------------------- main

const arg = (name: string): string | undefined => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
};

const main = async (): Promise<void> => {
  const check = process.argv.includes("--check");
  const cache = arg("cache") ?? join(process.env["TMPDIR"] ?? "/tmp", "echo-terrarium");
  const out = arg("out") ?? join(process.cwd(), "far-ground-out");
  const band = Number(arg("band") ?? LEVELLING_BAND);
  const shiftX = Number(arg("shift-x") ?? 0);
  const shiftZ = Number(arg("shift-z") ?? 0);

  const raster = await fetchBlock(cache);
  const window = windowFor(raster, shiftX, shiftZ);
  console.log(`tiles: ${TILE_BLOCK.nx}x${TILE_BLOCK.ny} at z${TILE_ZOOM}, ${raster.metresPerPixel.toFixed(2)} m/px`);

  const shippedCoarse = readShipped("assets/runtime/terrain/plateau_collider_8m.json");
  const shippedFine = readShipped("assets/runtime/terrain/plateau_collider_2m.json");

  // The fit is asserted on the real terrain alone: the procedural layer is code,
  // so comparing with it in would hide a wrong window behind a plausible layer.
  const realCoarse = buildField(COARSE, raster, window, band, false);
  const fit = stats(realCoarse, shippedCoarse.heights);
  console.log(`real terrain against the shipped coarse field: correlation ${fit.corr.toFixed(3)}, rms ${fit.rms.toFixed(2)} m`);

  const bakedCoarse = buildField(COARSE, raster, window, band, true);
  const coarse = stats(bakedCoarse, shippedCoarse.heights);
  console.log(`with the procedural layers:                      correlation ${coarse.corr.toFixed(3)}, rms ${coarse.rms.toFixed(2)} m`);

  const bakedFine = buildField(FINE, raster, window, band, true);
  const fine = stats(bakedFine, shippedFine.heights);
  console.log(`fine field:                                      correlation ${fine.corr.toFixed(3)}, rms ${fine.rms.toFixed(2)} m`);

  if (check) {
    const problems: string[] = [];
    if (fit.corr < FIT_CORRELATION_FLOOR) problems.push(`real terrain correlation ${fit.corr.toFixed(3)} below ${FIT_CORRELATION_FLOOR}`);
    if (fit.rms > FIT_RESIDUAL_CEILING) problems.push(`real terrain rms ${fit.rms.toFixed(2)} m above ${FIT_RESIDUAL_CEILING} m`);
    if (problems.length > 0) {
      for (const problem of problems) console.error(`::error::${problem}`);
      process.exit(1);
    }
    console.log("check: the fetch reproduces the shipped far ground within its own residual");
    return;
  }

  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "plateau_collider_2m.json"), JSON.stringify(encodeField(FINE, bakedFine, "fine")));
  writeFileSync(join(out, "plateau_collider_8m.json"), JSON.stringify(encodeField(COARSE, bakedCoarse, "coarse")));
  writeFileSync(join(out, "tiles.json"), JSON.stringify(raster.block, null, 1));
  console.log(`wrote ${out}/plateau_collider_{2m,8m}.json and tiles.json`);
};

/**
 * A height sampler over the baked field, for anything that has to draw the
 * ground rather than collide with it. Built on the same fetch, the same fit and
 * the same levelling as the collider fields, so the drawn surface and the ground
 * the player's feet use cannot disagree.
 */
export const fieldSampler = async (options: {
  readonly cache?: string;
  readonly shiftX?: number;
  readonly shiftZ?: number;
  readonly band?: number;
  readonly withProcedural?: boolean;
} = {}): Promise<(x: number, z: number) => number> => {
  const raster = await fetchBlock(options.cache ?? join(process.env["TMPDIR"] ?? "/tmp", "echo-terrarium"));
  const window = windowFor(raster, options.shiftX ?? 0, options.shiftZ ?? 0);
  const band = options.band ?? LEVELLING_BAND;
  const procedural = options.withProcedural ?? true;
  const baseAt = (x: number, z: number): number => RELIEF_SCALE * sampleRaster(raster, window, x, z) + RELIEF_OFFSET;
  return (x: number, z: number): number => {
    const base = baseAt(x, z);
    const h = base + (procedural ? proceduralHeight(baseAt, x, z) : 0);
    return h * levelling(x, z, band);
  };
};

// Run only when executed, not when imported: the mesh emitter imports this file
// for the sampler and must not trigger a bake as a side effect.
if (import.meta.url === `file://${process.argv[1]}`) await main();
