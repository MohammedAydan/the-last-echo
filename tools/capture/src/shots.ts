/**
 * Captures a set of viewpoints from the built runtime, so a person can see the
 * level as a place instead of reading a description of it.
 *
 * Run: pnpm shots [-- --level giza/GIZA_FIELD_BASE.level.json]
 */
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import sharp from "sharp";
import { launch } from "./browser.js";
import { startPreviewServer } from "./server.js";
import { DEFAULT_URL, REPORTS_DIR } from "./paths.js";

/**
 * Frame statistics, measured from the saved PNG.
 *
 * Not from the live canvas: a WebGL drawing buffer is cleared once the frame is
 * presented, so sampling it with drawImage returns the same blank image for
 * every viewpoint and every build, which is how this line came to report
 * identical numbers for different frames. The screenshot is what a person
 * actually sees, so the screenshot is what gets measured.
 */
interface FrameStats {
  readonly mean: number;
  readonly stdev: number;
  readonly dark: number;
  /** Mean luminance of the bottom half of the frame, where the ground is. */
  readonly lowerMean: number;
  /** Percentage of the whole frame darker than 60, the band a shadow lands in. */
  readonly darkUnder60: number;
}

const measureFrame = async (path: string): Promise<FrameStats> => {
  const { data, info } = await sharp(path)
    .resize(160, 90, { fit: "fill" })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const count = info.width * info.height;
  let sum = 0;
  let sumSquares = 0;
  let dark = 0;
  let lowerSum = 0;
  let lowerCount = 0;
  let under60 = 0;
  const halfRow = Math.floor(info.height / 2);
  for (let index = 0; index < data.length; index += info.channels) {
    const luminance =
      0.2126 * (data[index] ?? 0) + 0.7152 * (data[index + 1] ?? 0) + 0.0722 * (data[index + 2] ?? 0);
    sum += luminance;
    sumSquares += luminance * luminance;
    if (luminance < 24) dark += 1;
    if (luminance < 60) under60 += 1;
    const pixel = index / info.channels;
    if (Math.floor(pixel / info.width) >= halfRow) {
      lowerSum += luminance;
      lowerCount += 1;
    }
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
// Which ground path draws the plateau: the slab grid this level has always had,
// or the clipmap. Both live in the same build so the frames are comparable.
const ground = argument("ground", "slab");
const groundQuery = `&ground=${ground}`;
const to = Number(argument("to", "99"));
// A software rasteriser on a small box cannot always hold a 1600x900 frame in
// memory long enough to screenshot it. The size is a capture setting, never a
// game setting: it changes how big the picture is, not how the level is built.
const width = Number(argument("width", "1600"));
const height = Number(argument("height", "900"));

interface Viewpoint {
  readonly name: string;
  readonly position: readonly [number, number, number];
  readonly lookAt: readonly [number, number, number];
  readonly pitch?: number;
  /**
   * Capture the frame with the camera set directly instead of through the
   * player. Needed where the controller's ground model would move the eye:
   * supportHeight() returns 0 wherever no collider sits under the capsule, so a
   * foot position below the plateau is snapped back to it on the first update.
   */
  readonly freeCamera?: boolean;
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
  // The far ground. These three exist to check the rings, the ground materials
  // and the scatter: the rim camera the lead asked for, the same camera turned
  // away from the pit onto the terrain, and an eye at 1.7 m on the ground.
  { name: "16-rim-camera", position: [-120, 11, 42], lookAt: [40, 0, -20] },
  { name: "17-far-ground", position: [-120, 11, 42], lookAt: [-420, 6, 42] },
  { name: "18-ground-detail", position: [-150, 0, 30], lookAt: [-156, -0.4, 24], pitch: -22 },
  // The join between the plateau and the far ground: once square on, once at a
  // grazing angle, which is where a clipmap's outer level shows itself.
  //
  // Aimed from the geometry, not guessed. `edge-probe.mts` builds the clipmap
  // for this level's bounds and prints what it actually covers: x -400 to 400,
  // z -60 to 60, 580 vertices on the boundary, every one of them at height
  // exactly 0. The north edge is therefore the line z = 60, and both cameras
  // are placed against that line: 20 m south of it at 8 m for the square-on
  // frame, and 6 m inside it at 1.7 m looking along it for the grazing one.
  { name: "22-seam-normal", position: [0, 8, 40], lookAt: [0, 0, 60] },
  { name: "23-seam-grazing", position: [-60, 1.7, 54], lookAt: [160, 1.2, 60], pitch: -0.6 },
  // Three metres off the north face, at the height of a person standing on the
  // floor: close enough to judge the relief rather than the composition.
  // The rope barrier. Not in the set until the soft-goods work, because the
  // square section of a beam reads worst along a span seen from a person's eye
  // at the corner of the camp. y is 0: the eye height is added by the harness.
  { name: "24-rope-barrier", position: [8, 0, 2.2], lookAt: [12.6, -2.75, -6.68], pitch: -15.4 },
  { name: "19-wall-close", position: [4.6, 0.9, -1.6], lookAt: [7.6, 0.1, 0.9], pitch: -14 },
  // The same face seen from outside the pit, at the rim: this is where a person
  // actually stands to look at a cut, and the eye height is the rim's, not a
  // guessed pit-floor height.
  { name: "20-wall-from-rim", position: [9.6, 0, -0.2], lookAt: [11.8, -1.7, 3.0], pitch: -24 },
  // The tent from the side its shadow falls on. The sun sits at 22 degrees of
  // elevation on an azimuth of 14, so a 2.6 m tent throws about 6.5 m of shadow
  // toward 194 degrees: to the south and slightly west of it. This is the frame
  // a GPU run compares against the software renderer.
  { name: "21-tent-shadow", position: [-13.5, 0, 1.0], lookAt: [-10.2, 0.6, 14.6], pitch: -8 },
  // The broom on the pit floor. It is here because this asset was visibly wrong
  // once - a 0.42 m stool stood at a 1.45 m broom's id - and a render is the
  // only check that would have caught it. The manifest y of a prop is an offset
  // above the surface (scene.ts places every prop with restingY), so the broom
  // rests on the pit floor near -2.5, not on the plateau: the camera stands on
  // that floor and looks slightly down at it.
  { name: "22-broom", position: [6.6, -2.5, 6.4], lookAt: [9.7, -1.9, 8.9], freeCamera: true },
  // The same entity from the plateau, looking down into the pit. If the broom
  // shows here and not in 22 the placement is wrong; if it shows in neither it
  // is not drawing at all, which is a loader fault and not a level one.
  { name: "23-broom-from-rim", position: [6.0, 0, 4.6], lookAt: [9.7, -2.0, 8.9], freeCamera: true },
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
  const { browser, page, consoleErrors } = await launch({ width, height });

  try {
    await page.goto(`${DEFAULT_URL}?capture=1${postQuery}${groundQuery}&level=${level}`, { waitUntil: "domcontentloaded" });
    // A software renderer loading a level of this size needs longer than a
    // minute to reach ready; the wait is a capture setting, not a game one.
    await page.waitForFunction(() => window.__ECHO_APP__?.state === "ready", undefined, { timeout: 90_000 });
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

    // Which renderer produced this frame. Without it a software capture and a
    // hardware capture print the same table and cannot be told apart.
    const device = await page.evaluate(() => {
      const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
      const gl = engine?.graphicsDevice?.gl;
      if (gl === undefined || gl === null) return { error: "no gl context" };
      const ext = gl.getExtension("WEBGL_debug_renderer_info");
      return {
        isWebGL2: engine.graphicsDevice.isWebGL2 ?? null,
        glVersion: gl.getParameter(gl.VERSION),
        renderer: ext === null ? null : gl.getParameter(ext.UNMASKED_RENDERER_WEBGL),
      };
    });
    console.error(`device: ${JSON.stringify(device)}`);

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

    if (consoleErrors.length > 0) console.error(`console errors before capture: ${JSON.stringify(consoleErrors.slice(0, 8))}`);
    const shots: string[] = [];
    const started = Date.now();
    for (const viewpoint of VIEWPOINTS) {
      // `--from` and `--to` select by the viewpoint's own number, not by its
      // position in the list. They were positions, and the list has grown
      // entries out of order and two pairs of duplicate numbers, so a workflow
      // asking for `--from 19 --to 19` was capturing the nineteenth entry,
      // which is `22-seam-normal`, and writing a frame whose name no guard was
      // looking for.
      const number = Number(viewpoint.name.split("-")[0]);
      if (!Number.isFinite(number) || number < from || number > to) continue;
      const yaw = yawTo(viewpoint.position, viewpoint.lookAt);
      const pitch = viewpoint.pitch ?? pitchTo(viewpoint.position, viewpoint.lookAt);
      await page.evaluate(
        ([x, y, z, yawDegrees, pitchDegrees, free]) => {
          const player = window.__ECHO_PLAYER__!;
          if (free === true && player.setViewFree !== undefined) {
            player.setViewFree([x, y, z], yawDegrees, pitchDegrees);
          } else {
            player.setView([x, y, z], yawDegrees, pitchDegrees);
          }
        },
        [viewpoint.position[0], viewpoint.position[1], viewpoint.position[2], yaw, pitch, viewpoint.freeCamera === true] as const,
      );
      await page.waitForTimeout(600);
      const path = resolve(REPORTS_DIR, `${prefix}-${viewpoint.name}.png`);
      await page.screenshot({ path });
      // An eye inside geometry renders a flat wash of one surface: no depth, no
      // edges, almost no variance. Measure the saved frame rather than trust the
      // coordinates, because a viewpoint can look sane and still be inside a wall.
      const frameStats = await measureFrame(path);
      console.error(`frame stats ${viewpoint.name}: ${JSON.stringify(frameStats)}`);
      shots.push(path);
      console.error(`shot ${viewpoint.name} at ${Date.now() - started}ms`);
    }

    console.log(JSON.stringify({ level, shots, consoleErrors }, null, 2));
    if (consoleErrors.length > 0) process.exitCode = 1;
    // A capture that produced nothing is a failed capture. `--from 21 --to 21`
    // against a list that has no 21 matches every viewpoint and skips them all,
    // and the tool used to report success with an empty set.
    if (shots.length === 0) {
      console.error(`no viewpoint matched --from ${from} --to ${to}; the set has ${VIEWPOINTS.length}`);
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
    server.stop();
  }
};

await main();
