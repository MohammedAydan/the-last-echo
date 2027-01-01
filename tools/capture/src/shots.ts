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
import { VIEWPOINTS } from "./viewpoints.js";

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
  /**
   * The frame in horizontal bands, by screen row: the sky above the horizon,
   * the band the horizon sits in, the middle ground and the near ground.
   *
   * A whole-frame mean cannot answer "is the sky too bright" or "is the ground
   * too dark", because both move the same number. These bands are the same rows
   * in every frame taken at the same pose, so two skies can be compared band by
   * band and the difference is the sky and not the camera.
   */
  readonly bands: readonly { readonly band: string; readonly rows: string; readonly mean: number; readonly rgb: readonly [number, number, number] }[];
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
  const bandEdges = [0, 0.35, 0.5, 0.65, 1] as const;
  const bandNames = ["sky", "horizon", "mid-ground", "near-ground"] as const;
  const bandSums = bandNames.map(() => ({ l: 0, r: 0, g: 0, b: 0, n: 0 }));
  for (let index = 0; index < data.length; index += info.channels) {
    const luminance =
      0.2126 * (data[index] ?? 0) + 0.7152 * (data[index + 1] ?? 0) + 0.0722 * (data[index + 2] ?? 0);
    sum += luminance;
    sumSquares += luminance * luminance;
    if (luminance < 24) dark += 1;
    if (luminance < 60) under60 += 1;
    const pixel = index / info.channels;
    const row = Math.floor(pixel / info.width);
    const fraction = row / info.height;
    for (let band = 0; band < bandNames.length; band += 1) {
      if (fraction >= (bandEdges[band] as number) && fraction < (bandEdges[band + 1] as number)) {
        const target = bandSums[band] as { l: number; r: number; g: number; b: number; n: number };
        target.l += luminance;
        target.r += data[index] ?? 0;
        target.g += data[index + 1] ?? 0;
        target.b += data[index + 2] ?? 0;
        target.n += 1;
        break;
      }
    }
    if (row >= halfRow) {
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
    bands: bandSums.map((sum, band) => ({
      band: bandNames[band] as string,
      rows: `${Math.round((bandEdges[band] as number) * 100)}-${Math.round((bandEdges[band + 1] as number) * 100)}%`,
      mean: Math.round((sum.l / Math.max(1, sum.n)) * 10) / 10,
      rgb: [
        Math.round(sum.r / Math.max(1, sum.n)),
        Math.round(sum.g / Math.max(1, sum.n)),
        Math.round(sum.b / Math.max(1, sum.n)),
      ] as [number, number, number],
    })),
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
/**
 * Any other renderer switch, passed through verbatim: `--query "shadows=0"`.
 *
 * The renderer has a growing set of switches that exist to be compared rather
 * than shipped (`?shadows`, `?sun`, `?ibl`, `?lights`), and each one given its
 * own flag here is another argument the workflow can spell wrong. One
 * passthrough, and a switch the renderer does not accept shows up as two
 * identical frames instead of as a capture that quietly kept the default.
 */
const extraQuery = argument("query", "").replace(/^&+/, "");
// Which ground path draws the plateau: the slab grid this level has always had,
// or the clipmap. Both live in the same build so the frames are comparable.
const ground = argument("ground", "clipmap");
const groundQuery = `&ground=${ground}`;
const to = Number(argument("to", "99"));
// A software rasteriser on a small box cannot always hold a 1600x900 frame in
// memory long enough to screenshot it. The size is a capture setting, never a
// game setting: it changes how big the picture is, not how the level is built.
const width = Number(argument("width", "1600"));
const height = Number(argument("height", "900"));
/**
 * Which sky to light and draw, overriding the level's own.
 *
 * A comparison of two skies has to be the same build, the same camera and the
 * same everything else, with one value between them. Rebuilding with a second
 * level manifest would also change the build. The override is honoured only in
 * capture mode, and only for a sky the registry already names.
 */
const sky = argument("sky", "");
const skyQuery = sky === "" ? "" : `&sky=${encodeURIComponent(sky)}`;

// The poses live in viewpoints.ts so the UI capture and this one shoot the same
// camera: a HUD frame and a viewpoint frame taken at the same name must agree.


const main = async (): Promise<void> => {
  mkdirSync(REPORTS_DIR, { recursive: true });
  const sha = commit();
  console.error(`commit: ${sha}`);
  const server = await startPreviewServer(DEFAULT_URL);
  const { browser, page, consoleErrors } = await launch({ width, height });

  try {
    await page.goto(`${DEFAULT_URL}?capture=1&start=1${postQuery}${groundQuery}${bodyQuery}${rowQuery}${skyQuery}${extraQuery === "" ? "" : `&${extraQuery}`}&level=${level}`, { waitUntil: "domcontentloaded" });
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

    // Where the camera actually is, with every frame. A measurement that
    // describes a problem has to carry the eye it was taken from: the last frame
    // with a black band in it was read as distances by someone who did not know
    // the eye height of the pose, and the numbers that came back were impossible.
    const cameraAt = await page.evaluate(() => {
      const api = (window as unknown as { __ECHO_PLAYER__?: { snapshot?: () => unknown } }).__ECHO_PLAYER__;
      const snapshot = api?.snapshot?.();
      if (snapshot === undefined || snapshot === null) return null;
      const s = snapshot as { position?: unknown; yaw?: unknown; stance?: unknown };
      // position is an array in PlayerSnapshot, not an object: the first version
      // of this line read `.x` off it and printed {}, which is what a wrong
      // assumption about a shape looks like when it is never checked.
      return { position: s.position ?? null, yaw: s.yaw ?? null, stance: s.stance ?? null };
    });
    console.log(`camera position: ${JSON.stringify(cameraAt)}`);

    // The air, because the fog colour is the horizon's own mean times the sky's
    // intensity: when the sun's azimuth moved, the horizon the colour is measured
    // on moved with it, and the far ground dimmed by an order of magnitude while
    // the near ground only followed the exposure. One line settles which of the
    // two happened.
    const air = await page.evaluate(() => {
      const api = (window as unknown as { __ECHO_AIR__?: { fogColor?: unknown; density?: unknown; horizon?: unknown } }).__ECHO_AIR__;
      if (api === undefined) return null;
      return { fogColor: api.fogColor ?? null, density: api.density ?? null, horizon: api.horizon ?? null };
    });
    console.log(`air: ${JSON.stringify(air)}`);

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

    // What the near ground is actually shaded with, read from the material the
    // renderer holds rather than inferred from the pixels. The near sand reads 86
    // against an albedo of 0.356 linear, which is a factor of two being taken
    // somewhere no material number shows: the occlusion channel of the ORM map is
    // the first candidate, and nothing outside the renderer can read it.
    const groundMaterial = await page.evaluate(() => {
      const app = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
      const stack: any[] = app?.root === undefined ? [] : [app.root];
      // The ground is an entity, not a name that contains "sand". The first
      // version of this matched /ground|sand|clipmap|slab/ against the entity
      // and material names together and returned whichever the traversal
      // popped first - `merged-row:sandbag:7`, a sandbag, because "sandbag"
      // contains "sand". It printed a confident line about a material that was
      // not the ground. The clipmap names its own entities: the root is
      // `ground-clipmap` and each level is `ground-level-<index>-<kind>`, which
      // is also how light-audit.ts finds the innermost one.
      const isGround = /^(ground-clipmap|ground-level-\d+-)/;
      // No named function in here, and not for style: the bundler's keep-names
      // pass rewrites a named arrow into `__name(fn, "fn")`, `__name` does not
      // exist in the page, and every frame of the run dies with
      // `ReferenceError: __name is not defined`. The first version of this block
      // had a named `levelOf` and took all four capture parts down with it.
      const found: { level: number; entity: string; material: any }[] = [];
      let examined = 0;
      while (stack.length > 0) {
        const node = stack.pop();
        const name: string = node?.name ?? "";
        const instances = node?.render?.meshInstances;
        if (Array.isArray(instances)) {
          examined += 1;
          if (isGround.test(name)) {
            const match = /^ground-level-(\d+)-/.exec(name);
            const level = match === null ? Number.POSITIVE_INFINITY : Number(match[1]);
            for (const instance of instances) found.push({ level, entity: name, material: instance?.material });
          }
        }
        for (const child of node?.children ?? []) stack.push(child);
      }
      // Sorted by level, not by the order the stack happened to pop: level 0 is
      // the innermost ring, the cells under the camera's feet.
      found.sort((a, b) => a.level - b.level || a.entity.localeCompare(b.entity));
      const chosen = found[0];
      if (chosen === undefined) return { examined, candidates: [] as string[], entity: null };
      const material = chosen.material;
      const diffuse = material?.diffuse;
      const occlusion = material?.occludeSpecular ?? material?.occlusion ?? null;
      return {
        examined,
        candidates: found.map((entry) => `${entry.entity} / ${entry.material?.name ?? ""}`),
        entity: chosen.entity,
        material: material?.name ?? null,
        diffuse: diffuse === undefined ? null : [diffuse.r, diffuse.g, diffuse.b],
        vertexColor: material?.vertexColor ?? null,
        useMetalness: material?.useMetalness ?? null,
        metalness: material?.metalness ?? null,
        gloss: material?.gloss ?? null,
        occludeSpecular: occlusion,
        occlusionMap: material?.occlusionMap === undefined || material?.occlusionMap === null ? null : "set",
      };
    });
    console.log(`ground material: ${JSON.stringify(groundMaterial)}`);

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
    const skyState = await page.evaluate(() => ({ resolve: (window as unknown as Record<string, any>)["__ECHO_SKY_RESOLVE__"], asset: (window as unknown as Record<string, any>)["__ECHO_SKY_ASSET__"], state: (window as unknown as Record<string, any>)["__ECHO_SKY__"], atlas: (window as unknown as Record<string, any>)["__ECHO_ATLAS__"] ?? null }));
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
      // Freeze, capture, resume.
      //
      // This is a workaround for a capture wall, NOT a rendering choice: a
      // software rasteriser is saturated by the render loop and will not hand
      // the compositor a frame while it is drawing, so the screenshot times out
      // with the scene perfectly fine. The frame captured is the last one the
      // loop presented, which is the posed frame. Do not copy this into a real
      // capture path: a capture that returns by changing what is rendered is a
      // lie, and this one changes only when it is drawn, not what.
      //
      // a 30 s screenshot timeout against a frame that takes 47 s is a race, not
      // a hang. The viewpoint before this one finished in 47 s on the same page
      // and this one was reported as a hang, and the difference was that the
      // timeout here was the Playwright default while the pose that costs the
      // most was the one that lost the race.
      // A guard that passes in silence when the condition is unmet is not a
      // guard, it is a cover. If the engine is not on the page the freeze does
      // nothing, the screenshot falls back to racing the render loop, and a
      // frame that arrives anyway would be read as proof the fix works.
      const froze = await page.evaluate(() => {
        const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
        if (engine === undefined) return false;
        engine.autoRender = false;
        // One more frame, of the pose that was just set: freezing without this
        // captures whatever was on screen before the view changed.
        engine.renderNextFrame = true;
        return true;
      });
      if (!froze) {
        console.error(
          "capture: __ECHO_ENGINE__ not found - freeze skipped, the screenshot is racing the render loop and may time out",
        );
      }
      await page.waitForTimeout(400);
      await page.screenshot({ path, timeout: 180_000 });
      await page.evaluate(() => {
        const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
        if (engine !== undefined)
          engine.autoRender = true;
      });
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
      // The clipmap's own accounting, read at the shutter and again after ten
      // seconds of standing still. A rebuild that runs while nothing moves is a
      // per-frame cost that no draw-call count shows: `upload()` clears the mesh
      // and reallocates it, and the vertex loop behind it walks sixteen thousand
      // vertices through the macro-tone fbm. Two reads of one counter, ten
      // seconds apart, at one camera, is the whole measurement - and a rebuild
      // count that climbs while the camera is parked is the answer, not a hint.
      const clipmapCounters = async (): Promise<unknown> =>
        page.evaluate(() => {
          const clipmap = (window as unknown as Record<string, any>)["__ECHO_CLIPMAP__"];
          if (clipmap === undefined || clipmap === null) return null;
          const times = clipmap.rebuildTimes ?? [];
          return {
            stats: clipmap.stats ?? null,
            rebuildCount: clipmap.rebuildCount ?? null,
            rebuildTimesLast: Array.isArray(times) ? times.slice(-8) : null,
          };
        });
      // Boot's marks, with the scene build's own stages inside them: the
      // build takes a `mark` callback now, so `scene-build` is not one number
      // covering the ground, the structures and the props at once. Printed as
      // the gap between consecutive marks, because a timestamp answers "when"
      // and the question is "how much".
      const bootMarks = await page.evaluate(
        () => (window as unknown as Record<string, any>)["__ECHO_BOOT__"] ?? null,
      );
      const stageCosts = Array.isArray(bootMarks)
        ? (bootMarks as { stage: string; atMs: number }[]).map((entry, index, all) => {
            const previous = index === 0 ? 0 : (all[index - 1]?.atMs ?? entry.atMs);
            return { stage: entry.stage, atMs: entry.atMs, costMs: entry.atMs - previous };
          })
        : null;
      console.error(`boot marks ${viewpoint.name}: ${JSON.stringify(stageCosts)}`);
      const terrainMarks = await page.evaluate(
        () => (window as unknown as Record<string, any>)["__ECHO_TERRAIN_MARKS__"] ?? null,
      );
      console.error(`terrain marks ${viewpoint.name}: ${JSON.stringify(terrainMarks)}`);
      const masonry = await page.evaluate(
        () => (window as unknown as Record<string, any>)["__ECHO_MASONRY__"] ?? null,
      );
      console.error(`masonry ${viewpoint.name}: ${JSON.stringify(masonry)}`);
      const clipmapAtShutter = await clipmapCounters();
      await page.waitForTimeout(10_000);
      const clipmapAfterStanding = await clipmapCounters();
      console.error(
        `clipmap ${viewpoint.name}: ${JSON.stringify({ atShutter: clipmapAtShutter, after10s: clipmapAfterStanding })}`,
      );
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
