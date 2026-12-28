/**
 * Captures a set of viewpoints from the built runtime, so a person can see the
 * level as a place instead of reading a description of it.
 *
 * Run: pnpm shots [-- --level giza/GIZA_FIELD_BASE.level.json]
 */
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { launch } from "./browser.js";
import { startPreviewServer } from "./server.js";
import { DEFAULT_URL, REPORTS_DIR } from "./paths.js";

const argument = (name: string, fallback: string): string => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] !== undefined ? (process.argv[index + 1] as string) : fallback;
};

const level = argument("level", "giza/GIZA_FIELD_BASE.level.json");
const prefix = argument("prefix", "giza");
// A software renderer needs a long boot, so the set can be captured in slices:
// --from 1 --to 6, then --from 7 --to 12.
const from = Number(argument("from", "1"));
// Post-processing is off by default on a software rasteriser; --post forces it
// on so a capture shows what a GPU build looks like. Still not a hardware
// measurement, only a picture.
const postQuery = argument("post", "0") === "1" ? "&post=1" : "";
const to = Number(argument("to", "99"));

interface Viewpoint {
  readonly name: string;
  readonly position: readonly [number, number, number];
  readonly lookAt: readonly [number, number, number];
  readonly pitch?: number;
}

/**
 * Ground-level y is 0; the camera adds eye height. A viewpoint inside the pit
 * passes the pit floor instead.
 */
const VIEWPOINTS: readonly Viewpoint[] = [
  { name: "01-arrival", position: [-2.5, 0, -7], lookAt: [8, 0.6, 6] },
  { name: "02-dig-overview", position: [1, 0, -3], lookAt: [13, -1.2, 7] },
  { name: "03-pit-edge", position: [11.5, 0, 0.0], lookAt: [12, -2.2, 7], pitch: -19 },
  { name: "04-pit-floor", position: [15, -2.8, 9.5], lookAt: [7, -1.6, 3.5], pitch: -4 },
  { name: "05-scaffold", position: [4.5, 0, 6.5], lookAt: [10, 2.6, 2.6] },
  { name: "06-camp-wide", position: [-2.5, 0, 4.5], lookAt: [-6, 1.0, 11] },
  { name: "07-tents", position: [-10, 0, 14.5], lookAt: [-6.5, 1.2, 9] },
  { name: "08-survey-table", position: [0.2, 0, 9.2], lookAt: [-1.8, 0.9, 12], pitch: -12 },
  { name: "09-spoil-and-horizon", position: [16, 0, 19], lookAt: [30, 2.5, 10] },
  { name: "10-pit-low-angle", position: [5, -2.6, 11], lookAt: [14, 2.2, 3], pitch: 5 },
  { name: "11-trench", position: [1, 0, 5.5], lookAt: [-6, -1.2, 8.5] },
  { name: "12-camp-lamp", position: [-4.5, 0, 6.0], lookAt: [-1.2, 1.6, 8.6] },
  { name: "13-trench-interior", position: [-6.4, -2.4, 8.5], lookAt: [-1.6, -2.3, 8.4] },
  { name: "14-doorway", position: [-5.2, -2.4, 8.5], lookAt: [-8.2, -0.6, 8.5] },
  { name: "15-trench-from-rim", position: [-3.0, 0, 4.6], lookAt: [-6.0, -1.8, 8.5] },
];

const yawTo = (from: readonly [number, number, number], to: readonly [number, number, number]): number => {
  const dx = to[0] - from[0];
  const dz = to[2] - from[2];
  return (Math.atan2(-dx, -dz) * 180) / Math.PI;
};

const pitchTo = (from: readonly [number, number, number], to: readonly [number, number, number]): number => {
  const horizontal = Math.hypot(to[0] - from[0], to[2] - from[2]);
  return (Math.atan2(to[1] - (from[1] + 1.7), horizontal) * 180) / Math.PI;
};

const main = async (): Promise<void> => {
  mkdirSync(REPORTS_DIR, { recursive: true });
  const server = await startPreviewServer(DEFAULT_URL);
  const { browser, page, consoleErrors } = await launch({ width: 1600, height: 900 });

  try {
    await page.goto(`${DEFAULT_URL}?capture=1${postQuery}&level=${level}`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.__ECHO_APP__?.state === "ready", undefined, { timeout: 60_000 });
    await page.waitForFunction(() => window.__ECHO_PLAYER__ !== undefined, undefined, { timeout: 30_000 });
    // Let textures finish decoding and the shadow map settle.
    await page.waitForTimeout(1500);
    // The recorder panel belongs to the player's UI, not to a place: hide it so
    // a capture shows the level.
    await page.evaluate(() => {
      for (const panel of Array.from(document.querySelectorAll(".recorder-panel"))) {
        (panel as HTMLElement).style.display = "none";
      }
    });

    const diagnostics = await page.evaluate(() => {
      const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
      if (engine === undefined) return { error: "engine not exposed" };
      const lightComponent = engine.root.findByName("sun-light")?.light;
      const cameraComponent = engine.root.findByName("player-camera")?.camera;
      const light = lightComponent?.light;
      const data = light?.getRenderData?.(cameraComponent?.camera, 0);
      return {
        castShadows: light?.castShadows ?? null,
        shadowType: light?.shadowType ?? null,
        shadowResolution: light?.shadowResolution ?? null,
        shadowDistance: light?.shadowDistance ?? null,
        shadowBias: light?.shadowBias ?? null,
        shadowMapObject: light?._shadowMap !== undefined && light?._shadowMap !== null,
        shadowTargets: light?._shadowMap?.renderTargets?.length ?? null,
        shadowMapTime: engine.renderer?._shadowMapTime ?? null,
        shadowMatrix: data?.shadowMatrix !== undefined,
        dataKeys: data === undefined ? [] : Object.keys(data),
        layers: engine.scene?.layers?.layerList?.map((layer: { name: string; enabled?: boolean }) => layer.name) ?? [],
        cameraLayers: cameraComponent?.camera?.layers ?? null,
        lightLayers: lightComponent?.layers ?? null,
        visibleCasters: Array.isArray(data?.visibleCasters) ? data.visibleCasters.length : null,
      };
    });

    // The component exposes `type` as a string ("omni", "directional"); the
    // internal Light object behind `light.light` carries a numeric enum, which
    // is why an earlier probe compared against "omni" and found none.
    const lightProbe = await page.evaluate(() => {
      const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
      if (engine === undefined) return { error: "engine not exposed" };
      const out: any[] = [];
      const stack: any[] = [engine.root];
      while (stack.length > 0) {
        const entity: any = stack.pop();
        const light = entity.light;
        if (light !== undefined) {
          const pos = entity.getPosition();
          const scale = entity.getWorldTransform().getScale();
          out.push({
            name: entity.name,
            type: light.type,
            enabled: light.enabled,
            inHierarchy: entity.enabledInHierarchy,
            intensity: light.intensity,
            range: light.range,
            pos: [Math.round(pos.x * 100) / 100, Math.round(pos.y * 100) / 100, Math.round(pos.z * 100) / 100],
            scale: [scale.x, scale.y, scale.z],
            layers: light.layers,
          });
        }
        for (let i = 0; i < entity.children.length; i += 1) stack.push(entity.children[i]);
      }
      const byType: Record<string, number> = {};
      for (const entry of out) byType[String(entry.type)] = (byType[String(entry.type)] ?? 0) + 1;
      return {
        count: out.length,
        byType,
        omni: out.filter((l) => l.type === "omni"),
        directional: out.filter((l) => l.type === "directional"),
      };
    });
    console.error(`light probe: ${JSON.stringify(lightProbe)}`);
    console.error(`shadow diagnostics: ${JSON.stringify(diagnostics)}`);
    const skyState = await page.evaluate(() => ({ resolve: (window as unknown as Record<string, any>)["__ECHO_SKY_RESOLVE__"], asset: (window as unknown as Record<string, any>)["__ECHO_SKY_ASSET__"], state: (window as unknown as Record<string, any>)["__ECHO_SKY__"] }));
    const skyApplied = await page.evaluate(() => {
      const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
      return { skybox: engine?.scene?.skybox?.name ?? null, envAtlas: engine?.scene?.envAtlas?.name ?? null };
    });
    console.error(`sky state: ${JSON.stringify({ skyState, skyApplied })}`);

    const shots: string[] = [];
    const started = Date.now();
    for (const [index, viewpoint] of VIEWPOINTS.entries()) {
      if (index + 1 < from || index + 1 > to) continue;
      const yaw = yawTo(viewpoint.position, viewpoint.lookAt);
      const pitch = viewpoint.pitch ?? pitchTo(viewpoint.position, viewpoint.lookAt);
      await page.evaluate(
        ([x, y, z, yawDegrees, pitchDegrees]) => {
          window.__ECHO_PLAYER__!.setView([x, y, z], yawDegrees, pitchDegrees);
        },
        [viewpoint.position[0], viewpoint.position[1], viewpoint.position[2], yaw, pitch] as const,
      );
      await page.waitForTimeout(600);
      // An eye inside geometry renders a flat wash of one surface: no depth,
      // no edges, almost no variance. Measure the frame rather than trust the
      // coordinates, because a viewpoint can look sane and still be inside a
      // wall.
      const frameStats = await page.evaluate(() => {
        const canvas = document.querySelector("canvas");
        if (canvas === null) return { error: "no canvas" };
        const sample = document.createElement("canvas");
        sample.width = 160;
        sample.height = 90;
        const context = sample.getContext("2d");
        if (context === null) return { error: "no 2d context" };
        context.drawImage(canvas, 0, 0, sample.width, sample.height);
        const pixels = context.getImageData(0, 0, sample.width, sample.height).data;
        const count = sample.width * sample.height;
        let sum = 0;
        let sumSquares = 0;
        let dark = 0;
        for (let index = 0; index < pixels.length; index += 4) {
          const red = pixels[index] ?? 0;
          const green = pixels[index + 1] ?? 0;
          const blue = pixels[index + 2] ?? 0;
          const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
          sum += luminance;
          sumSquares += luminance * luminance;
          if (luminance < 24) dark += 1;
        }
        const mean = sum / count;
        const variance = Math.max(0, sumSquares / count - mean * mean);
        // Two failure modes: a flat wash (inside geometry, nothing to see) and
        // a mostly black frame (eye inside a solid, looking at its inner face,
        // which still has texture variance and would pass the flatness test).
        return {
          mean: Math.round(mean * 10) / 10,
          stdev: Math.round(Math.sqrt(variance) * 10) / 10,
          dark: Math.round((dark / count) * 100),
        };
      });
      console.error(`frame stats ${viewpoint.name}: ${JSON.stringify(frameStats)}`);
      const path = resolve(REPORTS_DIR, `${prefix}-${viewpoint.name}.png`);
      await page.screenshot({ path });
      shots.push(path);
      console.error(`shot ${viewpoint.name} at ${Date.now() - started}ms`);
    }

    console.log(JSON.stringify({ level, shots, consoleErrors }, null, 2));
    if (consoleErrors.length > 0) process.exitCode = 1;
  } finally {
    await browser.close();
    server.stop();
  }
};

await main();
