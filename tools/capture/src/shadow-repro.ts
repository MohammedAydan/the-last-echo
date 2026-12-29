/**
 * The smallest scene that can cast a shadow, captured in CI.
 *
 * Nothing from the level, no scene loader, no bake: one ground plane, one box
 * above it, one directional light that casts, one camera. If this frame shows a
 * shadow, the engine can cast one under the software renderer and the fault is
 * in our scene. If it shows none, the software renderer cannot cast shadows at
 * all, and no pixel-based shadow gate can ever be honest in CI.
 *
 * The frame is measured with the same table the level captures print, so the
 * two are directly comparable.
 */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import sharp from "sharp";
import { launch } from "./browser.js";
import { REPO_ROOT, REPORTS_DIR } from "./paths.js";

const PORT = 4188;
const PLAYCANVAS = resolve(REPO_ROOT, "packages/game-runtime/node_modules/playcanvas/build/playcanvas.mjs");
const stages = (process.argv.find((arg) => arg.startsWith("--stages="))?.split("=")[1] ?? "1,2,3,4,5")
  .split(",").map((value) => Number(value)).filter((value) => Number.isFinite(value));

const PAGE = `<!doctype html>
<html><head><meta charset="utf-8"><style>html,body{margin:0;height:100%;overflow:hidden}canvas{display:block;width:100%;height:100%}</style></head>
<body><script type="module">
import * as pc from "/playcanvas.mjs";
const STAGE = Number(new URLSearchParams(location.search).get("stage") ?? "1");

const canvas = document.createElement("canvas");
document.body.appendChild(canvas);

const app = new pc.Application(canvas, {});
app.setCanvasFillMode(pc.FILLMODE_FILL_WINDOW);
app.setCanvasResolution(pc.RESOLUTION_AUTO);
app.graphicsDevice.maxPixelRatio = 1;
app.start();

// One light, casting, at 45 degrees so the shadow lands beside the box.
const sun = new pc.Entity("sun");
// Stage 1 is the plain repro. From stage 2 the sun is the level's own sun,
// setting for setting, so a change in the frame is a change in the light.
sun.addComponent("light", STAGE >= 2
  ? {
      type: "directional",
      color: new pc.Color(1, 0.94, 0.88),
      intensity: 1.05,
      castShadows: true,
      shadowType: pc.SHADOW_PCF3,
      shadowResolution: 2048,
      shadowDistance: 32,
      shadowBias: 0.2,
      normalOffsetBias: 0.05,
    }
  : {
      type: "directional",
      color: new pc.Color(1, 1, 1),
      intensity: 2,
      castShadows: true,
      shadowType: pc.SHADOW_PCF3,
      shadowResolution: 1024,
      shadowDistance: 20,
      shadowBias: 0.2,
      normalOffsetBias: 0.05,
    });
if (STAGE >= 2) sun.setEulerAngles(-22, 14, 0); else sun.setEulerAngles(-45, 35, 0);
sun.setLocalPosition(0, STAGE >= 2 ? 40 : 10, 0);
app.root.addChild(sun);
app.scene.ambientLight = new pc.Color(0.25, 0.25, 0.28);

const material = new pc.StandardMaterial();
material.diffuse = new pc.Color(0.75, 0.72, 0.68);
material.useMetalness = false;
material.update();

// Stage 4 adds the level's second directional light, which casts nothing.
if (STAGE >= 4) {
  const fill = new pc.Entity("sky-fill");
  fill.addComponent("light", { type: "directional", color: new pc.Color(0.58, 0.62, 0.7), intensity: 0.12, castShadows: false });
  fill.setEulerAngles(-38, 179, 0);
  app.root.addChild(fill);
}

// The receiver.
const ground = new pc.Entity("ground");
ground.addComponent("render", { type: "box", material });
// Stage 3 is the plateau's scale: 240 x 0.59 x 16 m.
ground.setLocalScale(STAGE >= 3 ? 240 : 20, STAGE >= 3 ? 0.59 : 0.2, STAGE >= 3 ? 16 : 20);
ground.setPosition(0, -0.1, 0);
ground.render.receiveShadows = true;
ground.render.castShadows = false;
app.root.addChild(ground);

// The caster, three metres up so the shadow is unambiguous.
const box = new pc.Entity("caster");
box.addComponent("render", { type: "box", material });
box.setLocalScale(STAGE >= 5 ? 3 : 1.5, STAGE >= 5 ? 2.6 : 1.5, STAGE >= 5 ? 3 : 1.5);
box.setPosition(STAGE >= 5 ? -10.2 : 0, STAGE >= 5 ? 1.3 : 3, STAGE >= 5 ? 14.6 : 0);
box.render.castShadows = true;
box.render.receiveShadows = false;
app.root.addChild(box);

// Looking down at the ground where the shadow should fall.
const camera = new pc.Entity("camera");
camera.addComponent("camera", { clearColor: new pc.Color(0.55, 0.62, 0.75), farClip: 200 });
if (STAGE >= 5) {
  // The level's own capture camera for the tent frame.
  camera.setPosition(-13.5, 0, 1);
  camera.lookAt(-10.2, 0.6, 14.6);
} else {
  camera.setPosition(7, 6, 11);
  camera.lookAt(0, 0.5, 0);
}
app.root.addChild(camera);

window.__READY__ = true;

// The shadow map is created lazily on the first shadow pass, so the device
// readout has to happen after a frame has rendered, not at setup.
app.on("frameend", () => {
const gl = app.graphicsDevice.gl;
const ext = gl.getExtension("WEBGL_debug_renderer_info");
window.__REPRO__ = {
  isWebGL2: app.graphicsDevice.isWebGL2 ?? null,
  glVersion: gl.getParameter(gl.VERSION),
  renderer: ext === null ? null : gl.getParameter(ext.UNMASKED_RENDERER_WEBGL),
  castShadows: sun.light.castShadows,
  shadowMap: sun.light.light?.shadowMap !== undefined && sun.light.light?.shadowMap !== null,
};
}, { once: true });
</script></body></html>`;

const serve = async (): Promise<ReturnType<typeof createServer>> => {
  const server = createServer((request, response) => {
    const url = request.url ?? "/";
    if (url === "/playcanvas.mjs") {
      readFile(PLAYCANVAS).then((body) => {
        response.writeHead(200, { "content-type": "text/javascript" });
        response.end(body);
      }).catch(() => { response.writeHead(404); response.end(); });
      return;
    }
    response.writeHead(200, { "content-type": "text/html" });
    response.end(PAGE);
  });
  await new Promise<void>((done) => { server.listen(PORT, "127.0.0.1", done); });
  return server;
};

interface FrameStats { mean: number; stdev: number; dark: number; lowerMean: number; darkUnder60: number }

const measure = async (path: string): Promise<FrameStats> => {
  const { data, info } = await sharp(path).resize(160, 90, { fit: "fill" }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const count = info.width * info.height;
  let sum = 0, sumSquares = 0, dark = 0, lowerSum = 0, lowerCount = 0, under60 = 0;
  const halfRow = Math.floor(info.height / 2);
  for (let index = 0; index < data.length; index += info.channels) {
    const luminance = 0.2126 * (data[index] ?? 0) + 0.7152 * (data[index + 1] ?? 0) + 0.0722 * (data[index + 2] ?? 0);
    sum += luminance; sumSquares += luminance * luminance;
    if (luminance < 24) dark += 1;
    if (luminance < 60) under60 += 1;
    if (Math.floor(index / info.channels / info.width) >= halfRow) { lowerSum += luminance; lowerCount += 1; }
  }
  const mean = sum / count;
  const variance = Math.max(0, sumSquares / count - mean * mean);
  return {
    mean: Math.round(mean * 10) / 10,
    stdev: Math.round(Math.sqrt(variance) * 10) / 10,
    dark: Math.round((dark / count) * 100),
    lowerMean: Math.round((lowerSum / Math.max(1, lowerCount)) * 10) / 10,
    darkUnder60: Math.round((under60 / count) * 1000) / 10,
  };
};

const main = async (): Promise<void> => {
  const server = await serve();
  const { browser, page, consoleErrors } = await launch({ width: 900, height: 600 });
  try {
    for (const stage of stages) {
      await page.goto(`http://127.0.0.1:${PORT}/?stage=${stage}`, { waitUntil: "load", timeout: 60_000 });
      await page.waitForFunction(() => (window as unknown as Record<string, unknown>)["__REPRO__"] !== undefined, undefined, { timeout: 60_000 });
      const device = await page.evaluate(() => (window as unknown as Record<string, unknown>)["__REPRO__"]);
      console.error(`stage ${stage} device: ${JSON.stringify(device)}`);
      await page.waitForTimeout(1500);
      const shot = resolve(REPORTS_DIR, `shadow-repro-${stage}.png`);
      await page.screenshot({ path: shot });
      console.error(`frame stats shadow-repro-${stage}: ${JSON.stringify(await measure(shot))}`);
    }
    if (consoleErrors.length > 0) {
      console.error(`console errors: ${JSON.stringify(consoleErrors.slice(0, 5))}`);
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
    server.close();
  }
};

await main();
