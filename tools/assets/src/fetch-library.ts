/**
 * Downloads the curated CC0 library described by
 * `assets/manifests/library-sources.json` into `assets/source/<provider>_<slug>/`.
 *
 * Nothing here touches the runtime tree: this step only fetches the source
 * files, records their checksums, and saves the licence evidence that
 * `build-library.ts` turns into CSV rows and proof files.
 *
 * Run: pnpm fetch:library   (needs network; skip it in CI)
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const SOURCES_PATH = resolve(REPO_ROOT, "assets/manifests/library-sources.json");
const LOCK_PATH = resolve(REPO_ROOT, "assets/manifests/library-lock.json");
const LICENSE_DIR = resolve(REPO_ROOT, "assets/licenses");

interface Provider {
  readonly name: string;
  readonly licenseName: string;
  readonly licenseUrl: string;
  readonly licensePage: string;
  readonly apiBase: string;
}

interface FetchSpec {
  readonly type: "model" | "texture" | "hdri" | "ambientcg-material" | "ambientcg-hdri" | "manual";
  readonly resolution: string;
  readonly maps?: readonly string[];
  /** Optional sharper resolution for the height map only. */
  readonly dispResolution?: string;
}

interface LibraryItem {
  readonly assetId: string;
  readonly kind: string;
  readonly provider: string;
  readonly slug: string;
  readonly licenseRecordId: string;
  readonly runtimePath: string;
  readonly sourceDir: string;
  readonly fetch: FetchSpec;
  readonly triangleBudget?: number;
  readonly textureCap?: number;
  readonly notes?: string;
}

interface LibraryManifest {
  readonly schemaVersion: number;
  readonly providers: Record<string, Provider>;
  readonly items: readonly LibraryItem[];
}

interface FetchedFile {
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
  readonly files: readonly FetchedFile[];
  readonly fetchedAt: string;
}

const md5 = (bytes: Buffer): string => createHash("md5").update(bytes).digest("hex");

const download = async (url: string, destination: string): Promise<Buffer> => {
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok) throw new Error(`${response.status} ${response.statusText} for ${url}`);
  const buffer = Buffer.from(await response.arrayBuffer());
  mkdirSync(dirname(destination), { recursive: true });
  writeFileSync(destination, buffer);
  return buffer;
};

const polyHavenFiles = async (slug: string): Promise<Record<string, any>> => {
  const response = await fetch(`https://api.polyhaven.com/files/${slug}`);
  if (!response.ok) throw new Error(`polyhaven files ${slug}: ${response.status}`);
  return (await response.json()) as Record<string, any>;
};

const polyHavenInfo = async (slug: string): Promise<Record<string, any>> => {
  const response = await fetch(`https://api.polyhaven.com/info/${slug}`);
  if (!response.ok) return {};
  return (await response.json()) as Record<string, any>;
};

const creators = (info: Record<string, any>): string => {
  const authors = info["authors"] as Record<string, string> | undefined;
  if (!authors) return "Poly Haven";
  const names = Object.keys(authors);
  return names.length > 0 ? names.join(", ") : "Poly Haven";
};

const recordFile = (lock: FetchedFile[], relativePath: string, url: string, bytes: Buffer): void => {
  lock.push({ path: relativePath, url, bytes: bytes.byteLength, md5: md5(bytes) });
};

const fetchPolyHavenModel = async (item: LibraryItem, dir: string): Promise<FetchedFile[]> => {
  const files = await polyHavenFiles(item.slug);
  const variant = files["gltf"]?.[item.fetch.resolution]?.["gltf"];
  if (!variant) throw new Error(`no gltf ${item.fetch.resolution} for ${item.slug}`);
  const lock: FetchedFile[] = [];
  const gltfName = basename(new URL(variant.url as string).pathname);
  const gltfBytes = await download(variant.url as string, resolve(dir, gltfName));
  recordFile(lock, gltfName, variant.url as string, gltfBytes);
  const includes = (variant.include ?? {}) as Record<string, { url: string }>;
  for (const [relativePath, entry] of Object.entries(includes)) {
    const bytes = await download(entry.url, resolve(dir, relativePath));
    recordFile(lock, relativePath, entry.url, bytes);
  }
  return lock;
};

const fetchPolyHavenTexture = async (item: LibraryItem, dir: string): Promise<FetchedFile[]> => {
  const files = await polyHavenFiles(item.slug);
  const lock: FetchedFile[] = [];
  for (const map of item.fetch.maps ?? []) {
    // The height map drives displaced geometry, so it can be fetched sharper
    // than the maps glTF carries.
    const resolution = map === "Displacement" ? item.fetch.dispResolution ?? item.fetch.resolution : item.fetch.resolution;
    const entry = files[map]?.[resolution]?.["jpg"];
    if (!entry) throw new Error(`no ${map} ${resolution} jpg for ${item.slug}`);
    const name = `${item.slug}_${map}_${resolution}.jpg`;
    const bytes = await download(entry.url as string, resolve(dir, name));
    recordFile(lock, name, entry.url as string, bytes);
  }
  return lock;
};

const fetchPolyHavenHdri = async (item: LibraryItem, dir: string): Promise<FetchedFile[]> => {
  const files = await polyHavenFiles(item.slug);
  const entry = files["hdri"]?.[item.fetch.resolution]?.["hdr"];
  if (!entry) throw new Error(`no hdr ${item.fetch.resolution} for ${item.slug}`);
  const name = `${item.slug}_${item.fetch.resolution}.hdr`;
  const bytes = await download(entry.url as string, resolve(dir, name));
  return [{ path: name, url: entry.url as string, bytes: bytes.byteLength, md5: md5(bytes) }];
};

const fetchAmbientCg = async (item: LibraryItem, dir: string, keep: RegExp): Promise<FetchedFile[]> => {
  const response = await fetch(
    `https://ambientcg.com/api/v2/full_json?id=${encodeURIComponent(item.slug)}&include=downloadData`,
  );
  if (!response.ok) throw new Error(`ambientCG ${item.slug}: ${response.status}`);
  const payload = (await response.json()) as any;
  const asset = payload.foundAssets?.[0];
  if (!asset) throw new Error(`ambientCG has no asset ${item.slug}`);
  const downloads = asset.downloadFolders?.default?.downloadFiletypeCategories?.zip?.downloads ?? [];
  const wanted = downloads.find((entry: any) =>
    String(entry.attribute ?? "").includes(item.fetch.resolution),
  );
  if (!wanted) throw new Error(`ambientCG ${item.slug}: no ${item.fetch.resolution} zip`);
  const zipName = basename(new URL(wanted.downloadLink as string).pathname);
  await download(wanted.downloadLink as string, resolve(dir, zipName));
  execFileSync("unzip", ["-o", "-q", "-j", resolve(dir, zipName), "-d", dir]);
  rmSync(resolve(dir, zipName));
  // ambientCG ships engine scaffolding (blend, mtlx, usdc, previews, DX normals,
  // displacement). The pipeline needs the five maps glTF can actually carry.
  for (const name of readdirSync(dir)) {
    if (!keep.test(name)) rmSync(resolve(dir, name), { force: true, recursive: true });
  }
  // ambientCG publishes skies as EXR only. This engine build has no EXR
  // parser, so derive the Radiance HDR the runtime loads and keep the EXR
  // beside it as the untouched source.
  if (keep.source.includes("hdr") && !readdirSync(dir).some((name) => name.toLowerCase().endsWith(".hdr"))) {
    const exr = readdirSync(dir).find((name) => name.toLowerCase().endsWith(".exr"));
    if (!exr) throw new Error(`${item.slug}: neither .hdr nor .exr in the archive`);
    const hdrName = exr.replace(/\.exr$/i, ".hdr");
    execFileSync("magick", [resolve(dir, exr), "-define", "hdr:exposure=1", resolve(dir, hdrName)]);
  }
  const files: FetchedFile[] = [];
  for (const name of readdirSync(dir)) {
    if (name.toLowerCase().endsWith(".zip")) continue;
    const bytes = readFileSync(resolve(dir, name));
    files.push({ path: name, url: `${wanted.downloadLink as string}#${name}`, bytes: bytes.byteLength, md5: md5(bytes) });
  }
  return files;
};

const licenceText = async (provider: Provider): Promise<string> => {
  const response = await fetch(provider.licensePage);
  const html = await response.text();
  mkdirSync(LICENSE_DIR, { recursive: true });
  writeFileSync(resolve(LICENSE_DIR, `provider_${provider.name.toLowerCase().replace(/[^a-z0-9]+/g, "_")}_license.html`), html);
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
  return text.slice(0, 4000);
};

const main = async (): Promise<void> => {
  const manifest = JSON.parse(readFileSync(SOURCES_PATH, "utf8")) as LibraryManifest;
  const only = process.argv.find((argument) => argument.startsWith("--only="))?.slice("--only=".length);
  const existing: { items?: LockEntry[] } = existsSync(LOCK_PATH)
    ? (JSON.parse(readFileSync(LOCK_PATH, "utf8")) as { items?: LockEntry[] })
    : {};
  const merged = new Map<string, LockEntry>();
  for (const entry of existing.items ?? []) merged.set(entry.assetId, entry);
  const licenceCache = new Map<string, string>();
  // Keep one verbatim copy of each provider licence page on disk, whether or
  // not any item needs re-downloading this run.
  for (const [key, provider] of Object.entries(manifest.providers)) {
    const file = resolve(
      LICENSE_DIR,
      `provider_${provider.name.toLowerCase().replace(/[^a-z0-9]+/g, "_")}_license.html`,
    );
    if (!existsSync(file)) licenceCache.set(key, await licenceText(provider));
  }
  let failures = 0;
  let fetched = 0;
  let skipped = 0;

  for (const item of manifest.items) {
    if (only && !item.assetId.includes(only)) continue;
    const provider = manifest.providers[item.provider];
    if (!provider) throw new Error(`unknown provider ${item.provider}`);
    const dir = resolve(REPO_ROOT, item.sourceDir);
    const cached = merged.get(item.assetId);
    if (cached && cached.files.every((file) => existsSync(resolve(dir, file.path)))) {
      skipped += 1;
      continue;
    }
    mkdirSync(dir, { recursive: true });
    process.stdout.write(`${item.assetId} … `);
    try {
      let files: FetchedFile[];
      let pageUrl: string;
      let creator: string;
      if (item.fetch.type === "model") {
        files = await fetchPolyHavenModel(item, dir);
        pageUrl = `https://polyhaven.com/a/${item.slug}`;
        creator = creators(await polyHavenInfo(item.slug));
      } else if (item.fetch.type === "texture") {
        files = await fetchPolyHavenTexture(item, dir);
        pageUrl = `https://polyhaven.com/a/${item.slug}`;
        creator = creators(await polyHavenInfo(item.slug));
      } else if ((item.fetch.type as string) === "manual") {
        // A pack that is only offered through a click - itch's free downloads
        // sign a URL per session - cannot be fetched unattended. The sources are
        // committed instead, and this checks they are there rather than
        // pretending to download them.
        const spec = item.fetch as unknown as { files: string[]; pageUrl: string };
        const missing = spec.files.filter((file) => !existsSync(resolve(dir, file)));
        if (missing.length > 0) {
          throw new Error(`manual download missing: ${missing.join(", ")} - get the archive from ${spec.pageUrl}`);
        }
        files = spec.files.map((file) => ({ path: file, url: spec.pageUrl, bytes: 0, md5: "" }));
        pageUrl = spec.pageUrl;
        creator = "Quaternius";
      } else if (item.fetch.type === "hdri") {
        files = await fetchPolyHavenHdri(item, dir);
        pageUrl = `https://polyhaven.com/a/${item.slug}`;
        creator = creators(await polyHavenInfo(item.slug));
      } else {
        const keep =
          item.fetch.type === "ambientcg-hdri"
            ? /(\.hdr|\.exr)$/i
            : /_(Color|NormalGL|Roughness|AmbientOcclusion|Metalness)\.(jpg|png)$/i;
        files = await fetchAmbientCg(item, dir, keep);
        pageUrl = `https://ambientcg.com/a/${item.slug}`;
        creator = "ambientCG";
      }
      if (!licenceCache.has(item.provider)) licenceCache.set(item.provider, await licenceText(provider));
      merged.set(item.assetId, {
        assetId: item.assetId,
        slug: item.slug,
        provider: item.provider,
        sourceDir: item.sourceDir,
        pageUrl,
        creator,
        licenseRecordId: item.licenseRecordId,
        files,
        fetchedAt: new Date().toISOString(),
      });
      fetched += 1;
      const bytes = files.reduce((sum, file) => sum + file.bytes, 0);
      console.log(`${files.length} file(s), ${(bytes / 1024 / 1024).toFixed(2)} MB`);
    } catch (error) {
      failures += 1;
      console.log(`FAILED ${(error as Error).message}`);
    }
  }

  writeFileSync(
    LOCK_PATH,
    `${JSON.stringify({ schemaVersion: 1, items: [...merged.values()].sort((a, b) => a.assetId.localeCompare(b.assetId)) }, null, 2)}\n`,
  );
  console.log(`\n${fetched} item(s) fetched, ${skipped} already present, ${failures} failure(s). Lock written to assets/manifests/library-lock.json`);
  if (failures > 0) process.exitCode = 1;
};

await main();
