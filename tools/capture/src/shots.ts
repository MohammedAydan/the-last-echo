/**
 * Captures a set of viewpoints from the built runtime, so a person can see the
 * level as a place instead of reading a description of it.
 *
 * Run: pnpm shots [-- --level giza/GIZA_FIELD_BASE.level.json]
 */
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import sharp from "sharp";
import { launch } from "./browser.js";
import { startPreviewServer } from "./server.js";
import { DEFAULT_URL, REPORTS_DIR } from "./paths.js";

/**
 * The commit these frames were rendered from.
 *
 * A frame that does not carry its sha gets mistaken for current within a week:
 * the pit interior was captured once from a branch far behind main and read as
 * evidence about main. CI sets GITHUB_SHA; a local run asks git. Unknown is
 * reported as unknown rather than guessed.
 */
const commit = (): string => {
  const fromCi = process.env.GITHUB_SHA;
  if (fromCi !== undefined && fromCi !== "") return fromCi;
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
};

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
/**
 * A boolean flag, because `--post` on its own is how it gets written.
 *
 * This was `argument("post", "0") === "1"`, which needs a value: the workflow
 * passed a bare `--post` for years, argv[i+1] was the next flag, the comparison
 * failed and postQuery came out empty. Every frame from that step was the
 * camera's fallback rather than the compose pass, and nothing said so - post on
 * and post off produced identical files. Accept both spellings, and the flag
 * cannot be written the wrong way again.
 */
const flag = (name: string): boolean => {
  const index = process.argv.indexOf(`--${name}`);
  if (index < 0) return false;
  const next = process.argv[index + 1];
  return next === undefined || next.startsWith("--") ? true : next === "1";
};
const postQuery = flag("post") ? "&post=1" : "";
/**
 * Keep the recorder panel on screen. It is hidden by default because it belongs
 * to the player's UI rather than to a place, and a frame of a viewpoint is a
 * frame of the world. But it is also the game's core instrument and it is on by
 * default in a real session, so a set that only ever shows the world without it
 * is not showing what the player sees. --hud 1 keeps it, and a pair of frames
 * with and without is worth more than either alone.
 */
const keepHud = argument("hud", "0") === "1";
/**
 * Screen points whose owning draw should be named, as `--pixels "x,y;x,y"`.
 *
 * Walks the scene once per viewpoint, projects the eight corners of each mesh's
 * world bounding box with the scene's own camera, and prints the boxes that
 * contain the point, nearest first, with entity, material and mesh names. It is
 * a shortlist rather than an identification: the ground and the sky dome cover
 * most pixels, so two equally close candidates is the cue for a draw-id pass.
 *
 * It reads both component kinds. A render component and a model component each
 * carry their own mesh instances, and the terrain is not guaranteed to be the
 * first. The first version of this walk read only render components and
 * reported nothing for fifty-six points over bare ground, which is what a walk
 * that cannot see the ground looks like.
 *
 * It also reports what it walked. An empty answer and a walk that never ran look
 * identical from the outside, and the difference is the whole diagnosis.
 */
const pixels = argument("pixels", "")
  .split(";")
  .filter((pair) => pair.includes(","))
  .map((pair) => {
    const [x, y] = pair.split(",");
    return { x: Number(x), y: Number(y) };
  });

/**
 * Hide the player's own figure, keeping the camera exactly where it was asked to
 * stand.
 *
 * A first-person frame that shows a slab of white cloth or two enormous forearms
 * has two possible owners: the figure's own body, or something in the scene
 * behind it. One frame cannot say which, and the pair can only separate them if
 * the camera does not move between the two. `?body=off` hides the body entity
 * and leaves the runtime, and with it the camera control, in place. `?player=off`
 * is not that: it removes the runtime, so the frames would differ by viewpoint as
 * well as by body.
 */
const hideBody = argument("body", "1") === "0";
const bodyQuery = hideBody ? "&body=off" : "";
// `--weld` draws the sandbag row as its welded mesh at every distance, so a
// capture can be compared against the individual bags from the same build.
const rowQuery = flag("weld") ? "&row=weld" : "";
// Which ground path draws the plateau: the slab grid this level has always had,
// or the clipmap. Both live in the same build so the frames are comparable.
const ground = argument("ground", "clipmap");
const groundQuery = `&ground=${ground}`;
// `--sun-pair 2.5` writes a second frame of every pose at that sun intensity,
// in the same run: the pose is solved once, so the two files differ by the sun
// and by nothing else. The intensity the build draws at is read from the module
// that owns it, not written here twice.
const sunPairRaw = argument("sun-pair", "");
const sunPair = sunPairRaw === "" ? null : Number.parseFloat(sunPairRaw);
if (sunPair !== null && (!Number.isFinite(sunPair) || sunPair <= 0)) {
  throw new Error(`--sun-pair: '${sunPairRaw}' is not an intensity`);
}

const to = Number(argument("to", "99"));
// A software rasteriser on a small box cannot always hold a 1600x900 frame in
// memory long enough to screenshot it. The size is a capture setting, never a
// game setting: it changes how big the picture is, not how the level is built.
const width = Number(argument("width", "1600"));
const height = Number(argument("height", "900"));

interface Viewpoint {
  readonly name: string;
  /** Ground plan position: x and z only. The height is not authored here. */
  readonly at: readonly [number, number];
  /** Metres above the surface under `at`. A person standing on it is 1.7. */
  readonly eyeAbove: number;
  readonly lookAt: readonly [number, number, number];
  /** Optional fixed pitch in degrees; otherwise the camera is aimed at `lookAt`. */
  readonly pitch?: number;
}

/**
 * Every viewpoint states a ground plan position and a height above the surface
 * under it, and the eye is derived at pose time from the runtime's own ground
 * function. Nothing in this file adds eye height and nothing states an absolute
 * y. The previous `position` field mixed two conventions: some entries held a
 * ground height and some held an eye height, and a single +1.7 was applied to
 * both, so every entry authored as an eye height was captured 1.7 m too high
 * and the pit entries were off by a different amount. One field, one unit, and
 * the unit is in the name.
 */
const VIEWPOINTS: readonly Viewpoint[] = [
  // The pose the app opens on: the level's own spawn, camera at the spawn's
  // rotation, which is pitch 0 looking along +z. It exists so a frame can be
  // compared against one taken at another width: on flat ground a fixed screen
  // row and a fixed forward distance are the same number when the pitch is zero,
  // so a defect that keeps its row is screen-fixed and one that keeps its world
  // length is not. The menu is not up here - capture mode does not draw it - and
  // that is better for this question than a frame with panels over the ground.
  // The spawn faces 306 degrees, which is the manifest's own rotationY. This pose
  // used to look due north, which stopped being the spawn when the skyline gave
  // the level a compass: a frame named "spawn" that is not the spawn is worse
  // than no frame.
  { name: "00-spawn", at: [-2.5, -7], eyeAbove: 1.8, lookAt: [-85.9, 1.8, 44.8] },
  // The spawn pose turned around: same ground point, same eye height, the same
  // zero pitch, facing the other way. It is in the standard set because it cost
  // nothing and it found a defect six hours of spawn frames could not - the
  // skybox's cube face boundary shows as a dead-straight vertical edge in an
  // empty sky, and at spawn the sun is in the frame and the eye goes to it.
  { name: "37-spawn-reverse", at: [-2.5, -7], eyeAbove: 1.8, lookAt: [-2.5, 1.8, -21] },
  { name: "01-arrival", at: [-2.5, -7], eyeAbove: 1.7, lookAt: [8, 0.6, 6] },
  // The pose that shows what a player sees when they look at their own feet.
  // It exists for the first-person arms: at level gaze the hands sit 41 degrees
  // outside a 68 degree vertical field, so a level frame can only ever prove
  // they are absent. Only a real downward pitch puts them in the picture, and a
  // pitched camera is not the same thing as a player looking down, so the pitch
  // goes through the same setEye the runtime uses.
  { name: "25-look-down", at: [-2.5, -7], eyeAbove: 1.7, lookAt: [-2.5, 0.1, 3], pitch: -60 },
  { name: "02-dig-overview", at: [1, -3], eyeAbove: 1.7, lookAt: [13, -1.2, 7] },
  { name: "03-pit-edge", at: [11.5, 0.0], eyeAbove: 1.7, lookAt: [12, -2.2, 7], pitch: -19 },
  { name: "04-pit-floor", at: [15, 9.5], eyeAbove: 1.7, lookAt: [7, -1.6, 3.5], pitch: -4 },
  { name: "05-scaffold", at: [4.5, 6.5], eyeAbove: 1.7, lookAt: [10, 2.6, 2.6] },
  { name: "06-camp-wide", at: [-2.5, 4.5], eyeAbove: 1.7, lookAt: [-6, 1.0, 11] },
  // The old point stood inside the tent volume, which is why every frame of 07
  // was a flat canvas weave and why three capture runs timed out on it. This is
  // the cloth agent's pose: in the camp between the tents and the canopy, six or
  // seven metres from both.
  { name: "07-tents", at: [-6.5, 11.5], eyeAbove: 1.7, lookAt: [-12.5, 1.3, 10] },
  { name: "08-survey-table", at: [0.2, 9.2], eyeAbove: 1.7, lookAt: [-1.8, 0.9, 12], pitch: -12 },
  { name: "09-spoil-and-horizon", at: [16, 19], eyeAbove: 1.7, lookAt: [30, 2.5, 10] },
  { name: "10-pit-low-angle", at: [5, 11], eyeAbove: 1.7, lookAt: [14, 2.2, 3], pitch: 5 },
  { name: "11-trench", at: [1, 5.5], eyeAbove: 1.7, lookAt: [-6, -1.2, 8.5] },
  { name: "12-camp-lamp", at: [-4.5, 6.0], eyeAbove: 1.7, lookAt: [-1.2, 1.6, 8.6] },
  { name: "13-trench-interior", at: [-6.4, 8.5], eyeAbove: 1.7, lookAt: [-1.6, -2.3, 8.4] },
  { name: "14-doorway", at: [-5.2, 8.5], eyeAbove: 1.7, lookAt: [-8.2, -0.6, 8.5] },
  { name: "15-trench-from-rim", at: [-3.0, 4.6], eyeAbove: 1.7, lookAt: [-6.0, -1.8, 8.5] },
  // The far ground. These three exist to check the rings, the ground materials
  // and the scatter: the rim camera the lead asked for, the same camera turned
  // away from the pit onto the terrain, and an eye at 1.7 m on the ground.
  { name: "16-rim-camera", at: [-120, 42], eyeAbove: 11, lookAt: [40, 0, -20] },
  { name: "17-far-ground", at: [-120, 42], eyeAbove: 11, lookAt: [-420, 6, 42] },
  { name: "18-ground-detail", at: [-150, 30], eyeAbove: 1.7, lookAt: [-156, -0.4, 24], pitch: -22 },
  // The join between the plateau and the far ground: once square on, once at a
  // grazing angle, which is where a clipmap's outer level shows itself.
  //
  // Aimed from the geometry, not guessed. `edge-probe.mts` builds the clipmap
  // for this level's bounds and prints what it actually covers: x -400 to 400,
  // z -60 to 60, 580 vertices on the boundary, every one of them at height
  // exactly 0. The north edge is therefore the line z = 60, and both cameras
  // are placed against that line: 20 m south of it at 8 m for the square-on
  // frame, and 6 m inside it at 1.7 m looking along it for the grazing one.
  { name: "22-seam-normal", at: [0, 40], eyeAbove: 8, lookAt: [0, 0, 60] },
  { name: "23-seam-grazing", at: [-60, 54], eyeAbove: 1.7, lookAt: [160, 1.2, 60] },
  // Three metres off the north face, at the height of a person standing on the
  // floor: close enough to judge the relief rather than the composition.
  { name: "19-wall-close", at: [4.6, -1.6], eyeAbove: 1.7, lookAt: [7.6, 0.1, 0.9] },
  // The same face seen from outside the pit, at the rim: this is where a person
  // actually stands to look at a cut, and the eye height is the rim's, not a
  // guessed pit-floor height.
  { name: "20-wall-from-rim", at: [9.6, -0.2], eyeAbove: 1.7, lookAt: [11.8, -1.7, 3.0], pitch: -24 },
  // The tent from the side its shadow falls on. The sun sits at 22 degrees of
  // elevation on an azimuth of 14, so a 2.6 m tent throws about 6.5 m of shadow
  // toward 194 degrees: to the south and slightly west of it. This is the frame
  // a GPU run compares against the software renderer.
  { name: "21-tent-shadow", at: [-13.5, 1.0], eyeAbove: 1.7, lookAt: [-10.2, 0.6, 14.6], pitch: -8 },
  // The rim, standing at the edge of the excavation and close to the cut face.
  // This pose exists because the pit and the trench are 14.6 percent of the
  // spawn frame and 122,000 triangles, and both reductions available for them -
  // coarser face cells and fewer sphere bands - are invisible from spawn and
  // only judgeable from here. At this distance a 10 cm lump is about 33 px and
  // the face cells are 3 to 7 px, which is the size at which those two decisions
  // can be made from a frame rather than from a triangle count.
  { name: "26-rim-face", at: [10.6, 1.2], eyeAbove: 1.7, lookAt: [12.2, -1.8, 2.6], pitch: -22 },
  // The broom on the pit floor. It is here because this asset was visibly wrong
  // once - a 0.42 m stool stood at a 1.45 m broom's id - and a render is the
  // only check that would have caught it. The manifest y of a prop is an offset
  // above the surface (scene.ts places every prop with restingY), so the broom
  // rests on the pit floor near -2.5, not on the plateau: the camera stands on
  // that floor and looks slightly down at it.
  { name: "22-broom", at: [6.6, 6.4], eyeAbove: 1.7, lookAt: [9.7, -1.9, 8.9] },
  // The same entity from the plateau, looking down into the pit. If the broom
  // shows here and not in 22 the placement is wrong; if it shows in neither it
  // is not drawing at all, which is a loader fault and not a level one.
  { name: "23-broom-from-rim", at: [6.0, 4.6], eyeAbove: 1.7, lookAt: [9.7, -2.0, 8.9] },
  // The sandbag row on the north lip, at the distance a person stands to judge a
  // bag rather than a row of pixels. Until this existed the bags only ever
  // appeared at the edge of frame 03, where nothing can be judged.
  { name: "24-sandbag-row", at: [7.0, -2.2], eyeAbove: 1.7, lookAt: [7.6, 0.12, 0.85] },
];


const main = async (): Promise<void> => {
  mkdirSync(REPORTS_DIR, { recursive: true });
  const sha = commit();
  console.error(`commit: ${sha}`);
  const server = await startPreviewServer(DEFAULT_URL);
  const { browser, page, consoleErrors } = await launch({ width, height });

  try {
    await page.goto(`${DEFAULT_URL}?capture=1${postQuery}${groundQuery}${bodyQuery}${rowQuery}&level=${level}`, { waitUntil: "domcontentloaded" });
    // A software renderer loading a level of this size needs longer than a
    // minute to reach ready; the wait is a capture setting, not a game one.
    //
    // It was 90 s and that stopped being enough when the city arrived: three
    // pyramids, 46 houses and the valley are geometry the software rasteriser
    // has to walk before the first frame, and the wait expired before the app
    // said ready - on a build that boots in seconds on a real GPU. A deadline
    // shorter than the work it waits on does not catch a defect, it invents one,
    // and this is the third time that class has cost a run. Five minutes still
    // fails on an app that is genuinely broken; it just gives it time to say so.
    const READY_TIMEOUT_MS = 300_000;
    await page.waitForFunction(() => window.__ECHO_APP__?.state === "ready", undefined, { timeout: READY_TIMEOUT_MS });
    await page.waitForFunction(() => window.__ECHO_PLAYER__ !== undefined, undefined, { timeout: 30_000 });
    // What the build draws at, read from the build rather than written here
    // twice: the arm restores this between viewpoints, and a number copied into
    // a capture tool is a number that stops matching the scene.
    const baseSunIntensity = await page.evaluate(
      () => ((window as unknown as { __ECHO_SUN__?: { intensity?: number } }).__ECHO_SUN__?.intensity ?? null),
    );
    if (sunPair !== null && baseSunIntensity === null) {
      throw new Error("--sun-pair: the build did not publish __ECHO_SUN__, so there is nothing to restore between frames");
    }
    // Let textures finish decoding and the shadow map settle.
    await page.waitForTimeout(1500);
    // The recorder panel belongs to the player's UI, not to a place: hide it so
    // a capture shows the level.
    // keepHud has to cross into the page: page.evaluate serialises this
    // function and runs it in the browser, where a closure over a Node-side
    // constant does not exist. Passing it as an argument is the whole fix, and
    // the first version of this failed in CI with "keepHud is not defined".
    await page.evaluate((keep) => {
      if (keep) return;
      for (const panel of Array.from(document.querySelectorAll(".recorder-panel"))) {
        (panel as HTMLElement).style.display = "none";
      }
    }, keepHud);

    // Whether the body really is hidden, read from the entity rather than from
    // the query string. A control that quietly kept the figure would look like
    // a scene problem in the pair, which is the opposite of its job.
    const bodyState = await page.evaluate(() => {
      const app = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
      const body = app?.root?.findByName?.("player-body");
      return {
        query: new URLSearchParams(location.search).get("body"),
        found: body !== undefined && body !== null,
        enabled: body?.enabled ?? null,
      };
    });
    console.log(`player body: ${JSON.stringify(bodyState)}`);

    // Which pipeline this page is actually running.
    //
    // A capture taken without the compose pass is a frame of a pipeline the game
    // does not ship, and the flag that is supposed to guarantee it is invisible
    // in the output: post on and post off produced byte-identical frames on this
    // runner, so the flag alone proves nothing. scene.ts sets the camera's
    // toneMapping to TONEMAP_NONE_VALUE (6) only when it has built a CameraFrame,
    // and the camera's own tonemap is ACES (4) when it has not - so this reads
    // the renderer's own state instead of trusting the query string.
    const pipeline = await page.evaluate(() => {
      const app = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
      const camera = app?.root?.findByName?.("player-camera");
      return {
        search: location.search,
        toneMapping: camera?.camera?.toneMapping ?? null,
        exposure: app?.scene?.exposure ?? null,
        hasFrame: camera?.camera?.framePasses !== undefined ? (camera.camera.framePasses ?? []).length : null,
      };
    });
    console.log(`pipeline: ${JSON.stringify(pipeline)}`);

    // Which material the ground is actually drawn with, from the renderer rather
    // than from a colour statistic. A pale surface can be a wrong albedo, a wrong
    // material on the wrong mesh, or a fallback; naming the material the frame
    // drew is the only one of those three that a measurement cannot infer.
    const groundDraws = await page.evaluate(() => {
      const app = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
      const found: { entity: string; material: string | null; mesh: string | null }[] = [];
      const interesting = /ground|clipmap|strata|level|slab|ring|scatter|cut|structure|matte|stone|floor|sand|wall/i;
      // Iterative on purpose. A recursive arrow inside this callback is rewritten
      // by the bundler's keep-names pass into `__name(walk, "walk")`, and `__name`
      // does not exist in the page: the first CI run of the recursive version died
      // with "ReferenceError: __name is not defined" and lost every frame of the
      // run. A stack has no name for the bundler to keep.
      const stack: any[] = app?.root === undefined ? [] : [app.root];
      while (stack.length > 0) {
        const node = stack.pop();
        const instances = node?.render?.meshInstances;
        if (Array.isArray(instances)) {
          for (const instance of instances) {
            const material = instance?.material?.name ?? null;
            if (interesting.test(node.name ?? "") || (material !== null && interesting.test(material))) {
              found.push({ entity: node.name ?? "", material, mesh: instance?.mesh?.name ?? null });
            }
          }
        }
        for (const child of node?.children ?? []) stack.push(child);
      }
      return { count: found.length, draws: found.slice(0, 64) };
    });
    console.log(`ground draws: ${JSON.stringify(groundDraws)}`);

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
      // The eye is derived here, from the surface the runtime itself uses, so a
      // viewpoint cannot disagree with the level about where the floor is.
      const pose = await page.evaluate(
        (v: { at: readonly [number, number]; above: number; look: readonly [number, number, number]; pitch: number | null }) => {
          const player = window.__ECHO_PLAYER__!;
          const surface = player.groundAt!(v.at[0], v.at[1]);
          const eye: [number, number, number] = [v.at[0], surface + v.above, v.at[1]];
          const yawDegrees = (Math.atan2(-(v.look[0] - eye[0]), -(v.look[2] - eye[2])) * 180) / Math.PI;
          const pitchDegrees = v.pitch ?? (Math.atan2(v.look[1] - eye[1], Math.hypot(v.look[0] - eye[0], v.look[2] - eye[2])) * 180) / Math.PI;
          player.setEye!(eye, yawDegrees, pitchDegrees);
          return { eye, surface, yawDegrees, pitchDegrees };
        },
        { at: viewpoint.at, above: viewpoint.eyeAbove, look: viewpoint.lookAt, pitch: viewpoint.pitch ?? null },
      );
      console.error(`pose ${viewpoint.name}: ${JSON.stringify(pose)}`);
      await page.waitForTimeout(600);
      const path = resolve(REPORTS_DIR, `${prefix}-${viewpoint.name}.png`);
      await page.screenshot({ path });
      // A second frame of the same pose at a different sun intensity. The pose is
      // not re-solved and the page is not reloaded: the eye, the ground under it
      // and the camera all stay exactly where the first frame left them, so the
      // only thing that differs between the two files is the sun. Two builds
      // would be two poses and two boots, and the pair would measure that too.
      if (sunPair !== null) {
        const applied = await page.evaluate((value: number) => {
          const set = (window as unknown as { __ECHO_SET_SUN__?: (intensity: number) => void }).__ECHO_SET_SUN__;
          if (set === undefined) return null;
          set(value);
          return (window as unknown as { __ECHO_SUN__?: unknown }).__ECHO_SUN__ ?? null;
        }, sunPair);
        console.error(`sun arm ${sunPair}: ${JSON.stringify(applied)}`);
        await page.waitForTimeout(600);
        await page.screenshot({ path: resolve(REPORTS_DIR, `${prefix}-${viewpoint.name}--sun${sunPair}.png`) });
        await page.evaluate(() => {
          const set = (window as unknown as { __ECHO_SET_SUN__?: (intensity: number) => void }).__ECHO_SET_SUN__;
          if (set !== undefined) set(baseSunIntensity as number);
        });
      }
      if (pixels.length > 0) {
        const shortlist = await page.evaluate((points: { x: number; y: number }[]) => {
          const app = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
          if (app === undefined || app === null) return { error: "no engine global" };
          const cameraEntity =
            app.root?.findByName?.("player-camera") ?? app.systems?.camera?.cameras?.[0]?.entity;
          const camera = cameraEntity?.camera?.camera;
          if (camera === undefined || camera === null) return { error: "no camera" };
          const origin = cameraEntity.getPosition();
          const Vec = origin.constructor;
          const out = points.map((point) => ({ point, draws: [] as any[] }));
          let walked = 0;
          let boxes = 0;
          const nodes: any[] = [];
          if (typeof app.root?.forEach === "function") {
            app.root.forEach((node: any) => nodes.push(node));
          } else if (app.root !== undefined) {
            const stack: any[] = [app.root];
            while (stack.length > 0) {
              const node = stack.pop();
              nodes.push(node);
              for (const child of node?.children ?? []) stack.push(child);
            }
          }
          walked = nodes.length;
          for (const node of nodes) {
            for (const instances of [node?.render?.meshInstances, node?.model?.meshInstances]) {
              if (!Array.isArray(instances)) continue;
              for (const instance of instances) {
                const mesh = instance?.mesh;
                const aabb = mesh?.aabb;
                const min = aabb?.getMin?.() ?? aabb?.min;
                const max = aabb?.getMax?.() ?? aabb?.max;
                if (min === undefined || max === undefined) continue;
                const matrix = node.getWorldTransform();
                let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
                for (let corner = 0; corner < 8; corner += 1) {
                  const cornerPoint = new Vec(
                    (corner & 1) === 0 ? min.x : max.x,
                    (corner & 2) === 0 ? min.y : max.y,
                    (corner & 4) === 0 ? min.z : max.z,
                  );
                  matrix.transformPoint(cornerPoint, cornerPoint);
                  const screen = camera.worldToScreen(cornerPoint);
                  if (screen === null || screen === undefined) continue;
                  minX = Math.min(minX, screen.x); maxX = Math.max(maxX, screen.x);
                  minY = Math.min(minY, screen.y); maxY = Math.max(maxY, screen.y);
                }
                if (!Number.isFinite(minX)) continue;
                boxes += 1;
                for (const entry of out) {
                  const { x, y } = entry.point;
                  if (x >= minX && x <= maxX && y >= minY && y <= maxY) {
                    entry.draws.push({
                      entity: node.name,
                      material: instance.material?.name ?? "",
                      mesh: mesh.name ?? "",
                      distance: Math.round(origin.distance(node.getPosition()) * 100) / 100,
                      box: [Math.round(minX), Math.round(minY), Math.round(maxX), Math.round(maxY)],
                    });
                  }
                }
              }
            }
          }
          for (const entry of out) entry.draws.sort((a: any, b: any) => a.distance - b.distance);
          return { points: out, walked, boxes };
        }, pixels);
        console.error(`pixel shortlist ${viewpoint.name}: ${JSON.stringify(shortlist)}`);
      }
      // An eye inside geometry renders a flat wash of one surface: no depth, no
      // edges, almost no variance. Measure the saved frame rather than trust the
      // coordinates, because a viewpoint can look sane and still be inside a wall.
      const frameStats = await measureFrame(path);
      console.error(`frame stats ${viewpoint.name}: ${JSON.stringify(frameStats)}`);
      shots.push(path);
      console.error(`shot ${viewpoint.name} at ${Date.now() - started}ms`);
    }

    console.log(JSON.stringify({ commit: sha, level, shots, consoleErrors }, null, 2));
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
