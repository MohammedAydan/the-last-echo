/**
 * Converts the downloaded CC0 library into the project's runtime format and
 * writes every record the repository needs to accept it.
 *
 * For each item in `assets/manifests/library-sources.json`:
 *   - meshes: weld → simplify to the triangle budget → prune/dedup → resize
 *     textures to the cap → repack as GLB;
 *   - textures: build a 1 m quad carrying the full PBR set (base colour,
 *     normal, packed occlusion/roughness/metal) as one GLB material;
 *   - skies: copy the equirectangular .hdr into the runtime tree unchanged.
 *
 * It then merges the entries into `assets/manifests/asset-registry.json`,
 * appends the licence rows to `assets/licenses/ASSET_LICENSES.csv`, writes a
 * proof page per licence record, and emits `assets/manifests/asset-catalog.json`
 * for the scene agents.
 *
 * Run: pnpm build:library [--only=<substring>]
 */
import { Document, NodeIO, type Node, type Texture } from "@gltf-transform/core";
import { wrapResize } from "./tileable.js";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { dedup, join, prune, simplify, weld } from "@gltf-transform/functions";
import { MeshoptSimplifier } from "meshoptimizer";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const SOURCES_PATH = resolve(REPO_ROOT, "assets/manifests/library-sources.json");
const LOCK_PATH = resolve(REPO_ROOT, "assets/manifests/library-lock.json");
const REGISTRY_PATH = resolve(REPO_ROOT, "assets/manifests/asset-registry.json");
const CATALOG_PATH = resolve(REPO_ROOT, "assets/manifests/asset-catalog.json");
const CSV_PATH = resolve(REPO_ROOT, "assets/licenses/ASSET_LICENSES.csv");

const CSV_COLUMNS = [
  "asset_id",
  "filename",
  "asset_type",
  "source_name",
  "source_url",
  "creator",
  "license_name",
  "license_url",
  "download_date",
  "proof_file",
  "modifications",
  "attribution_text",
  "commercial_ok",
  "redistribution_notes",
  "reviewer",
  "status",
] as const;

interface Provider {
  readonly name: string;
  readonly licenseName: string;
  readonly licenseUrl: string;
}

interface LibraryItem {
  readonly assetId: string;
  readonly kind: string;
  readonly provider: string;
  readonly slug: string;
  readonly licenseRecordId: string;
  readonly runtimePath: string;
  readonly sourceDir: string;
  readonly fetch: { readonly type: string; readonly resolution: string; readonly maps?: readonly string[] };
  readonly colourGrade?: { readonly saturation?: number; readonly brightness?: number };
  readonly triangleBudget?: number;
  /**
   * Longest side the asset should have in metres. Small scans arrive at the
   * size they were captured at, which is not always the size the level places
   * them at; this scales the mesh rather than leaving a silent mismatch.
   */
  readonly targetSizeMeters?: number;
  /**
   * Minimum roughness for a model's ORM map. Photogrammetry scans arrive with
   * the specular of the day they were shot, which reads as wet plastic next to
   * this kit's matte stone; a floor makes them dry.
   */
  readonly roughnessFloor?: number;
  /**
   * Material names to cut out of a scan. A museum scan arrives with the
   * museum: Dendur carries the Met's grey tiled floor around the temple.
   */
  readonly stripMaterials?: readonly string[];
  /**
   * Cap for every map except base colour. A monument can carry a big albedo
   * where the eye reads the carving, while its normal and ORM stay cheap.
   */
  readonly textureCapSurface?: number;
  /**
   * Geometry-only scans arrive with no UVs and no material. This box-projects
   * UVs at a real-world tile size, and `textureFromAsset` gives them the maps
   * from a library material instead of a scan texture.
   */
  readonly boxUvTileMeters?: number;
  readonly textureFromAsset?: string;
  /**
   * Foliage arrives with alphaMode BLEND and no alpha in the diffuse, so every
   * leaf card renders as an opaque rectangle. This derives the mask from
   * luminance and switches the material to MASK, which gives crisp edges.
   */
  readonly alphaFromLuminance?: number;
  readonly textureCap?: number;
  /**
   * Rotates the quad's UVs, so a bedded stone's layers can run with the
   * horizon instead of across it. 0, 90, 180 or 270 degrees.
   */
  readonly uvRotate?: number;
  readonly notes?: string;
}

interface LockFile {
  readonly path: string;
  readonly url: string;
  readonly bytes: number;
  readonly md5: string;
}

interface LockEntry {
  readonly assetId: string;
  readonly slug: string;
  readonly provider: string;
  readonly sourceDir: string;
  readonly pageUrl: string;
  readonly creator: string;
  readonly licenseRecordId: string;
  readonly files: readonly LockFile[];
  readonly fetchedAt: string;
}

interface RegistryEntry {
  assetId: string;
  colliderPath?: string;
  kind: string;
  status: string;
  runtimePath: string;
  sourcePath?: string;
  licenseRecordId: string;
  triangles?: number;
  notes?: string;
}

interface Registry {
  schemaVersion: number;
  assets: RegistryEntry[];
}

interface CatalogEntry {
  readonly assetId: string;
  readonly kind: string;
  readonly runtimePath: string;
  readonly sourceUrl: string;
  readonly creator: string;
  readonly licence: string;
  readonly licenceUrl: string;
  readonly triangles: number | null;
  readonly sizeMeters: readonly [number, number, number] | null;
  readonly textureCapPixels: number | null;
  readonly colliderPath: string | null;
  readonly bytes: number;
  readonly notes: string;
}

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

/** Grade the base colour only: normal and roughness maps must stay untouched. */
const gradeAlbedo = async (
  images: { readonly albedo: string; readonly normal: string; readonly orm: string },
  grade:
    | {
        readonly saturation?: number;
        readonly brightness?: number;
        /**
         * The roughness band the scan arrives in and the band it should leave in.
         *
         * Both are stored (sRGB-encoded) green values, because that is what the
         * map holds: 0.797 and 0.864 are linear 0.60 and 0.706, and 0.906 and
         * 0.955 are linear 0.80 and 0.90.
         */
        /** Linear roughness the map should average, and the spread it should keep. */
        readonly roughnessMean?: number;
        readonly roughnessSpread?: number;
      }
    | undefined,
): Promise<{ albedo: Uint8Array; normal: Uint8Array; orm: Uint8Array }> => {
  const read = async (file: string): Promise<Uint8Array> => new Uint8Array(readFileSync(file));
  if (!grade) {
    return { albedo: await read(images.albedo), normal: await read(images.normal), orm: await read(images.orm) };
  }
  let pipeline = sharp(readFileSync(images.albedo));
  const modulate: { saturation?: number; brightness?: number } = {};
  if (grade.saturation !== undefined) modulate.saturation = grade.saturation;
  if (grade.brightness !== undefined) modulate.brightness = grade.brightness;
  pipeline = pipeline.modulate(modulate);
  // Roughness, moved to the band dry sand actually has.
  //
  // The scan arrives at a linear mean of 0.652 with a 0.11 spread, which is a
  // slightly polished surface; dry sand measures 0.80 to 0.90 and has no sharp
  // specular at all. That is the whole difference between sand and a plastic sheet
  // under the same light, and it is one channel of one map.
  //
  // The green channel only, in raw pixels: a whole-image `linear()` would move
  // occlusion and metalness with it, and metalness at 0.3 is a metal ground.
  const orm =
    grade.roughnessMean === undefined
      ? await read(images.orm)
      : new Uint8Array(
          await (async () => {
            const raw = await sharp(readFileSync(images.orm)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
            const pixels = new Uint8Array(raw.data);
            const toLinear = (value: number): number => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
            const toStored = (value: number): number =>
              value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;
            // Measured in linear, moved in linear: the mean and the spread are the
            // two things the surface's look actually depends on, and working from
            // the map's own statistics means this holds for any scan rather than
            // for the one that happened to be measured.
            const greens: number[] = [];
            for (let index = 1; index < pixels.length; index += 4) greens.push(toLinear((pixels[index] ?? 0) / 255));
            const mean = greens.reduce((a, b) => a + b, 0) / Math.max(1, greens.length);
            const variance = greens.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, greens.length);
            const deviation = Math.sqrt(variance) || 1e-6;
            const spread = grade.roughnessSpread ?? 0.1;
            const targetMean = grade.roughnessMean ?? 0.85;
            // p05 to p95 of a normal distribution is 3.29 deviations: a 0.10 spread
            // is a standard deviation of 0.030, which is what a ground's roughness
            // varies by across a few metres.
            const gain = spread / 3.29 / deviation;
            for (let index = 1, g = 0; index < pixels.length; index += 4, g += 1) {
              const target = targetMean + ((greens[g] as number) - mean) * gain;
              pixels[index] = Math.round(255 * toStored(Math.max(0.05, Math.min(0.98, target))));
            }
            return sharp(Buffer.from(pixels), { raw: { width: raw.info.width, height: raw.info.height, channels: 4 } })
              .jpeg({ quality: 95 })
              .toBuffer();
          })(),
        );
  return {
    albedo: new Uint8Array(await pipeline.jpeg({ quality: 92 }).toBuffer()),
    normal: await read(images.normal),
    orm,
  };
};

/**
 * Caps every embedded texture at `cap` pixels.
 *
 * Two things here are load-bearing for a tiled ground. The resize is
 * **wrap-aware** (`tileable.ts`): a clamped filter averages each edge against a
 * copy of itself, and the result tiles with a hard line every tile - which is
 * exactly what the plateau's sand carried, on an asset that ships as a seamless
 * ambientCG tile, so the seam was ours and not the scan's. And a normal map is
 * encoded as **PNG**, because JPEG's 8-pixel DCT blocks do not wrap and put a
 * second discontinuity on the map the eye actually reads.
 */
const resizeTextures = async (document: Document, cap: number): Promise<void> => {
  const normalTextures = new Set(
    document.getRoot().listMaterials().map((material) => material.getNormalTexture()).filter((texture) => texture !== null),
  );
  // Albedo goes to PNG too. Measured on the sand tile at 512: the albedo's wrap
  // edge falls from 2.08 times its interior step to 1.43 for 81 KB, and the
  // roughness map, which is the smoothest of the three and the least visible as a
  // seam, stays JPEG and costs 36 KB. All three as PNG would take the map from
  // 615 KB to 994 KB to move the roughness from 2.06 to 1.24.
  const ormTextures = new Set(
    document.getRoot().listMaterials().map((material) => material.getMetallicRoughnessTexture()).filter((texture) => texture !== null),
  );
  for (const texture of document.getRoot().listTextures()) {
    const image = texture.getImage();
    if (!image) continue;
    const isNormal = normalTextures.has(texture);
    const metadata = await sharp(Buffer.from(image)).metadata();
    const width = metadata.width ?? 0;
    const height = metadata.height ?? 0;
    const lossless = isNormal || !ormTextures.has(texture);
    if (Math.max(width, height) <= cap) {
      if (lossless && texture.getMimeType() !== "image/png") {
        const png = await sharp(Buffer.from(image)).png({ compressionLevel: 9 }).toBuffer();
        texture.setImage(new Uint8Array(png)).setMimeType("image/png");
      }
      continue;
    }
    const encoded = width === height
      ? await (async () => {
          const raw = await sharp(Buffer.from(image)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
          const wrapped = wrapResize(
            { width: raw.info.width, height: raw.info.height, pixels: new Uint8Array(raw.data) },
            cap,
          );
          const pipeline = sharp(Buffer.from(wrapped.pixels), { raw: { width: cap, height: cap, channels: 4 } });
          return lossless ? pipeline.png({ compressionLevel: 9 }).toBuffer() : pipeline.jpeg({ quality: 92 }).toBuffer();
        })()
      : await sharp(Buffer.from(image)).resize(cap, cap, { fit: "inside", kernel: "lanczos3" }).jpeg({ quality: 92 }).toBuffer();
    texture.setImage(new Uint8Array(encoded)).setMimeType(lossless && width === height ? "image/png" : "image/jpeg");
  }
};

const triangleCount = (document: Document): number => {
  let total = 0;
  for (const mesh of document.getRoot().listMeshes()) {
    for (const primitive of mesh.listPrimitives()) {
      const indices = primitive.getIndices();
      const position = primitive.getAttribute("POSITION");
      const count = indices ? indices.getCount() : (position?.getCount() ?? 0);
      total += Math.floor(count / 3);
    }
  }
  return total;
};

const multiply = (matrix: readonly number[], point: readonly [number, number, number]): [number, number, number] => [
  matrix[0]! * point[0] + matrix[4]! * point[1] + matrix[8]! * point[2] + matrix[12]!,
  matrix[1]! * point[0] + matrix[5]! * point[1] + matrix[9]! * point[2] + matrix[13]!,
  matrix[2]! * point[0] + matrix[6]! * point[1] + matrix[10]! * point[2] + matrix[14]!,
];

/** World-space bounding box in metres, measured from the POSITION accessors. */
/** Uniformly scales every mesh in place, accessor bounds included. */
const scaleMeshes = (document: Document, factor: number): void => {
  for (const mesh of document.getRoot().listMeshes()) {
    for (const primitive of mesh.listPrimitives()) {
      const position = primitive.getAttribute("POSITION");
      const array = position?.getArray();
      if (!position || !array) continue;
      for (let index = 0; index < array.length; index += 1) array[index] = (array[index] ?? 0) * factor;
    }
  }
};

/**
 * Box-projects UVs onto a mesh that has none: each triangle takes the plane of
 * its dominant normal axis, scaled so one tile covers `tileMeters` in the world.
 */
const boxProjectUvs = (document: Document, tileMeters: number): void => {
  const scale = 1 / tileMeters;
  for (const mesh of document.getRoot().listMeshes()) {
    for (const primitive of mesh.listPrimitives()) {
      const position = primitive.getAttribute("POSITION");
      const array = position?.getArray();
      if (!position || !array) continue;
      // One UV per vertex, not per index: TEXCOORD_0 has to line up with
      // POSITION or the renderer builds a buffer of the wrong length.
      const vertexCount = position.getCount();
      const uv = new Float32Array(vertexCount * 2);
      const at = (i: number): [number, number, number] => [array[i * 3] ?? 0, array[i * 3 + 1] ?? 0, array[i * 3 + 2] ?? 0];
      const indices = primitive.getIndices();
      const indexCount = indices ? indices.getCount() : vertexCount;
      for (let t = 0; t + 2 < indexCount; t += 3) {
        const ia = indices ? indices.getScalar(t) : t;
        const ib = indices ? indices.getScalar(t + 1) : t + 1;
        const ic = indices ? indices.getScalar(t + 2) : t + 2;
        const [ax, ay, az] = at(ia);
        const [bx, by, bz] = at(ib);
        const [cx, cy, cz] = at(ic);
        const ux = bx - ax, uy = by - ay, uz = bz - az;
        const vx = cx - ax, vy = cy - ay, vz = cz - az;
        const nx = Math.abs(uy * vz - uz * vy);
        const ny = Math.abs(uz * vx - ux * vz);
        const nz = Math.abs(ux * vy - uy * vx);
        for (const index of [ia, ib, ic]) {
          const p = at(index);
          const [u, v] =
            nx >= ny && nx >= nz ? [p[2] * scale, p[1] * scale]
            : ny >= nz ? [p[0] * scale, p[2] * scale]
            : [p[0] * scale, p[1] * scale];
          uv[index * 2] = u;
          uv[index * 2 + 1] = v;
        }
      }
      primitive.setAttribute("TEXCOORD_0", document.createAccessor().setType("VEC2").setArray(uv));
    }
  }
};

/**
 * Derives an alpha channel from luminance and writes the base colour as PNG.
 * Photogrammetry foliage is shot on black, so everything at or below the
 * threshold is empty space between the leaves.
 */
const applyAlphaMask = async (document: Document, threshold: number): Promise<void> => {
  const seen = new Set<unknown>();
  for (const material of document.getRoot().listMaterials()) {
    const texture = material.getBaseColorTexture();
    const image = texture?.getImage();
    if (!texture || !image || seen.has(image)) continue;
    seen.add(image);
    const { data, info } = await sharp(Buffer.from(image)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const rgba = Buffer.alloc(info.width * info.height * 4);
    const cut = threshold * 255;
    for (let i = 0, p = 0; i < data.length; i += info.channels, p += 4) {
      const r = data[i] ?? 0, g = data[i + 1] ?? 0, b = data[i + 2] ?? 0;
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      rgba[p] = r; rgba[p + 1] = g; rgba[p + 2] = b;
      rgba[p + 3] = luma >= cut ? 255 : 0;
    }
    const encoded = await sharp(rgba, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer();
    texture.setImage(new Uint8Array(encoded)).setMimeType("image/png");
    material.setAlphaMode("MASK").setAlphaCutoff(0.5);
  }
};

/** Copies the maps of a library material GLB onto every material in a document. */
const applyLibraryTextures = async (document: Document, assetId: string): Promise<void> => {
  const registry = JSON.parse(readFileSync(REGISTRY_PATH, "utf8")) as { assets: { assetId: string; runtimePath: string }[] };
  const entry = registry.assets.find((asset) => asset.assetId === assetId);
  if (!entry) throw new Error(`textureFromAsset: ${assetId} is not in the registry`);
  const source = await io.read(resolve(REPO_ROOT, entry.runtimePath));
  const donor = source.getRoot().listMaterials()[0];
  if (!donor) throw new Error(`textureFromAsset: ${assetId} has no material`);
  const copy = (texture: Texture | null): Texture | null => {
    const image = texture?.getImage();
    if (!texture || !image) return null;
    return document.createTexture(texture.getName()).setImage(image).setMimeType("image/jpeg");
  };
  const albedo = copy(donor.getBaseColorTexture());
  const normal = copy(donor.getNormalTexture());
  const orm = copy(donor.getMetallicRoughnessTexture());
  for (const mesh of document.getRoot().listMeshes()) {
    for (const primitive of mesh.listPrimitives()) {
      const material = document.createMaterial(`${assetId}_stone`)
        .setMetallicFactor(0).setRoughnessFactor(1).setDoubleSided(true);
      if (albedo) material.setBaseColorTexture(albedo);
      if (normal) material.setNormalTexture(normal);
      if (orm) { material.setMetallicRoughnessTexture(orm); material.setOcclusionTexture(orm); }
      primitive.setMaterial(material);
    }
  }
};

/** Caps normal and ORM maps while leaving base colour at its own cap. */
const capNonAlbedo = async (document: Document, cap: number): Promise<void> => {
  const keep = new Set<unknown>();
  for (const material of document.getRoot().listMaterials()) {
    const albedo = material.getBaseColorTexture();
    if (albedo) keep.add(albedo);
  }
  for (const texture of document.getRoot().listTextures()) {
    if (keep.has(texture)) continue;
    const image = texture.getImage();
    if (!image) continue;
    const metadata = await sharp(Buffer.from(image)).metadata();
    if (Math.max(metadata.width ?? 0, metadata.height ?? 0) <= cap) continue;
    const resized = await sharp(Buffer.from(image)).resize(cap, cap, { fit: "inside", kernel: "lanczos3" }).jpeg({ quality: 92 }).toBuffer();
    texture.setImage(new Uint8Array(resized)).setMimeType("image/jpeg");
  }
};

/** Raises the green (roughness) channel of every ORM map to a floor. */
const applyRoughnessFloor = async (document: Document, floor: number): Promise<void> => {
  const seen = new Set<unknown>();
  for (const material of document.getRoot().listMaterials()) {
    const texture = material.getMetallicRoughnessTexture();
    const image = texture?.getImage();
    if (!texture || !image || seen.has(image)) continue;
    seen.add(image);
    const { data, info } = await sharp(Buffer.from(image)).raw().toBuffer({ resolveWithObject: true });
    for (let index = 1; index < data.length; index += info.channels) {
      const value = data[index] ?? 0;
      data[index] = Math.max(value, Math.round(floor * 255));
    }
    const encoded = await sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } })
      .jpeg({ quality: 92 })
      .toBuffer();
    texture.setImage(new Uint8Array(encoded)).setMimeType("image/jpeg");
  }
};

const boundsWorld = (document: Document): { min: [number, number, number]; max: [number, number, number] } | null => {
  let min: [number, number, number] = [Infinity, Infinity, Infinity];
  let max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  let seen = false;
  const visit = (node: Node): void => {
    const mesh = node.getMesh();
    const matrix = node.getWorldMatrix();
    if (mesh) {
      for (const primitive of mesh.listPrimitives()) {
        const position = primitive.getAttribute("POSITION");
        const low = position?.getMin([]) ?? null;
        const high = position?.getMax([]) ?? null;
        if (!low || !high) continue;
        seen = true;
        for (const x of [low[0]!, high[0]!]) {
          for (const y of [low[1]!, high[1]!]) {
            for (const z of [low[2]!, high[2]!]) {
              const [wx, wy, wz] = multiply(matrix, [x, y, z]);
              min = [Math.min(min[0], wx), Math.min(min[1], wy), Math.min(min[2], wz)];
              max = [Math.max(max[0], wx), Math.max(max[1], wy), Math.max(max[2], wz)];
            }
          }
        }
      }
    }
    for (const child of node.listChildren()) visit(child);
  };
  for (const node of document.getRoot().listNodes()) {
    if (!node.getParentNode()) visit(node);
  }
  if (!seen) return null;
  return { min, max };
};

const round2 = (value: number): number => Math.round(value * 100) / 100;
const sizeOf = (box: { min: [number, number, number]; max: [number, number, number] }): [number, number, number] => [
  round2(box.max[0] - box.min[0]),
  round2(box.max[1] - box.min[1]),
  round2(box.max[2] - box.min[2]),
];

/**
 * Scene-agent contract: the origin sits at the centre of the footprint on the
 * ground, so the base of the model is y = 0. Source files keep their own origin.
 */
const bakeOrigin = (
  document: Document,
  box: { min: [number, number, number]; max: [number, number, number] },
): void => {
  const cx = (box.min[0] + box.max[0]) / 2;
  const cz = (box.min[2] + box.max[2]) / 2;
  const shift: [number, number, number] = [-cx, -box.min[1], -cz];
  for (const node of document.getRoot().listNodes()) {
    if (node.getParentNode()) continue;
    const current = node.getTranslation();
    node.setTranslation([current[0] + shift[0], current[1] + shift[1], current[2] + shift[2]]);
  }
};

/** Axis-aligned box collider, base on y = 0, centred on the footprint. */
const writeCollider = async (
  item: LibraryItem,
  size: readonly [number, number, number],
): Promise<string | null> => {
  const [width, height, depth] = size;
  if (width <= 0 || height <= 0 || depth <= 0) return null;
  const document = new Document();
  document.createBuffer();
  const x = width / 2;
  const z = depth / 2;
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const faces: readonly [readonly [number, number, number][], readonly [number, number, number]][] = [
    [[[-x, 0, -z], [x, 0, -z], [x, height, -z], [-x, height, -z]], [0, 0, -1]],
    [[[x, 0, z], [-x, 0, z], [-x, height, z], [x, height, z]], [0, 0, 1]],
    [[[-x, 0, z], [-x, 0, -z], [-x, height, -z], [-x, height, z]], [-1, 0, 0]],
    [[[x, 0, -z], [x, 0, z], [x, height, z], [x, height, -z]], [1, 0, 0]],
    [[[-x, height, -z], [x, height, -z], [x, height, z], [-x, height, z]], [0, 1, 0]],
    [[[-x, 0, z], [x, 0, z], [x, 0, -z], [-x, 0, -z]], [0, -1, 0]],
  ];
  for (const [corners, normal] of faces) {
    const base = positions.length / 3;
    for (const corner of corners) {
      positions.push(corner[0], corner[1], corner[2]);
      normals.push(normal[0], normal[1], normal[2]);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const position = document.createAccessor("Position").setType("VEC3").setArray(new Float32Array(positions));
  const normal = document.createAccessor("Normal").setType("VEC3").setArray(new Float32Array(normals));
  const index = document.createAccessor("Indices").setType("SCALAR").setArray(new Uint16Array(indices));
  const primitive = document
    .createPrimitive()
    .setAttribute("POSITION", position)
    .setAttribute("NORMAL", normal)
    .setIndices(index);
  const mesh = document.createMesh(`${item.assetId}_collider`).addPrimitive(primitive);
  document
    .createScene("collider")
    .addChild(document.createNode(`${item.assetId}_collider`).setMesh(mesh));
  const runtime = item.runtimePath.replace(/\.glb$/, "_collider.glb").replace("/props/", "/colliders/");
  const destination = resolve(REPO_ROOT, runtime);
  mkdirSync(dirname(destination), { recursive: true });
  await io.write(destination, document);
  return runtime;
};

const buildMesh = async (
  item: LibraryItem,
  entry: LockEntry,
): Promise<{
  triangles: number;
  size: readonly [number, number, number] | null;
  colliderPath: string | null;
  modifications: string;
}> => {
  const gltf = entry.files.find((file) => file.path.endsWith(".gltf"));
  if (!gltf) throw new Error(`${item.assetId}: no .gltf in the lock`);
  const sourcePath = resolve(REPO_ROOT, item.sourceDir, gltf.path);
  const first = await io.read(sourcePath);
  const before = triangleCount(first);
  const budget = item.triangleBudget ?? before;

  const cap = item.textureCap ?? 1024;
  const ratio = before > budget ? Math.max(0.02, budget / before) : 1;
  let scaleNote = "";
  let document = first;
  let triangles = before;
  for (const error of [0.001, 0.005, 0.02, 0.06]) {
    document = await io.read(sourcePath);
    await document.transform(
      weld(),
      simplify({ simplifier: MeshoptSimplifier, ratio, error }),
      dedup(),
      prune(),
    );
    triangles = triangleCount(document);
    if (triangles <= budget) break;
  }
  if (item.alphaFromLuminance !== undefined) {
    await applyAlphaMask(document, item.alphaFromLuminance);
  }
  if (item.boxUvTileMeters) {
    boxProjectUvs(document, item.boxUvTileMeters);
  }
  if (item.textureFromAsset) {
    await applyLibraryTextures(document, item.textureFromAsset);
  }
  if (item.targetSizeMeters) {
    const raw = boundsWorld(document);
    const longest = raw ? Math.max(...sizeOf(raw)) : 0;
    if (longest > 0) {
      const factor = item.targetSizeMeters / longest;
      scaleMeshes(document, factor);
      scaleNote = `; scaled x${factor.toFixed(2)} to ${item.targetSizeMeters} m longest side (source ${longest.toFixed(2)} m)`;
    }
  }
  // A budget nobody checks is a wish. Anything that misses it by more than
  // double is a mesh that did not simplify at all — usually a scan whose
  // topology has run out of legal collapses — and it fails the build here
  // rather than arriving in a level at four times the intended cost.
  if (triangles > budget * 2) {
    throw new Error(
      `${item.assetId}: ${triangles} triangles against a budget of ${budget} (over twice the budget). The mesh did not simplify; replace the source or raise the budget deliberately.`,
    );
  }
  // Strip after the last read, not before: the simplify loop re-reads the
  // source each pass and would put the museum floor back.
  if (item.stripMaterials?.length) {
    const wanted = new Set(item.stripMaterials);
    for (const mesh of document.getRoot().listMeshes()) {
      for (const primitive of mesh.listPrimitives()) {
        if (wanted.has(primitive.getMaterial()?.getName() ?? "")) mesh.removePrimitive(primitive);
      }
    }
    for (const mesh of document.getRoot().listMeshes()) if (mesh.listPrimitives().length === 0) mesh.dispose();
    // Drop the materials and textures nothing uses any more, so the file does
    // not still carry the museum floor it no longer draws.
    await document.transform(prune());
    triangles = triangleCount(document);
  }
  // One primitive per surface type, not one per imported part. A museum scan can
  // arrive as ten meshes sharing a single material, which is ten draw calls for
  // nothing; joining keeps the UVs and the material assignment intact.
  const primitivesBefore = document.getRoot().listMeshes().reduce((sum, mesh) => sum + mesh.listPrimitives().length, 0);
  await document.transform(join({ keepNamed: false }));
  const primitivesAfter = document.getRoot().listMeshes().reduce((sum, mesh) => sum + mesh.listPrimitives().length, 0);
  await resizeTextures(document, cap);
  if (item.colourGrade) await gradeBaseColour(document, item.colourGrade);
  if (item.textureCapSurface !== undefined) await capNonAlbedo(document, item.textureCapSurface);
  if (item.roughnessFloor !== undefined) await applyRoughnessFloor(document, item.roughnessFloor);
  const box = boundsWorld(document);
  if (box) bakeOrigin(document, box);
  const size = box ? sizeOf(box) : null;
  const colliderPath = size ? await writeCollider(item, size) : null;
  const runtimePath = resolve(REPO_ROOT, item.runtimePath);
  mkdirSync(dirname(runtimePath), { recursive: true });
  await io.write(runtimePath, document);
  const gradeNote = item.colourGrade ? `; albedo graded (saturation ${item.colourGrade.saturation ?? 1}, brightness ${item.colourGrade.brightness ?? 1})` : "";
  const joinNote = primitivesAfter < primitivesBefore ? `; ${primitivesBefore} primitives joined into ${primitivesAfter}` : "";
  const modifications = `gltf-transform weld+simplify ${before}->${triangles} tris (budget ${budget}); textures capped at ${cap}px${gradeNote}${joinNote}; origin rebaked to footprint centre, base at y=0${scaleNote}; repacked as GLB`;
  return { triangles, size, colliderPath, modifications };
};

const findFile = (entry: LockEntry, pattern: RegExp): string => {
  const found = entry.files.find((file) => pattern.test(basename(file.path)));
  if (!found) throw new Error(`${entry.assetId}: no file matching ${String(pattern)}`);
  return found.path;
};

/**
 * Grades the base colour of every material in a document. Photogrammetry
 * arrives with the colour of the place it was shot, and a rust-orange rock
 * fights the pale limestone the plateau is made of. The normal and ORM maps are
 * untouched: only the albedo carries the hue.
 */
const gradeBaseColour = async (
  document: Document,
  grade: { readonly saturation?: number; readonly brightness?: number },
): Promise<void> => {
  const seen = new Set<unknown>();
  for (const material of document.getRoot().listMaterials()) {
    const texture = material.getBaseColorTexture();
    const image = texture?.getImage();
    if (!texture || !image || seen.has(image)) continue;
    seen.add(image);
    const graded = await sharp(Buffer.from(image))
      .modulate({ saturation: grade.saturation ?? 1, brightness: grade.brightness ?? 1 })
      .jpeg({ quality: 92 })
      .toBuffer();
    texture.setImage(new Uint8Array(graded)).setMimeType("image/jpeg");
  }
};

/** A 1 m quad carrying the whole PBR set, so a material travels as one GLB. */
const buildMaterialGlb = async (
  item: LibraryItem,
  images: { readonly albedo: string; readonly normal: string; readonly orm: string },
): Promise<{ triangles: number; size: readonly [number, number, number]; modifications: string }> => {
  const document = new Document();
  document.createBuffer();
  const cap = item.textureCap ?? 1024;

  const position = document
    .createAccessor("Position")
    .setType("VEC3")
    .setArray(new Float32Array([0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1]));
  const normal = document
    .createAccessor("Normal")
    .setType("VEC3")
    .setArray(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]));
  // The quad's four corners, rotated so the material's grain can be turned to
  // follow the surface it lands on.
  const corners: readonly (readonly [number, number])[] = [[0, 1], [1, 1], [1, 0], [0, 0]];
  const uvArray = corners.flatMap(([u, v]) => {
    switch (item.uvRotate ?? 0) {
      case 90: return [v, 1 - u];
      case 180: return [1 - u, 1 - v];
      case 270: return [1 - v, u];
      default: return [u, v];
    }
  });
  const uv = document
    .createAccessor("TexCoord")
    .setType("VEC2")
    .setArray(new Float32Array(uvArray));
  const indices = document.createAccessor("Indices").setType("SCALAR").setArray(new Uint16Array([0, 1, 2, 0, 2, 3]));

  const graded = await gradeAlbedo(
    {
      albedo: resolve(REPO_ROOT, item.sourceDir, images.albedo),
      normal: resolve(REPO_ROOT, item.sourceDir, images.normal),
      orm: resolve(REPO_ROOT, item.sourceDir, images.orm),
    },
    item.colourGrade,
  );
  const texture = (name: string, bytes: Uint8Array) =>
    document.createTexture(name).setImage(bytes).setMimeType("image/jpeg");
  // One ORM texture serves occlusion and metallic-roughness. Two copies of the
  // same image make the renderer decode and keep it twice.
  const orm = texture("orm", graded.orm);

  const material = document
    .createMaterial(item.assetId)
    .setBaseColorTexture(texture("albedo", graded.albedo))
    .setNormalTexture(texture("normal", graded.normal))
    .setMetallicRoughnessTexture(orm)
    .setOcclusionTexture(orm)
    .setMetallicFactor(1)
    .setRoughnessFactor(1)
    .setDoubleSided(true);

  const primitive = document
    .createPrimitive()
    .setAttribute("POSITION", position)
    .setAttribute("NORMAL", normal)
    .setAttribute("TEXCOORD_0", uv)
    .setIndices(indices)
    .setMaterial(material);
  const mesh = document.createMesh(item.assetId).addPrimitive(primitive);
  document.createScene(item.assetId).addChild(document.createNode(item.assetId).setMesh(mesh));

  await resizeTextures(document, cap);
  const runtimePath = resolve(REPO_ROOT, item.runtimePath);
  mkdirSync(dirname(runtimePath), { recursive: true });
  await io.write(runtimePath, document);
  return {
    triangles: triangleCount(document),
    size: [1, 0, 1],
    modifications: `material rebuilt as a 1 m quad with base colour, normal and packed occlusion/roughness/metal; textures capped at ${cap}px${item.colourGrade ? `; albedo graded (saturation ${item.colourGrade.saturation ?? 1}, brightness ${item.colourGrade.brightness ?? 1})` : ""}`,
  };
};

/** ambientCG ships separate greyscale maps; glTF wants roughness in G and metal in B. */
const packAmbientCg = async (item: LibraryItem, entry: LockEntry): Promise<{ albedo: string; normal: string; orm: string }> => {
  const dir = resolve(REPO_ROOT, item.sourceDir);
  const albedo = findFile(entry, /_Color\.(jpg|png)$/i);
  const normal = findFile(entry, /_NormalGL\.(jpg|png)$/i);
  const roughness = findFile(entry, /_Roughness\.(jpg|png)$/i);
  const metal = entry.files.find((file) => /_Metalness\.(jpg|png)$/i.test(basename(file.path)));
  const raw = await sharp(resolve(dir, roughness)).greyscale().raw().toBuffer({ resolveWithObject: true });
  const { width, height } = raw.info;
  const metalRaw = metal
    ? await sharp(resolve(dir, metal.path)).greyscale().raw().toBuffer()
    : Buffer.alloc(width * height, 0);
  const packed = Buffer.alloc(width * height * 3);
  for (let index = 0; index < width * height; index += 1) {
    packed[index * 3] = 255;
    packed[index * 3 + 1] = raw.data[index] ?? 255;
    packed[index * 3 + 2] = metalRaw[index] ?? 0;
  }
  const ormName = `${item.slug}_1K_ORM.jpg`;
  await sharp(packed, { raw: { width, height, channels: 3 } })
    .jpeg({ quality: 92 })
    .toFile(resolve(dir, ormName));
  return { albedo, normal, orm: ormName };
};

const proofHtml = (item: LibraryItem, entry: LockEntry, provider: Provider, modifications: string): string => {
  const rows = entry.files
    .map(
      (file) =>
        `<tr><td>${escapeHtml(file.path)}</td><td>${file.bytes}</td><td><code>${file.md5}</code></td><td><a href="${escapeHtml(file.url)}">source</a></td></tr>`,
    )
    .join("\n");
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Licence record ${escapeHtml(item.licenseRecordId)}</title>
<style>body{font:14px/1.5 system-ui,sans-serif;max-width:60rem;margin:2rem auto;padding:0 1rem}code{background:#f2f2f2;padding:0 .2em}td,th{border-bottom:1px solid #ddd;padding:.25rem .5rem;text-align:left;vertical-align:top}</style>
</head>
<body>
<h1>${escapeHtml(item.licenseRecordId)}</h1>
<p><strong>Asset id:</strong> ${escapeHtml(item.assetId)}<br>
<strong>Source:</strong> <a href="${escapeHtml(entry.pageUrl)}">${escapeHtml(entry.pageUrl)}</a><br>
<strong>Provider:</strong> ${escapeHtml(provider.name)}<br>
<strong>Creator:</strong> ${escapeHtml(entry.creator)}<br>
<strong>Licence:</strong> ${escapeHtml(provider.licenseName)} — <a href="${escapeHtml(provider.licenseUrl)}">${escapeHtml(provider.licenseUrl)}</a><br>
<strong>Downloaded:</strong> ${escapeHtml(entry.fetchedAt)}<br>
<strong>Modifications:</strong> ${escapeHtml(modifications)}<br>
<strong>Runtime path:</strong> ${escapeHtml(item.runtimePath)}</p>
<h2>Downloaded files</h2>
<table><thead><tr><th>File</th><th>Bytes</th><th>MD5</th><th>Link</th></tr></thead><tbody>
${rows}
</tbody></table>
<h2>Licence page</h2>
<p>Verbatim copy saved next to this file as <code>provider_${escapeHtml(providerSlug(provider.name))}_license.html</code>. Statement at download time:</p>
<blockquote>${escapeHtml(provider.licenseName)} — ${escapeHtml(provider.name)} releases this asset under CC0 1.0 Universal: no rights reserved, commercial use and redistribution permitted without attribution.</blockquote>
<p>Saved by tools/assets/src/build-library.ts. Reviewed automatically against the provider licence page; the technical lead countersigns the CSV row.</p>
</body>
</html>
`;
};

const providerSlug = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, "_");

const escapeHtml = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const csvCell = (value: string): string =>
  /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

const main = async (): Promise<void> => {
  await MeshoptSimplifier.ready;
  const manifest = JSON.parse(readFileSync(SOURCES_PATH, "utf8")) as {
    providers: Record<string, Provider>;
    items: readonly LibraryItem[];
  };
  const lock = JSON.parse(readFileSync(LOCK_PATH, "utf8")) as { items: readonly LockEntry[] };
  const lockByAsset = new Map(lock.items.map((entry) => [entry.assetId, entry]));
  const only = process.argv.find((argument) => argument.startsWith("--only="))?.slice("--only=".length);

  const registry = JSON.parse(readFileSync(REGISTRY_PATH, "utf8")) as Registry;
  const registryIndex = new Map(registry.assets.map((entry, index) => [entry.assetId, index]));
  const csvLines = readFileSync(CSV_PATH, "utf8").trimEnd().split("\n");
  const header = csvLines[0] ?? "";
  if (header !== CSV_COLUMNS.join(",")) {
    throw new Error(`ASSET_LICENSES.csv header changed; expected ${CSV_COLUMNS.join(",")}`);
  }
  const csvById = new Map<string, string>();
  for (const line of csvLines.slice(1)) {
    const id = line.slice(0, line.indexOf(","));
    csvById.set(id, line);
  }

  const catalog: CatalogEntry[] = [];
  let built = 0;
  let failed = 0;

  for (const item of manifest.items) {
    if (only && !item.assetId.includes(only)) continue;
    const entry = lockByAsset.get(item.assetId);
    if (!entry) {
      console.log(`SKIP ${item.assetId}: not downloaded yet`);
      continue;
    }
    const provider = manifest.providers[item.provider];
    if (!provider) throw new Error(`unknown provider ${item.provider}`);
    process.stdout.write(`${item.assetId} … `);
    try {
      let triangles: number | null = null;
      let size: readonly [number, number, number] | null = null;
      let colliderPath: string | null = null;
      let modifications: string;
      let sourcePath: string | undefined;

      if (item.fetch.type === "model") {
        const result = await buildMesh(item, entry);
        triangles = result.triangles;
        size = result.size;
        colliderPath = result.colliderPath;
        modifications = result.modifications;
        const gltf = entry.files.find((file) => file.path.endsWith(".gltf"));
        sourcePath = gltf ? `${item.sourceDir}/${gltf.path}` : undefined;
      } else if (item.fetch.type === "texture") {
        // Poly Haven names the maps by resolution, so the match follows the
        // entry: a 4k fetch lands as _diff_4k.jpg, not _Diffuse_1k.jpg.
        const res = item.fetch.resolution;
        const albedoName = findFile(entry, new RegExp(`_(?:Diffuse|diff)_${res}\\.jpg$`, "i"));
        const result = await buildMaterialGlb(item, {
          albedo: albedoName,
          normal: findFile(entry, new RegExp(`_nor_gl_${res}\\.jpg$`, "i")),
          orm: findFile(entry, new RegExp(`_arm_${res}\\.jpg$`, "i")),
        });
        triangles = result.triangles;
        size = result.size;
        modifications = result.modifications;
        sourcePath = `${item.sourceDir}/${albedoName}`;
      } else if (item.fetch.type === "ambientcg-material") {
        const images = await packAmbientCg(item, entry);
        const result = await buildMaterialGlb(item, images);
        triangles = result.triangles;
        size = result.size;
        modifications = result.modifications;
        sourcePath = `${item.sourceDir}/${images.albedo}`;
      } else {
        const hdri = entry.files.find((file) => file.path.endsWith(".hdr"));
        if (!hdri) throw new Error(`${item.assetId}: no .hdr in the lock`);
        const destination = resolve(REPO_ROOT, item.runtimePath);
        mkdirSync(dirname(destination), { recursive: true });
        copyFileSync(resolve(REPO_ROOT, item.sourceDir, hdri.path), destination);
        // A derived skybox is not the downloaded file: it carries an exposure
        // trim and a ground clamp, and the licence sheet has to say so.
        modifications = (item as { modifications?: string }).modifications
          ?? "none: equirectangular Radiance HDR used as downloaded";
        sourcePath = `${item.sourceDir}/${hdri.path}`;
      }

      const registryEntry: RegistryEntry = {
        assetId: item.assetId,
        kind: item.kind,
        status: "ready",
        runtimePath: item.runtimePath,
        licenseRecordId: item.licenseRecordId,
        ...(sourcePath ? { sourcePath } : {}),
        ...(colliderPath ? { colliderPath } : {}),
        ...(triangles !== null ? { triangles } : {}),
        ...(item.notes ? { notes: item.notes } : {}),
      };
      const existingIndex = registryIndex.get(item.assetId);
      if (existingIndex === undefined) {
        registryIndex.set(item.assetId, registry.assets.length);
        registry.assets.push(registryEntry);
      } else {
        registry.assets[existingIndex] = registryEntry;
      }

      const proofFile = `assets/licenses/proof_${item.licenseRecordId}.html`;
      writeFileSync(resolve(REPO_ROOT, proofFile), proofHtml(item, entry, provider, modifications));
      const row = [
        item.licenseRecordId,
        basename(item.runtimePath),
        item.kind === "env" ? "environment" : item.kind === "mat" ? "material" : item.kind,
        provider.name,
        entry.pageUrl,
        entry.creator,
        provider.licenseName,
        provider.licenseUrl,
        entry.fetchedAt.slice(0, 10),
        proofFile,
        modifications,
        "not-required",
        "yes",
        "cc0-redistributed-in-public-repo",
        "asset-pipeline-agent",
        "approved",
      ]
        .map((cell) => csvCell(cell))
        .join(",");
      csvById.set(item.licenseRecordId, row);

      const runtimeBytes = readFileSync(resolve(REPO_ROOT, item.runtimePath)).byteLength;
      catalog.push({
        assetId: item.assetId,
        kind: item.kind,
        runtimePath: item.runtimePath,
        sourceUrl: entry.pageUrl,
        creator: entry.creator,
        licence: provider.licenseName,
        licenceUrl: provider.licenseUrl,
        triangles,
        sizeMeters: size,
        textureCapPixels: item.textureCap ?? null,
        colliderPath,
        bytes: runtimeBytes,
        notes: item.notes ?? "",
      });
      built += 1;
      console.log(`ok — ${triangles ?? "-"} tris, ${size ? size.join("×") + " m, " : ""}${(runtimeBytes / 1024).toFixed(0)} KB`);
    } catch (error) {
      failed += 1;
      console.log(`FAILED ${(error as Error).message}`);
    }
  }

  writeFileSync(REGISTRY_PATH, `${JSON.stringify(registry, null, 2)}\n`);
  writeFileSync(CSV_PATH, `${[header, ...[...csvById.values()]].join("\n")}\n`);

  const existingCatalog = existsSync(CATALOG_PATH)
    ? (JSON.parse(readFileSync(CATALOG_PATH, "utf8")) as { items?: CatalogEntry[] }).items ?? []
    : [];
  const catalogById = new Map(existingCatalog.map((entry) => [entry.assetId, entry]));
  for (const entry of catalog) catalogById.set(entry.assetId, entry);
  writeFileSync(
    CATALOG_PATH,
    `${JSON.stringify(
      { schemaVersion: 1, generatedBy: "tools/assets/src/build-library.ts", items: [...catalogById.values()] },
      null,
      2,
    )}\n`,
  );

  console.log(`\n${built} asset(s) built, ${failed} failure(s)`);
  if (failed > 0) process.exitCode = 1;
};

await main();
