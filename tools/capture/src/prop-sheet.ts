/**
 * Renders every mesh asset on its own against a neutral background at true
 * scale, so a person can look at each one before it goes in the level.
 *
 * One camera, one light, one 1 m reference cube and a ground plane for every
 * shot: nothing is re-framed per model, so a trowel looks small next to a
 * ladder. The reference cube sits at x = +1.6 m, its base on the ground.
 *
 * Run: pnpm props:sheet [-- --only=crate] [--close] [--yaw=90] [--size=1440x1080]
 */
import { createServer } from "node:http";
import { createReadStream, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { launch } from "./browser.js";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const RUNTIME_DIR = resolve(REPO_ROOT, "assets/runtime");
const CATALOG_PATH = resolve(REPO_ROOT, "assets/manifests/asset-catalog.json");
const OUT_DIR = process.env["PROP_SHEET_DIR"] ?? resolve(REPO_ROOT, "reports/props");
const PORT = 4381;

/** The engine's ESM build, found in the pnpm store without asking the package. */
const findPlayCanvas = (): string => {
  const store = resolve(REPO_ROOT, "node_modules/.pnpm");
  const match = readdirSync(store).find((entry) => entry.startsWith("playcanvas@"));
  if (!match) throw new Error("playcanvas is not installed");
  return resolve(store, match, "node_modules/playcanvas/build/playcanvas.mjs");
};
const PLAY_CANVAS = findPlayCanvas();

const MIME: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".glb": "model/gltf-binary",
  ".hdr": "application/octet-stream",
  ".json": "application/json",
};

interface CatalogItem {
  readonly assetId: string;
  readonly kind: string;
  readonly runtimePath: string;
  readonly sizeMeters: readonly [number, number, number] | null;
}

const PAGE = `<!doctype html>
<html><head><meta charset="utf-8"><style>
  html,body{margin:0;height:100%;background:#2c2c2e;overflow:hidden}
  canvas{display:block;width:100%;height:100%}
</style></head><body>
<script type="module">
import * as pc from "/playcanvas.mjs";
const params = new URLSearchParams(location.search);
const assetUrl = params.get("asset");
const close = params.get("close") === "1";
const yaw = Number(params.get("yaw") ?? "0");

const canvas = document.createElement("canvas");
document.body.appendChild(canvas);

const app = new pc.Application(canvas, {});
app.setCanvasFillMode(pc.FILLMODE_FILL_WINDOW);
app.setCanvasResolution(pc.RESOLUTION_AUTO);
app.graphicsDevice.maxPixelRatio = 1;

const grey = new pc.StandardMaterial();
grey.diffuse = new pc.Color(0.34, 0.34, 0.35);
grey.useMetalness = false;
grey.roughness = 0.9;
grey.update();

const ground = new pc.Entity("ground");
ground.addComponent("render", { type: "plane", material: grey });
ground.setLocalScale(12, 1, 12);
ground.setPosition(0, 0, 0);
app.root.addChild(ground);

// 1 m reference cube, base on the ground, beside the model.
const reference = new pc.Entity("reference");
reference.addComponent("render", { type: "box", material: grey });
reference.setLocalScale(1, 1, 1);
reference.setPosition(1.6, 0.5, 0);
app.root.addChild(reference);

const camera = new pc.Entity("camera");
camera.addComponent("camera", {
  clearColor: new pc.Color(0.17, 0.17, 0.18),
  fov: 38,
  nearClip: 0.01,
  farClip: 200,
});
camera.setPosition(3.4, 1.9, 3.4);
camera.lookAt(0, 0.55, 0);
app.root.addChild(camera);

const sun = new pc.Entity("sun");
sun.addComponent("light", { type: "directional", intensity: 1.5, castShadows: false, color: new pc.Color(1, 0.97, 0.92) });
sun.setEulerAngles(48, 35, 0);
app.root.addChild(sun);
const fill = new pc.Entity("fill");
fill.addComponent("light", { type: "directional", intensity: 0.5, castShadows: false, color: new pc.Color(0.7, 0.78, 0.95) });
fill.setEulerAngles(20, -140, 0);
app.root.addChild(fill);

app.start();

let frames = 0;
app.on("update", () => {
  frames += 1;
  if (frames === 4) window.__READY__ = true;
});

app.assets.loadFromUrl(assetUrl, "container", (error, asset) => {
  if (error) { window.__ERROR__ = String(error); return; }
  const entity = asset.resource.instantiateRenderEntity();
  if (yaw) entity.setEulerAngles(0, yaw, 0);
  app.root.addChild(entity);
  if (!close) return;
  // Close mode: frame the model itself so the surface and silhouette can be
  // judged; the 1 m cube would only be in the way.
  reference.enabled = false;
  const box = new pc.BoundingBox();
  let first = true;
  entity.forEach((node) => {
    const render = node.render;
    if (!render) return;
    for (const instance of render.meshInstances) {
      if (first) { box.copy(instance.aabb); first = false; } else { box.add(instance.aabb); }
    }
  });
  if (first) return;
  const size = Math.max(box.halfExtents.x, box.halfExtents.y, box.halfExtents.z) * 2;
  const distance = Math.max(0.6, size * 2.4);
  const centre = box.center;
  camera.setPosition(centre.x + distance * 0.72, centre.y + distance * 0.55, centre.z + distance * 0.72);
  camera.lookAt(centre);
});
</script></body></html>`;

const serve = (): Promise<() => void> =>
  new Promise((done) => {
    const server = createServer((request, response) => {
      const url = new URL(request.url ?? "/", `http://127.0.0.1:${PORT}`);
      if (url.pathname === "/" || url.pathname === "/sheet.html") {
        response.writeHead(200, { "content-type": "text/html" });
        response.end(PAGE);
        return;
      }
      if (url.pathname === "/playcanvas.mjs") {
        response.writeHead(200, { "content-type": "text/javascript" });
        createReadStream(PLAY_CANVAS).pipe(response);
        return;
      }
      const file = resolve(REPO_ROOT, `.${url.pathname}`);
      if (!file.startsWith(RUNTIME_DIR) || !existsSync(file) || !statSync(file).isFile()) {
        response.writeHead(404);
        response.end("not found");
        return;
      }
      response.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" });
      createReadStream(file).pipe(response);
    });
    server.listen(PORT, "127.0.0.1", () => done(() => server.close()));
  });

const main = async (): Promise<void> => {
  const catalog = JSON.parse(await import("node:fs").then((fs) => fs.readFileSync(CATALOG_PATH, "utf8"))) as {
    items: readonly CatalogItem[];
  };
  const only = process.argv.find((argument) => argument.startsWith("--only="))?.slice("--only=".length);
  const close = process.argv.includes("--close");
  const yaw = process.argv.find((argument) => argument.startsWith("--yaw="))?.slice("--yaw=".length) ?? "0";
  // Optional larger frame, for looking closely at one model rather than at a sheet.
  const [shotWidth, shotHeight] = (
    process.argv.find((argument) => argument.startsWith("--size="))?.slice("--size=".length) ?? "720x540"
  )
    .split("x")
    .map(Number);
  // One named GLB, for looking at a variant that is not in the catalog (an LOD
  // tier, a candidate). Framing and lighting are the same as the sheet.
  const file = process.argv.find((argument) => argument.startsWith("--file="))?.slice("--file=".length);
  const items = file
    ? [
        {
          assetId: file.replace(/^.*\//, "").replace(/\.glb$/, ""),
          kind: "prop",
          runtimePath: file,
          sizeMeters: null,
        } as CatalogItem,
      ]
    : catalog.items
    .filter((item) => item.kind === "prop" || item.kind === "env" || item.kind === "mat")
    .filter((item) => !only || item.assetId.includes(only))
    .filter((item) => existsSync(resolve(REPO_ROOT, item.runtimePath)))
    .sort((a, b) => a.assetId.localeCompare(b.assetId));

  mkdirSync(OUT_DIR, { recursive: true });
  const stop = await serve();
  const { browser, page, consoleErrors } = await launch({ width: shotWidth ?? 720, height: shotHeight ?? 540 });
  let failures = 0;
  const rows: string[] = [];
  for (const item of items) {
    const url = `http://127.0.0.1:${PORT}/sheet.html?asset=/${item.runtimePath}${close ? "&close=1" : ""}&yaw=${yaw}`;
    await page.goto(url, { waitUntil: "load" });
    try {
      await page.waitForFunction("window.__READY__ === true || window.__ERROR__", null, { timeout: 20_000 });
      const error = (await page.evaluate("window.__ERROR__ ?? null")) as string | null;
      if (error) throw new Error(error);
      await page.waitForTimeout(150);
      const file = join(OUT_DIR, `${item.assetId.replace(/\./g, "_")}${close ? "_close" : ""}${yaw !== "0" ? `_yaw${yaw}` : ""}.png`);
      await page.screenshot({ path: file });
      rows.push(`${item.assetId} ${item.sizeMeters?.join("x") ?? "-"} ${file}`);
      console.log(`ok   ${item.assetId} — ${item.sizeMeters?.join(" x ") ?? "-"} m`);
    } catch (caught) {
      failures += 1;
      console.log(`FAIL ${item.assetId}: ${(caught as Error).message}`);
    }
  }
  await browser.close();
  stop();
  writeFileSync(join(OUT_DIR, "index.txt"), `${rows.join("\n")}\n`);
  if (consoleErrors.length > 0) console.log(`console errors: ${consoleErrors.slice(0, 3).join(" | ")}`);
  console.log(`\n${items.length - failures}/${items.length} rendered into ${OUT_DIR}`);
  if (failures > 0) process.exitCode = 1;
};

await main();
