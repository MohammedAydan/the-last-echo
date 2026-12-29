/**
 * Vite plugin: exposes repository data (levels/, assets/manifests/) to the
 * runtime at /data/* in dev, and copies it into the build output.
 *
 * Levels stay data on disk, not compiled modules, so a manifest can be edited
 * and reloaded without touching TypeScript, and the browser build and the Tauri
 * build serve byte-identical files.
 */
import { cpSync, createReadStream, existsSync, statSync } from "node:fs";
import { extname, join, normalize, resolve, sep } from "node:path";
import type { Plugin, ViteDevServer } from "vite";

const MIME: Readonly<Record<string, string>> = {
  ".json": "application/json; charset=utf-8",
};

export interface DataPluginOptions {
  /** Repository root that contains levels/ and assets/manifests/. */
  readonly repoRoot: string;
  /** URL prefix, default "data". */
  readonly prefix?: string;
}

const SAFE_SEGMENT = /^[A-Za-z0-9_.-]+$/;

export const echoDataPlugin = (options: DataPluginOptions): Plugin => {
  const prefix = options.prefix ?? "data";
  const levelsDir = join(options.repoRoot, "levels");
  // The baked levels the runtime actually fetches. Served in dev and copied into
  // the build by the same plugin as the storage levels, because the one thing that
  // must not happen is a build that serves the artifact while `vite dev` serves
  // something else.
  const bakedLevelsDir = join(options.repoRoot, "levels-baked");
  const manifestsDir = join(options.repoRoot, "assets", "manifests");
  const runtimeAssetsDir = join(options.repoRoot, "assets", "runtime");

  const resolveRequest = (url: string): string | null => {
    const path = url.split("?")[0] ?? "";
    const prefixWithSlash = `/${prefix}/`;
    if (!path.startsWith(prefixWithSlash)) return null;
    const relative = path.slice(prefixWithSlash.length);
    const segments = relative.split("/");
    if (segments.length === 0 || !segments.every((segment) => SAFE_SEGMENT.test(segment))) {
      return null;
    }
    const root =
      segments[0] === "levels"
        ? levelsDir
        : segments[0] === "levels-baked"
          ? bakedLevelsDir
          : segments[0] === "manifests"
            ? manifestsDir
            : null;
    if (root === null) return null;
    const candidate = resolve(root, segments.slice(1).join(sep));
    const normalizedRoot = normalize(root + sep);
    if (!candidate.startsWith(normalizedRoot)) return null;
    return existsSync(candidate) && statSync(candidate).isFile() ? candidate : null;
  };

  return {
    name: "echo-data",
    configureServer(server: ViteDevServer) {
      server.middlewares.use((req, res, next) => {
        const url = req.url ?? "";
        if (url.startsWith("/assets/runtime/")) {
          const candidate = resolve(runtimeAssetsDir, url.slice("/assets/runtime/".length).split("?")[0] ?? "");
          if (candidate.startsWith(runtimeAssetsDir) && existsSync(candidate) && statSync(candidate).isFile()) {
            res.setHeader("Content-Type", "model/gltf-binary");
            createReadStream(candidate).pipe(res);
            return;
          }
        }
        const file = req.url === undefined ? null : resolveRequest(req.url);
        if (file === null) {
          next();
          return;
        }
        res.setHeader("Content-Type", MIME[extname(file)] ?? "application/octet-stream");
        res.setHeader("Cache-Control", "no-store");
        createReadStream(file).pipe(res);
      });
    },
    writeBundle(bundleOptions) {
      const outDir = bundleOptions.dir;
      if (outDir === undefined) return;
      const dataRoot = join(outDir, prefix);
      cpSync(levelsDir, join(dataRoot, "levels"), { recursive: true });
      // Fails the build loudly when the bake has not run, rather than shipping a
      // build whose every level request 404s.
      cpSync(bakedLevelsDir, join(dataRoot, "levels-baked"), { recursive: true });
      cpSync(manifestsDir, join(dataRoot, "manifests"), { recursive: true });
      cpSync(runtimeAssetsDir, join(outDir, "assets", "runtime"), { recursive: true });
    },
  };
};
