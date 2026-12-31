/**
 * Every sky the registry ships must actually parse into a texture.
 *
 * This exists because of a real, silent failure: a flat (non-RLE) Radiance file
 * whose payload is not exactly `width * height * 4` bytes makes the engine's
 * `HdrParser` return nothing, and the asset layer then hands back a default
 * 4x4 zero texture - no error, no console line, no exception. The sky is simply
 * black, and the only place that was visible was a photograph of a packaged
 * Windows build.
 *
 * The RLE path does not have that requirement, so one file in a set can work
 * while another fails, which is exactly how it read from the outside: "the
 * lighting HDR loads, the skybox HDR does not".
 *
 * Parsing is done with the engine's own parser, in Node, through the same
 * `texture` handler the app uses. No GPU is needed: `NullGraphicsDevice` is a
 * real device object that creates real textures.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { parseRadianceRgbe } from "../../packages/game-runtime/src/visuals/atmosphere.js";

const REPO_ROOT = resolve(import.meta.dirname, "../..");
/**
 * The engine, resolved from the package that depends on it. pnpm keeps
 * playcanvas in the store and links it only into @echo/game-runtime, so a bare
 * "playcanvas" import does not resolve from the repository root - and a path
 * spelled out under node_modules/.pnpm would name one version forever.
 */
const requireFromRuntime = createRequire(join(REPO_ROOT, "packages/game-runtime/package.json"));
// The package's exports map covers "./build/*", so the bundled ESM build is
// addressable by name; its package.json is not.
const ENGINE_URL = pathToFileURL(requireFromRuntime.resolve("playcanvas/build/playcanvas.mjs")).href;
interface Engine {
  readonly NullGraphicsDevice: new (canvas: unknown) => unknown;
  readonly Application: new (canvas: unknown, options: { graphicsDevice: unknown }) => { assets: unknown };
}
const pc = (await import(ENGINE_URL)) as unknown as Engine;

interface RegistryEntry {
  readonly assetId: string;
  readonly kind: string;
  readonly status: string;
  readonly runtimePath?: string;
}

const registry = JSON.parse(readFileSync(join(REPO_ROOT, "assets/manifests/asset-registry.json"), "utf8")) as
  | { assets: RegistryEntry[] }
  | RegistryEntry[];
const entries: RegistryEntry[] = Array.isArray(registry) ? registry : registry.assets;
const skies = entries.filter((entry) => entry.kind === "sky" && entry.status === "ready" && entry.runtimePath !== undefined);

/** The smallest thing PlayCanvas needs to build a device and its texture handler. */
const makeApp = (): { assets: unknown } => {
  const canvas = {
    width: 4,
    height: 4,
    getContext: () => null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    style: {},
  };
  const device = new pc.NullGraphicsDevice(canvas);
  return new pc.Application(canvas, { graphicsDevice: device });
};

const hdrParser = (app: { assets: unknown }): { parse: (data: ArrayBuffer) => { width: number; height: number; levels: Uint8Array[] } | null } => {
  const loader = (app.assets as unknown as { loader: { _handlers?: Record<string, unknown>; handlers?: Record<string, unknown> } }).loader;
  const handlers = loader._handlers ?? loader.handlers ?? {};
  const texture = Object.values(handlers).find((handler) => (handler as { handlerType?: string }).handlerType === "texture") as
    | { parsers: { constructor: { name: string }; parse?: (data: ArrayBuffer) => unknown }[] }
    | undefined;
  const parser = texture?.parsers.find((candidate) => candidate.constructor.name.includes("Hdr"));
  if (parser === undefined || typeof parser.parse !== "function") throw new Error("the engine's HDR parser was not found on the texture handler");
  return parser as unknown as { parse: (data: ArrayBuffer) => { width: number; height: number; levels: Uint8Array[] } | null };
};

describe("sky assets", () => {
  it("finds the registered skies", () => {
    expect(skies.length).toBeGreaterThan(5);
  });

  it("parses every registered sky into a texture with data in it", () => {
    const app = makeApp();
    const parser = hdrParser(app);
    const failures: string[] = [];
    for (const sky of skies) {
      const path = join(REPO_ROOT, sky.runtimePath as string);
      const bytes = readFileSync(path);
      const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      const parsed = parser.parse(buffer);
      if (parsed === null) {
        // The engine's answer when the payload length is not exactly right: the
        // asset would become a 4x4 zero texture and the sky would be black.
        failures.push(`${sky.assetId}: the engine's HDR parser returned nothing (${bytes.length} bytes)`);
        continue;
      }
      if (parsed.width < 64 || parsed.height < 32) {
        failures.push(`${sky.assetId}: parsed to ${parsed.width}x${parsed.height}, too small to be a sky`);
        continue;
      }
      const level0 = parsed.levels[0];
      if (level0 === undefined || level0.byteLength !== parsed.width * parsed.height * 4) {
        failures.push(`${sky.assetId}: level 0 is ${level0?.byteLength ?? 0} bytes, expected ${parsed.width * parsed.height * 4}`);
        continue;
      }
      if (!level0.some((value) => value !== 0)) failures.push(`${sky.assetId}: level 0 is all zero, the sky would draw black`);
    }
    expect(failures).toEqual([]);
  });
});

describe("the runtime's own Radiance reader", () => {
  it("agrees with the engine on every registered sky", () => {
    const app = makeApp();
    const parser = hdrParser(app);
    for (const sky of skies) {
      const bytes = readFileSync(join(REPO_ROOT, sky.runtimePath as string));
      const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      const engine = parser.parse(buffer);
      const own = parseRadianceRgbe(new Uint8Array(buffer));
      expect(own, `${sky.assetId}: our reader declined a file the engine accepted`).not.toBeNull();
      expect(own?.width).toBe(engine?.width);
      expect(own?.height).toBe(engine?.height);
      expect(own?.rgbe.byteLength).toBe((engine?.width ?? 0) * (engine?.height ?? 0) * 4);
      expect(own?.rgbe.some((value) => value !== 0)).toBe(true);
    }
  });

  it("reads a flat file the engine declines because of one extra byte", () => {
    // This is the failure this reader exists for: the engine requires the flat
    // payload to be exactly width * height * 4 and returns nothing otherwise,
    // and the asset layer turns that into a default 4x4 zero texture.
    const clean = readFileSync(join(REPO_ROOT, "assets/runtime/env/sky/dawn_desert_01_groundclamp.hdr"));
    const padded = new Uint8Array(clean.byteLength + 1);
    padded.set(clean, 0);
    const engine = hdrParser(makeApp()).parse(padded.buffer as ArrayBuffer);
    expect(engine).toBeNull();
    const own = parseRadianceRgbe(padded);
    expect(own?.width).toBe(1024);
    expect(own?.height).toBe(512);
    expect(own?.rgbe.byteLength).toBe(1024 * 512 * 4);
  });

  it("declines an HTML body, which is what a host's fallback page looks like", () => {
    const html = new TextEncoder().encode("<!doctype html><html><body>not a sky</body></html>");
    expect(parseRadianceRgbe(html)).toBeNull();
  });

  it("reads a file whose line endings were converted, which is the size the packaged app actually received", () => {
    // The installed Windows build receives 2,097,206 bytes for a 2,097,202-byte
    // file. This file contains exactly four line feeds, all of them in its
    // header, so converting them to CRLF adds exactly four bytes - and the
    // engine then declines the file, because the payload is no longer exactly
    // width * height * 4.
    const clean = readFileSync(join(REPO_ROOT, "assets/runtime/env/sky/dawn_desert_01_groundclamp.hdr"));
    const crlf = Buffer.from(clean.toString("latin1").replace(/\n/g, "\r\n"), "latin1");
    expect(crlf.byteLength).toBe(2_097_206);
    expect(clean.toString("latin1").split("\n").length - 1).toBe(4);
    const own = parseRadianceRgbe(new Uint8Array(crlf));
    expect(own?.width).toBe(1024);
    expect(own?.height).toBe(512);
    expect(own?.rgbe.byteLength).toBe(1024 * 512 * 4);
    expect(own?.rgbe.some((value) => value !== 0)).toBe(true);
  });
});
