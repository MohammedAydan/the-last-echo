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

/**
 * How much a caster changes the ground it should be shadowing.
 *
 * Two frames from the same camera, one with the caster and one without: every
 * pixel that got brighter when the caster was hidden was in its shadow. The
 * whole frame is compared rather than a hand-picked window, because a window is
 * a guess about where the shadow falls, and a wrong guess reports a missing
 * shadow when the shadow is only elsewhere.
 */
const measureShadowDelta = async (
  withCaster: string,
  withoutCaster: string,
  threshold = 3,
): Promise<{
  pixels: number;
  fractionDarker: number;
  meanDrop: number;
  maxDrop: number;
  bbox: readonly [number, number, number, number] | null;
  centroid: readonly [number, number] | null;
}> => {
  const WIDTH = 400;
  const HEIGHT = 225;
  const read = async (path: string): Promise<Buffer> =>
    sharp(path).resize(WIDTH, HEIGHT, { fit: "fill" }).removeAlpha().raw().toBuffer();
  const [a, b] = await Promise.all([read(withCaster), read(withoutCaster)]);
  const length = Math.min(a.length, b.length);
  const pixels = length / 3;
  let darker = 0;
  let drop = 0;
  let maxDrop = 0;
  let minX = WIDTH;
  let minY = HEIGHT;
  let maxX = -1;
  let maxY = -1;
  let sumX = 0;
  let sumY = 0;
  for (let index = 0; index + 2 < length; index += 3) {
    const la = 0.2126 * (a[index] ?? 0) + 0.7152 * (a[index + 1] ?? 0) + 0.0722 * (a[index + 2] ?? 0);
    const lb = 0.2126 * (b[index] ?? 0) + 0.7152 * (b[index + 1] ?? 0) + 0.0722 * (b[index + 2] ?? 0);
    const delta = lb - la;
    if (delta > threshold) {
      darker += 1;
      drop += delta;
      if (delta > maxDrop) maxDrop = delta;
      const pixel = index / 3;
      const x = Math.floor(pixel % WIDTH);
      const y = Math.floor(pixel / WIDTH);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      sumX += x;
      sumY += y;
    }
  }
  return {
    pixels: Math.round(pixels),
    fractionDarker: pixels === 0 ? 0 : darker / pixels,
    meanDrop: darker === 0 ? 0 : drop / darker,
    maxDrop,
    bbox: maxX < 0 ? null : ([minX, minY, maxX, maxY] as const),
    centroid: darker === 0 ? null : ([sumX / darker, sumY / darker] as const),
  };
};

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
// A capture with the shadow pass turned off, for the A/B that says whether the
// shadows reach the ground at all. It is a capture setting: the level is built
// exactly as it is, and only the lights stop casting after the scene is ready.
const shadowsOff = argument("shadows", "on") === "off";
// The lookup coordinates are inside the map and the flags are right, so the last
// variable is the depth comparison itself: a bias large enough to push the
// receiver in front of the caster erases a shadow with no error anywhere.
const biasZeroed = argument("shadows", "on") === "bias0";
// A small receiver of the same material next to the tent, to separate "the map
// has no caster there" from "this 240 m slab cannot receive". Same material,
// same receiveShadows, 2 m across instead of 240.
const smallProbe = argument("probe", "off") === "ground";
// The ground-material bisect. The plateau slabs are the only surfaces in the
// scene that do not receive a shadow, and their reported shadow state is
// identical to the pit floor's, so the difference has to be in the material.
// Each variant removes one part of it, in the order that narrows fastest.
const groundVariant = argument("ground", "full");
const frameSuffix = shadowsOff
  ? "-noshadow"
  : biasZeroed
    ? "-bias0"
    : groundVariant !== "full"
      ? `-ground-${groundVariant}`
      : "";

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
  // Three metres off the north face, at the height of a person standing on the
  // floor: close enough to judge the relief rather than the composition.
  { name: "19-wall-close", position: [4.6, 0.9, -1.6], lookAt: [7.6, 0.1, 0.9], pitch: -14 },
  // The same face seen from outside the pit, at the rim: this is where a person
  // actually stands to look at a cut, and the eye height is the rim's, not a
  // guessed pit-floor height.
  { name: "20-wall-from-rim", position: [9.6, 0, -0.2], lookAt: [11.8, -1.7, 3.0], pitch: -24 },
  // The tent from the side its shadow falls on. The sun sits at 22 degrees of
  // elevation on an azimuth of 14, so a 2.6 m tent throws about 6.5 m of shadow
  // toward 194 degrees: to the south and slightly west of it. From the camera
  // that frames the camp the shadow lands behind the tent, which is why the
  // camp reads as unshadowed while the pit edge clearly is not.
  { name: "21-tent-shadow", position: [-13.5, 0, 1.0], lookAt: [-10.2, 0.6, 14.6], pitch: -8 },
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
    await page.goto(`${DEFAULT_URL}?capture=1${postQuery}&level=${level}`, { waitUntil: "domcontentloaded" });
    // A software renderer loading a level of this size needs longer than a
    // minute to reach ready; the wait is a capture setting, not a game one.
    await page.waitForFunction(() => window.__ECHO_APP__?.state === "ready", undefined, { timeout: 90_000 });
    await page.waitForFunction(() => window.__ECHO_PLAYER__ !== undefined, undefined, { timeout: 30_000 });
    // Let textures finish decoding and the shadow map settle.
    await page.waitForTimeout(1500);
    if (groundVariant !== "full") {
      const swapped = await page.evaluate((variant: string) => {
        const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
        if (engine === undefined) return -1;
        let count = 0;
        engine.root.forEach((node: any) => {
          const name = String(node.name ?? "");
          if (!name.startsWith("ground-slab-")) return;
          const render = node.render;
          const instances = render?.meshInstances ?? [];
          for (const instance of instances) {
            const source = instance.material;
            const material = source.clone();
            if (variant === "plain") {
              material.diffuseMap = null;
              material.normalMap = null;
              material.glossMap = null;
              material.metalnessMap = null;
              material.aoMap = null;
              material.diffuseDetailMap = null;
              material.diffuseVertexColor = false;
              material.diffuse = source.diffuse.clone();
            } else if (variant === "base") {
              material.diffuseDetailMap = null;
              material.diffuseVertexColor = false;
            } else if (variant === "detail") {
              material.diffuseVertexColor = false;
            } else if (variant === "vertex") {
              material.diffuseDetailMap = null;
              material.diffuseVertexColor = true;
            }
            material.update();
            instance.material = material;
            count += 1;
          }
        });
        return count;
      }, groundVariant);
      console.error(`ground variant ${groundVariant}: ${swapped} slab instance(s) re-materialled`);
      await page.waitForTimeout(1200);
    }
    if (smallProbe) {
      // The 2x2 that decides whether the ground's failure to receive a shadow is
      // the material or the geometry. Two geometries, two materials, one
      // variable per frame:
      //
      //   slab geometry + slab material   the level as it ships, no shadow
      //   quad geometry + slab material   a new mesh, same material, no shadow
      //   quad geometry + pit material    the material that does receive
      //   slab geometry + pit material    the level's own slab wearing it
      //
      // Plus a plain StandardMaterial created at capture time, which has never
      // been near a scene without a shadow-casting light: the control for the
      // "compiled before the sun existed" explanation.
      //
      // The recorder panel is hidden here as well as below, because the sweep
      // captures before that point: the panel covered the region being measured
      // and the diff against the control frame was the panel, not the ground.
      await page.evaluate(() => {
        for (const panel of Array.from(document.querySelectorAll(".recorder-panel"))) {
          (panel as HTMLElement).style.display = "none";
        }
      });
      const tentShot = VIEWPOINTS.find((viewpoint) => viewpoint.name === "21-tent-shadow");
      if (tentShot === undefined) throw new Error("no 21-tent-shadow viewpoint");
      const tentYaw = yawTo(tentShot.position, tentShot.lookAt);
      const tentPitch = tentShot.pitch ?? pitchTo(tentShot.position, tentShot.lookAt);
      // The decisive case first: the level's own slab wearing the pit floor's
      // material. If a shadow appears there, the material is the whole cause.
      const cases: ReadonlyArray<readonly [number, string]> = [
        [0, "caster"],
        [0, "slabswap"],
        [20, "plain"],
      ];
      const look = async (label: string): Promise<void> => {
        await page.evaluate(
          ([x, y, z, yawDegrees, pitchDegrees]) => {
            window.__ECHO_PLAYER__!.setView([x, y, z], yawDegrees, pitchDegrees);
          },
          [tentShot.position[0], tentShot.position[1], tentShot.position[2], tentYaw, tentPitch] as const,
        );
        await page.waitForTimeout(700);
        const path = resolve(REPORTS_DIR, `${prefix}-21-tent-shadow-ground-${label}.png`);
        await page.screenshot({ path });
        const frameStats = await measureFrame(path);
        console.error(`frame stats ground-${label}: ${JSON.stringify(frameStats)}`);
      };
      for (const [size, which] of cases) {
        if (which === "caster") {
          const built = await page.evaluate(() => {
            const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
            if (engine === undefined) return { error: "not exposed" };
            let slab: any = null;
            let tent: any = null;
            engine.root.forEach((node: any) => {
              const name = String(node.name ?? "");
              if (slab === null && name.startsWith("ground-slab-")) slab = node;
              if (tent === null && name === "tent_bell") tent = node;
            });
            if (slab === null || tent === null) return { error: "no slab or no tent" };
            const slabMaterial = slab.render?.meshInstances?.[0]?.material;
            if (slabMaterial === undefined) return { error: "no slab material" };
            const Ctor = slabMaterial.constructor;
            const material = new Ctor();
            material.diffuse = new (slabMaterial.diffuse?.constructor ?? Object)(0.9, 0.2, 0.2);
            material.useMetalness = false;
            material.update();
            const base = tent.getPosition();
            const node = new (engine.root.constructor as any)("shadow-caster-probe");
            node.addComponent("render", { type: "box", material });
            node.setLocalScale(6, 0.3, 6);
            node.setPosition(base.x, base.y + 4, base.z - 4);
            node.render.castShadows = true;
            node.render.receiveShadows = false;
            engine.root.addChild(node);
            return { at: [base.x, base.y + 4, base.z - 4], material: String(material.name ?? "(unnamed)") };
          });
          console.error(`own caster above the ground: ${JSON.stringify(built)}`);
          await page.waitForTimeout(600);
          await look("own-caster");
          const gone = await page.evaluate(() => {
            const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
            if (engine === undefined) return false;
            let victim: any = null;
            engine.root.forEach((node: any) => {
              if (String(node.name ?? "") === "shadow-caster-probe") victim = node;
            });
            if (victim === null) return false;
            victim.destroy();
            return true;
          });
          console.error(`own caster removed: ${gone}`);
          await page.waitForTimeout(300);
          continue;
        }
        if (which === "slabswap") {
          const swapped = await page.evaluate(() => {
            const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
            if (engine === undefined) return { error: "not exposed" };
            let pit: any = null;
            engine.root.forEach((node: any) => {
              if (pit === null && String(node.name ?? "") === "merged:structure:pit_main:0") pit = node;
            });
            const pitMaterial = pit?.render?.meshInstances?.[0]?.material;
            if (pitMaterial === undefined || pitMaterial === null) return { error: "no pit material" };
            const saved: any[] = [];
            engine.root.forEach((node: any) => {
              if (!String(node.name ?? "").startsWith("ground-slab-")) return;
              const instances = node.render?.meshInstances ?? [];
              for (const instance of instances) {
                saved.push({ instance, material: instance.material });
                instance.material = pitMaterial;
              }
            });
            (window as unknown as Record<string, any>)["__SLAB_SWAP__"] = saved;
            const slabMaterial = saved[0]?.material;
            return {
              slabs: saved.length,
              pitMaterialIsSlabMaterial: pitMaterial === slabMaterial,
              pitMaterialUuid: String(pitMaterial.getGuid?.() ?? pitMaterial.id ?? "?"),
              slabMaterialUuid: String(slabMaterial?.getGuid?.() ?? slabMaterial?.id ?? "?"),
            };
          });
          console.error(`slab wearing the pit material: ${JSON.stringify(swapped)}`);
          await page.waitForTimeout(500);
          await look("slab-pit");
          const restored = await page.evaluate(() => {
            const saved = (window as unknown as Record<string, any>)["__SLAB_SWAP__"] ?? [];
            for (const entry of saved) entry.instance.material = entry.material;
            (window as unknown as Record<string, any>)["__SLAB_SWAP__"] = [];
            return saved.length;
          });
          console.error(`slab material restored on ${restored} instance(s)`);
          await page.waitForTimeout(300);
          continue;
        }
        const made = await page.evaluate(([extent, source]: readonly [number, string]) => {
          try {
          const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
          const pc = (window as unknown as Record<string, any>)["__ECHO_PC__"];
          if (engine === undefined || pc === undefined) return { error: "not exposed" };
          let slab: any = null;
          let pit: any = null;
          let tent: any = null;
          engine.root.forEach((node: any) => {
            const name = String(node.name ?? "");
            if (slab === null && name.startsWith("ground-slab-")) slab = node;
            if (pit === null && name === "merged:structure:pit_main:0") pit = node;
            if (tent === null && name === "tent_bell") tent = node;
          });
          if (slab === null) return { error: "no ground slab" };
          if (tent === null) return { error: "no tent" };
          const slabInstance = slab.render?.meshInstances?.[0];
          if (slabInstance === undefined) return { error: "no slab instance" };
          let material = slabInstance.material;
          if (source === "pit") {
            const pitInstance = pit?.render?.meshInstances?.[0];
            if (pitInstance === undefined) return { error: "no pit instance" };
            material = pitInstance.material;
          }
          if (source === "plain") {
            // The page does not expose StandardMaterial, so take the constructor
            // off a material that exists: a fresh instance, compiled for the
            // first time here, long after the sun was created.
            const Ctor = slabInstance.material?.constructor;
            if (Ctor === undefined) return { error: "no material constructor" };
            material = new Ctor();
            material.diffuse = new (slabInstance.material.diffuse?.constructor ?? Object)(0.45, 0.42, 0.38);
            material.useMetalness = false;
            material.update();
          }
          const base = tent.getPosition();
          const half = extent / 2;
          // Four metres south of the tent, on open ground: the shadow falls that
          // way and a quad centred under the tent would be hidden by the tent.
          const cx = base.x;
          const cz = base.z - 4;
          const y = base.y + 0.02;
          const positions = new Float32Array([
            cx - half, y, cz - half, cx + half, y, cz - half, cx + half, y, cz + half, cx - half, y, cz + half,
          ]);
          const normals = new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]);
          const uvs = new Float32Array([0, 0, extent, 0, extent, extent, 0, extent]);
          const indices = new Uint32Array([0, 2, 1, 0, 3, 2]);
          const mesh = new pc.Mesh(engine.graphicsDevice);
          mesh.setPositions(positions);
          mesh.setNormals(normals);
          mesh.setUvs(0, uvs);
          mesh.setIndices(indices);
          mesh.update(pc.PRIMITIVE_TRIANGLES);
          const node = new pc.Entity(`ground-probe-${source}-${extent}`);
          node.addComponent("render", { meshInstances: [new pc.MeshInstance(mesh, material, node)] });
          node.render.receiveShadows = true;
          node.render.castShadows = false;
          engine.root.addChild(node);
          return {
            extent,
            source,
            centre: [cx, y, cz],
            materialName: String(material.name ?? "(unnamed)"),
          };
          } catch (error) {
            return { error: String((error as Error)?.message ?? error) };
          }
        }, [size, which] as const);
        console.error(`ground probe ${which} ${size} m: ${JSON.stringify(made)}`);
        await page.waitForTimeout(500);
        await look(`${size}-${which}`);
        const removed = await page.evaluate((name: string) => {
          const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
          if (engine === undefined) return false;
          let victim: any = null;
          engine.root.forEach((node: any) => {
            if (String(node.name ?? "") === name) victim = node;
          });
          if (victim === null) return false;
          victim.destroy();
          return true;
        }, `ground-probe-${which}-${size}`);
        console.error(`ground probe ${which} ${size} m removed: ${removed}`);
        await page.waitForTimeout(300);
      }
    }
    if (biasZeroed) {
      const changed = await page.evaluate(() => {
        const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
        if (engine === undefined) return 0;
        let count = 0;
        engine.root.forEach((node: any) => {
          if (node.light !== undefined && node.light !== null) {
            node.light.shadowBias = 0;
            node.light.normalOffsetBias = 0;
            count += 1;
          }
        });
        return count;
      });
      console.error(`bias zeroed on ${changed} light(s)`);
      await page.waitForTimeout(1200);
    }
    if (shadowsOff) {
      const turnedOff = await page.evaluate(() => {
        const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
        if (engine === undefined) return 0;
        let count = 0;
        engine.root.forEach((node: any) => {
          if (node.light !== undefined && node.light !== null) {
            node.light.castShadows = false;
            count += 1;
          }
        });
        return count;
      });
      console.error(`shadows off: ${turnedOff} light(s) stopped casting`);
      await page.waitForTimeout(1200);
    }
    // The recorder panel belongs to the player's UI, not to a place: hide it so
    // a capture shows the level.
    await page.evaluate(() => {
      for (const panel of Array.from(document.querySelectorAll(".recorder-panel"))) {
        (panel as HTMLElement).style.display = "none";
      }
    });

    // The known-good frame changed two things at once: the sun's angle and its
    // height. This separates them, at the level's own scene, logging the shadow
    // camera's real ortho height and near/far clip at each step, because the
    // sweep over shadowDistance changed nothing at all.
    if (argument("probe", "off") === "sun") {
      const tentShot = VIEWPOINTS.find((viewpoint) => viewpoint.name === "21-tent-shadow");
      if (tentShot === undefined) throw new Error("no 21-tent-shadow viewpoint");
      const yaw = yawTo(tentShot.position, tentShot.lookAt);
      const pitch = tentShot.pitch ?? pitchTo(tentShot.position, tentShot.lookAt);
      await page.evaluate(
        ([x, y, z, yawDegrees, pitchDegrees]) => {
          window.__ECHO_PLAYER__!.setView([x, y, z], yawDegrees, pitchDegrees);
        },
        [tentShot.position[0], tentShot.position[1], tentShot.position[2], yaw, pitch] as const,
      );
      await page.waitForTimeout(800);
      const cases: ReadonlyArray<readonly [string, number, number, number]> = [
        ["shipped-22-y40", -22, 14, 40],
        ["angle22-y10", -22, 14, 10],
        ["angle45-y40", -45, 35, 40],
        ["angle45-y10", -45, 35, 10],
      ];
      for (const [label, elevation, azimuth, height] of cases) {
        const applied = await page.evaluate(([elev, azim, y]: readonly [number, number, number]) => {
          const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
          const sun = engine?.root.findByName("sun-light");
          if (sun === undefined || sun === null) return { error: "no sun" };
          sun.setEulerAngles(elev, azim, 0);
          sun.setLocalPosition(0, y, 0);
          const cameraComponent = engine.root.findByName("player-camera")?.camera;
          const light = sun.light?.light;
          const data = light?.getRenderData?.(cameraComponent?.camera, 0);
          return {
            orthoHeight: data?.shadowCamera?.orthoHeight ?? null,
            nearClip: data?.shadowCamera?.nearClip ?? null,
            farClip: data?.shadowCamera?.farClip ?? null,
            casters: Array.isArray(data?.visibleCasters) ? data.visibleCasters.length : null,
          };
        }, [elevation, azimuth, height] as const);
        console.error(`sun ${label}: ${JSON.stringify(applied)}`);
        await page.waitForTimeout(1200);
        const path = resolve(REPORTS_DIR, `${prefix}-21-sun-${label}.png`);
        await page.screenshot({ path });
        console.error(`frame stats sun-${label}: ${JSON.stringify(await measureFrame(path))}`);
      }
    }

    // The shadow is the wrong SIZE, not the wrong contrast: a 2.6 m tent at 22
    // degrees throws a shadow about 6.4 m long, which at this camera is some 740
    // pixels, and the patch measured 141 by 82. This varies the shadow camera
    // itself rather than shadowDistance, because the earlier sweep moved that and
    // the far clip did not follow it.
    //
    // Each value is written, read back, and reported: if PlayCanvas recomputes the
    // camera from the light every frame, the write does not stick and the run must
    // say so instead of reporting five identical frames as a result.
    if (argument("probe", "off") === "frustum") {
      const tentShot = VIEWPOINTS.find((viewpoint) => viewpoint.name === "21-tent-shadow");
      if (tentShot === undefined) throw new Error("no 21-tent-shadow viewpoint");
      const yaw = yawTo(tentShot.position, tentShot.lookAt);
      const pitch = tentShot.pitch ?? pitchTo(tentShot.position, tentShot.lookAt);
      await page.evaluate(
        ([x, y, z, yawDegrees, pitchDegrees]) => {
          window.__ECHO_PLAYER__!.setView([x, y, z], yawDegrees, pitchDegrees);
        },
        [tentShot.position[0], tentShot.position[1], tentShot.position[2], yaw, pitch] as const,
      );
      await page.waitForTimeout(1000);
      const cases: ReadonlyArray<readonly [string, string, number | null]> = [
        ["shipped", "none", null],
        ["far60", "far", 60],
        ["far200", "far", 200],
        ["ortho120", "ortho", 120],
        ["ortho240", "ortho", 240],
      ];
      for (const [label, which, value] of cases) {
        const applied = await page.evaluate(([mode, target]: readonly [string, number | null]) => {
          const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
          const sun = engine.root.findByName("sun-light");
          const camera = engine.root.findByName("player-camera")?.camera?.camera;
          const data = sun?.light?.light?.getRenderData?.(camera, 0);
          const shadowCamera = data?.shadowCamera;
          if (shadowCamera === undefined || shadowCamera === null) return { error: "no shadow camera" };
          if (mode === "far" && target !== null) shadowCamera.farClip = target;
          if (mode === "ortho" && target !== null) shadowCamera.orthoHeight = target;
          const after = sun.light.light.getRenderData(camera, 0)?.shadowCamera;
          return {
            farClip: after?.farClip ?? null,
            orthoHeight: after?.orthoHeight ?? null,
            nearClip: after?.nearClip ?? null,
            stuck: mode === "none" ? null : (mode === "far" ? after?.farClip === target : after?.orthoHeight === target),
          };
        }, [which, value] as const);
        console.error(`frustum ${label}: ${JSON.stringify(applied)}`);
        await page.waitForTimeout(900);
        const withCaster = resolve(REPORTS_DIR, `${prefix}-21-frustum-${label}-with.png`);
        await page.screenshot({ path: withCaster });
        await page.evaluate(() => {
          const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
          const tent = engine.root.findByName("structure:tent_a");
          if (tent === null || tent === undefined) return;
          const stack: any[] = [tent];
          while (stack.length > 0) {
            const node = stack.pop();
            const list = node.render?.meshInstances;
            if (Array.isArray(list)) for (const instance of list) instance.castShadow = false;
            for (const child of node.children ?? []) stack.push(child);
          }
        });
        await page.waitForTimeout(900);
        const withoutCaster = resolve(REPORTS_DIR, `${prefix}-21-frustum-${label}-without.png`);
        await page.screenshot({ path: withoutCaster });
        console.error(`frame stats frustum-${label}: ${JSON.stringify(await measureShadowDelta(withCaster, withoutCaster))}`);
        await page.evaluate(() => {
          const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
          const tent = engine.root.findByName("structure:tent_a");
          if (tent === null || tent === undefined) return;
          const stack: any[] = [tent];
          while (stack.length > 0) {
            const node = stack.pop();
            const list = node.render?.meshInstances;
            if (Array.isArray(list)) for (const instance of list) instance.castShadow = true;
            for (const child of node.children ?? []) stack.push(child);
          }
        });
      }
    }

    // The frustum probe killed the last theory about the shadow camera: far clip
    // at ten times and ortho height at five times both stuck, and all five frames
    // came back identical to three decimals. So the shadow is not clipped. What is
    // left is where it lands. From the shipped viewpoint the caster hides most of
    // its own shadow, so this looks straight down, and it reports the patch in
    // square metres as well as pixels: the scale comes from projecting two ground
    // points one metre apart through the live camera, not from a field of view
    // guess, so "39 pixels" becomes a real area.
    // The top-down probe, second version.
    //
    // The first version had two defects and both were in the instrument.
    //
    // 1. The scale came from CameraComponent.worldToScreen, which writes into and
    //    returns the vector it is handed; the two projections compared through
    //    that path came back equal, so pxPerMetre was 0 and every metre figure in
    //    the report was 0 by arithmetic while the pixel counts were real. The
    //    scale is now derived from the camera's own vertical field of view and
    //    asserted, and it is derived twice from two camera heights: a metre at
    //    8 m must be twice as many pixels as a metre at 16 m. Two independent
    //    numbers that agree are a scale; one number is a guess.
    //
    // 2. The comparison was "casting" against "not casting" only. If that flag
    //    removes the mesh's contribution to more than the shadow pass, every
    //    with/without probe ever run measured the difference between a mesh being
    //    in the scene and not. So four frames per case:
    //
    //      A  present, casting          the real scene
    //      B  present, not casting      what the flag changes
    //      C  absent entirely           what removing the mesh changes
    //      D  A again, nothing touched  the noise floor
    //
    //    The test is B against A and C: if B is closer to C than to A, the flag
    //    is not a shadow switch and the measurement is not about a shadow. And
    //    the threshold is set from D rather than chosen: a pixel counts as
    //    changed when it moves by more than the worst the noise floor produced,
    //    so a global shift cannot masquerade as a patch.
    if (argument("probe", "off") === "topdown") {
      const tentShot = VIEWPOINTS.find((viewpoint) => viewpoint.name === "21-tent-shadow");
      if (tentShot === undefined) throw new Error("no 21-tent-shadow viewpoint");

      const framePath = (label: string, state: string): string =>
        resolve(REPORTS_DIR, `${prefix}-21-topdown-${label}-${state}.png`);

      /** Puts the camera straight down over the tent from `height` metres. */
      const lookDown = async (height: number): Promise<void> => {
        await page.evaluate(
          ([x, y, z]) => {
            window.__ECHO_PLAYER__!.setView([x, y, z], 0, -88);
          },
          [tentShot.lookAt[0], height, tentShot.lookAt[2]] as const,
        );
        await page.waitForTimeout(1000);
      };

      /**
       * Pixels per metre on the ground under the camera, from the camera's own
       * vertical field of view: the visible height at distance d is
       * 2 d tan(fov/2) metres, spread over the framebuffer's height in pixels.
       * No projection call, so there is nothing here that can return a silent 0.
       */
      const pixelsPerMetre = async (): Promise<{ value: number; distance: number; fov: number; height: number }> => {
        const measured = await page.evaluate(() => {
          const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
          const camEntity = engine.root.findByName("player-camera");
          const cam = camEntity?.camera?.camera;
          if (cam === undefined || cam === null || camEntity === undefined || camEntity === null) return { error: "no camera" };
          const device = engine.graphicsDevice;
          const groundY = 0;
          const distance = camEntity.getPosition().y - groundY;
          const fovRadians = (cam.fov * Math.PI) / 180;
          return {
            fov: cam.fov,
            deviceHeight: device.height,
            distance,
            metresPerPixel: (2 * distance * Math.tan(fovRadians / 2)) / device.height,
          };
        });
        if (typeof measured.metresPerPixel !== "number" || !(measured.metresPerPixel > 0) || !(measured.distance > 0)) {
          throw new Error(`topdown: no usable scale: ${JSON.stringify(measured)}`);
        }
        return {
          value: 1 / measured.metresPerPixel,
          distance: measured.distance,
          fov: measured.fov,
          height: measured.deviceHeight,
        };
      };

      /**
       * Sets how the caster is present. `absent` disables the node rather than
       * turning its shadow off, because those are the two things this probe has
       * to tell apart.
       */
      const setCaster = async (mode: "casting" | "not-casting" | "absent"): Promise<void> => {
        await page.evaluate((wanted: string) => {
          const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
          const tent = engine.root.findByName("structure:tent_a");
          if (tent === null || tent === undefined) throw new Error("topdown: no structure:tent_a");
          tent.enabled = wanted !== "absent";
          const stack: any[] = [tent];
          while (stack.length > 0) {
            const node = stack.pop();
            const list = node.render?.meshInstances;
            if (Array.isArray(list)) for (const instance of list) instance.castShadow = wanted === "casting";
            for (const child of node.children ?? []) stack.push(child);
          }
        }, mode);
        await page.waitForTimeout(800);
      };

      const shoot = async (label: string, state: string): Promise<string> => {
        const path = framePath(label, state);
        await page.screenshot({ path });
        return path;
      };

      const report = async (label: string, pixelsPerMetreAtGround: number): Promise<void> => {
        const metresPerPixel = 1 / pixelsPerMetreAtGround;

        await setCaster("casting");
        const a = await shoot(label, "A-casting");
        await setCaster("not-casting");
        const b = await shoot(label, "B-not-casting");
        await setCaster("absent");
        const c = await shoot(label, "C-absent");
        await setCaster("casting");
        const d = await shoot(label, "D-repeat");

        // The noise floor first: same scene, same state, two frames. Whatever
        // moves between them is not an effect, so nothing smaller counts.
        const floor = await measureShadowDelta(a, d);
        const threshold = Math.max(3, Math.ceil(floor.maxDrop) + 1);

        const aToB = await measureShadowDelta(a, b, threshold);
        const aToC = await measureShadowDelta(a, c, threshold);

        // Which of A and C is B nearer, in changed pixels: the whole question.
        const bNearerTo =
          aToB.fractionDarker <= aToC.fractionDarker ? "A" : "C";
        const flagIsShadowOnly = bNearerTo === "A";

        console.error(
          `topdown ${label}: ${JSON.stringify({
            pixelsPerMetre: Number(pixelsPerMetreAtGround.toFixed(2)),
            metresPerPixel: Number(metresPerPixel.toFixed(5)),
            threshold,
            noiseFloor: { pixels: Math.round(floor.fractionDarker * floor.pixels), maxDrop: Number(floor.maxDrop.toFixed(2)) },
            flagChange: {
              pixels: Math.round(aToB.fractionDarker * aToB.pixels),
              areaM2: Number((aToB.fractionDarker * aToB.pixels * metresPerPixel * metresPerPixel).toFixed(3)),
              meanDrop: Number(aToB.meanDrop.toFixed(2)),
              maxDrop: Number(aToB.maxDrop.toFixed(2)),
            },
            meshChange: {
              pixels: Math.round(aToC.fractionDarker * aToC.pixels),
              areaM2: Number((aToC.fractionDarker * aToC.pixels * metresPerPixel * metresPerPixel).toFixed(3)),
              meanDrop: Number(aToC.meanDrop.toFixed(2)),
              maxDrop: Number(aToC.maxDrop.toFixed(2)),
            },
            flagIsShadowOnly,
            verdict: flagIsShadowOnly
              ? "the flag changes far less than removing the mesh, so it is switching the shadow and the patch above is a shadow"
              : "the flag changes about as much as removing the mesh, so it is not a shadow switch and this measurement is not about a shadow",
          })}`,
        );
      };

      // Scale from two heights, and the ratio is the check: 16 m must give half
      // the pixels per metre that 8 m gives, because the projection is linear.
      await lookDown(16);
      const scale16 = await pixelsPerMetre();
      await lookDown(8);
      const scale8 = await pixelsPerMetre();
      // Pixels per metre falls as distance rises, so the check is 8 m over 16 m.
      // The distances are the camera's own eye-to-ground distance, which is the
      // requested height plus the 1.7 m eye height: the request says 16 and 8 and
      // the measurement says 17.7 and 9.7, and both are printed so the difference
      // is visible rather than surprising.
      const ratio = scale8.value / scale16.value;
      if (!(ratio > 1.8 && ratio < 2.2)) {
        throw new Error(
          `topdown: the scale is not linear in distance; 8 m over 16 m gave ${ratio.toFixed(3)} where 2 is expected ` +
            `(${scale8.value.toFixed(2)} px/m at ${scale8.distance} m measured for a requested 8, ` +
            `${scale16.value.toFixed(2)} px/m at ${scale16.distance} m measured for a requested 16)`,
        );
      }
      if (!(scale16.value > 5 && scale16.value < 500)) {
        throw new Error(`topdown: ${scale16.value.toFixed(1)} px per metre at ${scale16.distance} m is not a plausible scale for a ${scale16.fov} degree camera`);
      }

      await lookDown(16);
      await report("16m", scale16.value);

      // The shipped viewpoint, measured the same way, so the numbers can be read
      // against the earlier runs.
      await page.evaluate(
        ([x, y, z, yawDegrees, pitchDegrees]) => {
          window.__ECHO_PLAYER__!.setView([x, y, z], yawDegrees, pitchDegrees);
        },
        [
          tentShot.position[0],
          tentShot.position[1],
          tentShot.position[2],
          yawTo(tentShot.position, tentShot.lookAt),
          tentShot.pitch ?? pitchTo(tentShot.position, tentShot.lookAt),
        ] as const,
      );
      await page.waitForTimeout(1200);
      const shippedScale = await pixelsPerMetre();
      await report("shipped", shippedScale.value);
    }

    // Two frames of the same camera with one variable between them: which source
    // dominates. The shipped rig is three omni lamps at 1.6 with an 11 m range
    // against a sun at 1.05, so near the camp the artificial light is stronger
    // than the sun and a correct cast shadow is a four percent darkening.
    //
    // The second frame is a real 22 degree desert: sun dominant, a small sky
    // fill, and the lamps dropped to what a shadowed camp interior gets rather
    // than removed, because a tent with no lamp in it is a different scene. The
    // sun's angle is not touched. Exposure is not touched, and the frame reports
    // that it was not, so the comparison is fair.
    if (argument("probe", "off") === "balance") {
      const tentShot = VIEWPOINTS.find((viewpoint) => viewpoint.name === "21-tent-shadow");
      if (tentShot === undefined) throw new Error("no 21-tent-shadow viewpoint");
      const yaw = yawTo(tentShot.position, tentShot.lookAt);
      const pitch = tentShot.pitch ?? pitchTo(tentShot.position, tentShot.lookAt);
      await page.evaluate(
        ([x, y, z, yawDegrees, pitchDegrees]) => {
          window.__ECHO_PLAYER__!.setView([x, y, z], yawDegrees, pitchDegrees);
        },
        [tentShot.position[0], tentShot.position[1], tentShot.position[2], yaw, pitch] as const,
      );
      await page.waitForTimeout(1200);
      const readLights = await page.evaluate(() => {
        const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
        const rows: any[] = [];
        const stack: any[] = [engine.root];
        while (stack.length > 0) {
          const node = stack.pop();
          if (node.light !== undefined && node.light !== null) {
            rows.push({ name: node.name, type: node.light.type, intensity: node.light.intensity, range: node.light.range ?? null });
          }
          for (const child of node.children ?? []) stack.push(child);
        }
        const camera = engine.root.findByName("player-camera")?.camera;
        return {
          lights: rows,
          exposure: camera?.toneMapping ?? null,
          gamma: camera?.gammaCorrection ?? null,
        };
      });
      console.error(`balance shipped: ${JSON.stringify(readLights)}`);
      const shipped = resolve(REPORTS_DIR, `${prefix}-21-balance-shipped.png`);
      await page.screenshot({ path: shipped });
      console.error(`frame stats balance-shipped: ${JSON.stringify(await measureFrame(shipped))}`);

      const applied = await page.evaluate(() => {
        const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
        const rows: any[] = [];
        const stack: any[] = [engine.root];
        while (stack.length > 0) {
          const node = stack.pop();
          if (node.light !== undefined && node.light !== null) {
            // A real 22 degree desert: the sun carries the scene, the sky fill
            // stays small, and a lamp is what is left inside a shaded tent at
            // midday rather than the strongest source in the frame.
            if (node.name === "sun-light") node.light.intensity = 2.4;
            else if (node.name === "sky-fill") node.light.intensity = 0.1;
            else node.light.intensity = 0.5;
            rows.push({ name: node.name, type: node.light.type, intensity: node.light.intensity, range: node.light.range ?? null });
          }
          for (const child of node.children ?? []) stack.push(child);
        }
        const camera = engine.root.findByName("player-camera")?.camera;
        return { lights: rows, exposure: camera?.toneMapping ?? null, gamma: camera?.gammaCorrection ?? null };
      });
      console.error(`balance sun-dominant: ${JSON.stringify(applied)}`);
      await page.waitForTimeout(1200);
      const sunDominant = resolve(REPORTS_DIR, `${prefix}-21-balance-sun-dominant.png`);
      await page.screenshot({ path: sunDominant });
      console.error(`frame stats balance-sun-dominant: ${JSON.stringify(await measureFrame(sunDominant))}`);

      // A brighter sun should deepen the shadow by the same ratio. If the shadow
      // does not grow with it, the balance is not the lever and the choice of two
      // frames would be a choice between two pictures rather than between two
      // looks. Same measurement as the guard, taken under the new balance.
      const casterOff = await page.evaluate(() => {
        const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
        const tent = engine.root.findByName("structure:tent_a");
        if (tent === null || tent === undefined) return { error: "no structure:tent_a" };
        let wasCasting = 0;
        const stack: any[] = [tent];
        while (stack.length > 0) {
          const node = stack.pop();
          const list = node.render?.meshInstances;
          if (Array.isArray(list)) {
            for (const instance of list) {
              if (instance.castShadow === true) wasCasting += 1;
              instance.castShadow = false;
            }
          }
          for (const child of node.children ?? []) stack.push(child);
        }
        return { wasCasting };
      });
      await page.waitForTimeout(1200);
      const noShadow = resolve(REPORTS_DIR, `${prefix}-21-balance-sun-dominant-nocaster.png`);
      await page.screenshot({ path: noShadow });
      const delta = await measureShadowDelta(sunDominant, noShadow);
      console.error(`balance shadow delta: ${JSON.stringify({ ...delta, wasCasting: (casterOff as { wasCasting?: number }).wasCasting ?? 0 })}`);
    }

    // A cast shadow can only remove the light the shadowed source contributed.
    // The caster's shadow moved the sand by 6 levels on a 140-level frame, about
    // four percent, so the question is not whether the shadow lands but what
    // share of this scene's light the sun actually has. Each light is switched
    // off in turn and the frame measured, which gives every source's share as a
    // number instead of an opinion.
    if (argument("probe", "off") === "lights") {
      const tentShot = VIEWPOINTS.find((viewpoint) => viewpoint.name === "21-tent-shadow");
      if (tentShot === undefined) throw new Error("no 21-tent-shadow viewpoint");
      const yaw = yawTo(tentShot.position, tentShot.lookAt);
      const pitch = tentShot.pitch ?? pitchTo(tentShot.position, tentShot.lookAt);
      await page.evaluate(
        ([x, y, z, yawDegrees, pitchDegrees]) => {
          window.__ECHO_PLAYER__!.setView([x, y, z], yawDegrees, pitchDegrees);
        },
        [tentShot.position[0], tentShot.position[1], tentShot.position[2], yaw, pitch] as const,
      );
      await page.waitForTimeout(1200);
      const names = await page.evaluate(() => {
        const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
        const found: string[] = [];
        const stack: any[] = [engine.root];
        while (stack.length > 0) {
          const node = stack.pop();
          if (node.light !== undefined && node.light !== null) found.push(node.name);
          for (const child of node.children ?? []) stack.push(child);
        }
        return found;
      });
      console.error(`lights: ${JSON.stringify(names)}`);
      const baseline = resolve(REPORTS_DIR, `${prefix}-21-lights-all.png`);
      await page.screenshot({ path: baseline });
      console.error(`frame stats lights-all: ${JSON.stringify(await measureFrame(baseline))}`);
      for (const name of names) {
        const off = await page.evaluate((lightName: string) => {
          const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
          const node = engine.root.findByName(lightName);
          if (node === null || node === undefined) return { error: `no ${lightName}` };
          node.enabled = false;
          return { off: lightName, type: node.light?.type ?? null, intensity: node.light?.intensity ?? null };
        }, name);
        console.error(`light off: ${JSON.stringify(off)}`);
        await page.waitForTimeout(1000);
        const path = resolve(REPORTS_DIR, `${prefix}-21-lights-off-${name}.png`);
        await page.screenshot({ path });
        console.error(`frame stats lights-off-${name}: ${JSON.stringify(await measureFrame(path))}`);
        await page.evaluate((lightName: string) => {
          const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
          const node = engine.root.findByName(lightName);
          if (node !== null && node !== undefined) node.enabled = true;
        }, name);
      }
    }

    // The guard that should have existed from the first frame: does a caster put
    // a shadow on the ground, yes or no?
    //
    // Every theory about the sun this afternoon was killed by a person looking at
    // a frame, and a person looking at a frame does not scale. This takes two
    // captures from one camera with one caster: with it, and with it hidden. If
    // the ground receives, hiding the caster must brighten it somewhere. If no
    // pixel moves, the renderer is not producing a cast shadow at all, whatever
    // the mean, the stdev or the dark-under-60 fraction say.
    //
    // It throws when no shadow lands, so a workflow that runs it is a check that
    // can block.
    if (argument("probe", "off") === "shadow") {
      const tentShot = VIEWPOINTS.find((viewpoint) => viewpoint.name === "21-tent-shadow");
      if (tentShot === undefined) throw new Error("no 21-tent-shadow viewpoint");
      const yaw = yawTo(tentShot.position, tentShot.lookAt);
      const pitch = tentShot.pitch ?? pitchTo(tentShot.position, tentShot.lookAt);
      await page.evaluate(
        ([x, y, z, yawDegrees, pitchDegrees]) => {
          window.__ECHO_PLAYER__!.setView([x, y, z], yawDegrees, pitchDegrees);
        },
        [tentShot.position[0], tentShot.position[1], tentShot.position[2], yaw, pitch] as const,
      );
      await page.waitForTimeout(1200);
      const withCaster = resolve(REPORTS_DIR, `${prefix}-21-shadow-with.png`);
      await page.screenshot({ path: withCaster });
      // Turning the caster's *casting* off, not hiding it. Hiding it changes the
      // frame because the object is gone, which is not a shadow: the first
      // version of this probe measured exactly that and reported 963 changed
      // pixels that were the tent's own silhouette.
      const hidden = await page.evaluate(() => {
        const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
        const tent = engine.root.findByName("structure:tent_a");
        if (tent === null || tent === undefined) return { error: "no structure:tent_a" };
        // No inner functions: the capture bundle wraps named ones in a helper
        // that does not exist in the page, which is how this probe died once.
        let instances = 0;
        let wasCasting = 0;
        const stack: any[] = [tent];
        while (stack.length > 0) {
          const node = stack.pop();
          const list = node.render?.meshInstances;
          if (Array.isArray(list)) {
            for (const instance of list) {
              if (instance.castShadow === true) wasCasting += 1;
              instance.castShadow = false;
              instances += 1;
            }
          }
          for (const child of node.children ?? []) stack.push(child);
        }
        return { castingOff: true, instances, wasCasting };
      });
      console.error(`shadow caster: ${JSON.stringify(hidden)}`);
      // A zero here makes the whole comparison vacuous: if the caster was never
      // casting, turning its casting off changes nothing and a clean zero would
      // mean "this was never a caster", not "there is no shadow". The run has to
      // say which of those it demonstrated.
      const wasCasting = Number((hidden as { wasCasting?: number }).wasCasting ?? 0);
      if (wasCasting === 0) {
        throw new Error(
          `vacuous probe: structure:tent_a has ${String((hidden as { instances?: number }).instances ?? 0)} mesh instance(s) and none of them were casting, so hiding the shadow proves nothing`,
        );
      }
      await page.waitForTimeout(1200);
      const withoutCaster = resolve(REPORTS_DIR, `${prefix}-21-shadow-without.png`);
      await page.screenshot({ path: withoutCaster });
      const diff = await measureShadowDelta(withCaster, withoutCaster);
      console.error(`shadow delta: ${JSON.stringify(diff)}`);

      // Is the band on the tent a runtime shadow at all? This was measured at
      // 16:14 and the band survived with every light's casting off, which means
      // it is baked shading or texture and the shadow pass produces nothing in
      // this scene. That result was then forgotten and "the tent samples the map
      // correctly" was built on top of it. This settles it in the same run as
      // the guard: the caster back on, casting off, compared against the frame
      // with casting on. If nothing moves, the band is not a shadow.
      const casting = await page.evaluate(() => {
        const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
        const tent = engine.root.findByName("structure:tent_a");
        if (tent !== null && tent !== undefined) {
          const stack: any[] = [tent];
          while (stack.length > 0) {
            const node = stack.pop();
            const list = node.render?.meshInstances;
            if (Array.isArray(list)) for (const instance of list) instance.castShadow = true;
            for (const child of node.children ?? []) stack.push(child);
          }
        }
        const lights: any[] = [];
        engine.root.forEach((node: any) => {
          if (node.light !== undefined && node.light !== null) lights.push(node);
        });
        for (const node of lights) node.light.castShadows = false;
        return { lights: lights.map((node) => node.name), count: lights.length };
      });
      console.error(`casting off: ${JSON.stringify(casting)}`);
      await page.waitForTimeout(1200);
      const noCasting = resolve(REPORTS_DIR, `${prefix}-21-shadow-nocast.png`);
      await page.screenshot({ path: noCasting });
      const baked = await measureShadowDelta(withCaster, noCasting);
      console.error(`shadow band delta (casting on vs off): ${JSON.stringify(baked)}`);

      // And if the pass produces nothing in the level but does in the repro, the
      // difference is the rig, not the material or the geometry. The level runs
      // five lights; the repro runs one. This keeps the sun exactly as shipped,
      // turns its casting back on, and removes every other light from the scene.
      const rig = await page.evaluate(() => {
        const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
        const lights: any[] = [];
        engine.root.forEach((node: any) => {
          if (node.light !== undefined && node.light !== null) lights.push(node);
        });
        const sun = engine.root.findByName("sun-light");
        for (const node of lights) {
          if (node !== sun) node.enabled = false;
        }
        if (sun !== null && sun !== undefined) sun.light.castShadows = true;
        return { kept: sun?.name ?? null, removed: lights.filter((node) => node !== sun).map((node) => node.name) };
      });
      console.error(`rig: ${JSON.stringify(rig)}`);
      await page.waitForTimeout(1200);
      const sunOnly = resolve(REPORTS_DIR, `${prefix}-21-shadow-sunonly.png`);
      await page.screenshot({ path: sunOnly });
      // The rig comparison has to hide the caster again, or it measures the
      // omni lamps going out rather than a shadow arriving.
      await page.evaluate(() => {
        const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
        const tent = engine.root.findByName("structure:tent_a");
        if (tent === null || tent === undefined) return;
        const stack: any[] = [tent];
        while (stack.length > 0) {
          const node = stack.pop();
          const list = node.render?.meshInstances;
          if (Array.isArray(list)) for (const instance of list) instance.castShadow = false;
          for (const child of node.children ?? []) stack.push(child);
        }
      });
      await page.waitForTimeout(1200);
      const sunOnlyNoCaster = resolve(REPORTS_DIR, `${prefix}-21-shadow-sunonly-nocaster.png`);
      await page.screenshot({ path: sunOnlyNoCaster });
      const rigged = await measureShadowDelta(sunOnly, sunOnlyNoCaster);
      console.error(`shadow delta with the sun alone: ${JSON.stringify(rigged)}`);

      // A shadow is a coherent patch, not a share of the frame. The first
      // threshold here was 0.5% of pixels, which was a guess: a real shadow from
      // one tent on one wall is a tenth of that.
      if (diff.fractionDarker < 0.0005 || diff.meanDrop < 3) {
        throw new Error(
          `no cast shadow on the ground: hiding the caster changed ${(diff.fractionDarker * 100).toFixed(2)}% of pixels by a mean of ${diff.meanDrop.toFixed(2)} levels`,
        );
      }
    }

    // The ground is a StandardMaterial with lighting on, no chunk overrides and
    // receiveShadow true, so the material was never the fault and neither was a
    // custom shader. What is left on the receiving side is the bias pair: a 0.2
    // depth bias and a 0.05 normal offset against a 32 m shadow distance on a
    // 2048 map, where one texel is about 1.5 cm. A bias that large on a large
    // flat surface can push the comparison past the depth it is testing while a
    // steep self-shadow on the tent survives it.
    //
    // The shipped values are restored at the end of every case, and nothing here
    // is a fix: it is a measurement of one variable with the sun exactly as it
    // ships.
    if (argument("probe", "off") === "bias") {
      const tentShot = VIEWPOINTS.find((viewpoint) => viewpoint.name === "21-tent-shadow");
      if (tentShot === undefined) throw new Error("no 21-tent-shadow viewpoint");
      const yaw = yawTo(tentShot.position, tentShot.lookAt);
      const pitch = tentShot.pitch ?? pitchTo(tentShot.position, tentShot.lookAt);
      await page.evaluate(
        ([x, y, z, yawDegrees, pitchDegrees]) => {
          window.__ECHO_PLAYER__!.setView([x, y, z], yawDegrees, pitchDegrees);
        },
        [tentShot.position[0], tentShot.position[1], tentShot.position[2], yaw, pitch] as const,
      );
      await page.waitForTimeout(800);
      const cases: ReadonlyArray<readonly [string, number, number]> = [
        ["shipped", 0.05, 0.2],
        ["both-zero", 0, 0],
        ["normal-zero", 0, 0.2],
        ["shadow-zero", 0.05, 0],
      ];
      for (const [label, normalOffset, bias] of cases) {
        const applied = await page.evaluate(([normal, depth]: readonly [number, number]) => {
          const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
          const sun = engine.root.findByName("sun-light");
          if (sun === null || sun === undefined) return { error: "no sun" };
          sun.light.normalOffsetBias = normal;
          sun.light.shadowBias = depth;
          return { normalOffsetBias: sun.light.normalOffsetBias, shadowBias: sun.light.shadowBias, shadowDistance: sun.light.shadowDistance, shadowResolution: sun.light.shadowResolution };
        }, [normalOffset, bias] as const);
        console.error(`bias ${label}: ${JSON.stringify(applied)}`);
        await page.waitForTimeout(1200);
        const path = resolve(REPORTS_DIR, `${prefix}-21-bias-${label}.png`);
        await page.screenshot({ path });
        console.error(`frame stats bias-${label}: ${JSON.stringify(await measureFrame(path))}`);
      }
      // Restore the shipped pair so the rest of the capture is not measured
      // through a probe's settings.
      await page.evaluate(() => {
        const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
        const sun = engine.root.findByName("sun-light");
        if (sun !== null && sun !== undefined) {
          sun.light.normalOffsetBias = 0.05;
          sun.light.shadowBias = 0.2;
        }
      });
    }

    // The shadow is produced and the tent samples it on its own canvas; the sand
    // under it is untouched at both sun angles and both heights. So the fault is
    // on the receiving side. This probe asks the only question that separates the
    // two candidates: is the ground material incapable of receiving, or is the
    // ground mesh not being drawn into the receiving pass? It prints what the
    // ground and the tent actually are, then puts a slab of ground geometry under
    // the tent wearing the tent's own material, which is known to receive.
    if (argument("probe", "off") === "material") {
      const tentShot = VIEWPOINTS.find((viewpoint) => viewpoint.name === "21-tent-shadow");
      if (tentShot === undefined) throw new Error("no 21-tent-shadow viewpoint");
      const yaw = yawTo(tentShot.position, tentShot.lookAt);
      const pitch = tentShot.pitch ?? pitchTo(tentShot.position, tentShot.lookAt);
      await page.evaluate(
        ([x, y, z, yawDegrees, pitchDegrees]) => {
          window.__ECHO_PLAYER__!.setView([x, y, z], yawDegrees, pitchDegrees);
        },
        [tentShot.position[0], tentShot.position[1], tentShot.position[2], yaw, pitch] as const,
      );
      await page.waitForTimeout(800);
      // No named inner functions here: the capture runs the bundle through a
      // transform that wraps them in `__name`, which does not exist in the page.
      const report = await page.evaluate(() => {
        const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
        const ground = engine.root.findByName("ground");
        const slab = ground?.children?.[0];
        const tent = engine.root.findByTag?.("tent")?.[0] ?? engine.root.findByName("tent_a");
        const sun = engine.root.findByName("sun-light");
        const light = sun?.light?.light;
        const data = light?.getRenderData?.(engine.root.findByName("player-camera")?.camera?.camera, 0);
        const groundInstance = ground?.render?.meshInstances?.[0];
        const groundMaterial = groundInstance?.material;
        const slabInstance = slab?.render?.meshInstances?.[0];
        const slabMaterial = slabInstance?.material;
        const tentInstance = tent?.render?.meshInstances?.[0];
        const tentMaterial = tentInstance?.material;
        return {
          ground: {
            hasRender: Boolean(ground?.render),
            instances: ground?.render?.meshInstances?.length ?? 0,
            material: groundMaterial?.constructor?.name ?? null,
            useLighting: groundMaterial?.useLighting ?? null,
            chunkOverrides: groundMaterial?.chunks === undefined ? 0 : Object.keys(groundMaterial.chunks).length,
            castShadow: groundInstance?.castShadow ?? null,
            receiveShadow: groundInstance?.receiveShadow ?? null,
          },
          slab: {
            hasRender: Boolean(slab?.render),
            instances: slab?.render?.meshInstances?.length ?? 0,
            material: slabMaterial?.constructor?.name ?? null,
            useLighting: slabMaterial?.useLighting ?? null,
            chunkOverrides: slabMaterial?.chunks === undefined ? 0 : Object.keys(slabMaterial.chunks).length,
            castShadow: slabInstance?.castShadow ?? null,
            receiveShadow: slabInstance?.receiveShadow ?? null,
          },
          tent: {
            hasRender: Boolean(tent?.render),
            instances: tent?.render?.meshInstances?.length ?? 0,
            material: tentMaterial?.constructor?.name ?? null,
            useLighting: tentMaterial?.useLighting ?? null,
            chunkOverrides: tentMaterial?.chunks === undefined ? 0 : Object.keys(tentMaterial.chunks).length,
            castShadow: tentInstance?.castShadow ?? null,
            receiveShadow: tentInstance?.receiveShadow ?? null,
          },
          sun: {
            castShadows: sun?.light?.castShadows ?? null,
            shadowDistance: sun?.light?.shadowDistance ?? null,
            shadowResolution: sun?.light?.shadowResolution ?? null,
            normalOffsetBias: sun?.light?.normalOffsetBias ?? null,
            shadowBias: sun?.light?.shadowBias ?? null,
            casters: Array.isArray(data?.visibleCasters) ? data.visibleCasters.length : null,
          },
        };
      });
      console.error(`material report: ${JSON.stringify(report)}`);

      // The discriminating frame: the ground's own geometry, under the tent,
      // wearing the material the tent uses to receive its self-shadow.
      const swapped = await page.evaluate(() => {
        const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
        const ground = engine.root.findByName("ground");
        const slab = ground?.children?.[0];
        const tent = engine.root.findByTag?.("tent")?.[0] ?? engine.root.findByName("tent_a");
        const tentMaterial = tent?.render?.meshInstances?.[0]?.material;
        if (slab === undefined || slab === null || tentMaterial === undefined) return { error: "no slab or tent material" };
        const probe = slab.clone();
        probe.name = "shadow-probe-slab";
        engine.root.addChild(probe);
        probe.setPosition(12, 0.05, 7);
        probe.setLocalScale(6, 1, 6);
        const instance = probe.render?.meshInstances?.[0];
        if (instance !== undefined) {
          instance.material = tentMaterial;
          instance.castShadow = false;
          instance.receiveShadow = true;
        }
        return { placed: true, material: tentMaterial?.constructor?.name ?? null };
      });
      console.error(`probe slab: ${JSON.stringify(swapped)}`);
      await page.waitForTimeout(1200);
      const probePath = resolve(REPORTS_DIR, `${prefix}-21-material-probe.png`);
      await page.screenshot({ path: probePath });
      console.error(`frame stats material-probe: ${JSON.stringify(await measureFrame(probePath))}`);
    }

    // Found it: with the sun at the repro's 45 degrees the level's own tent
    // casts a shadow on the ground; at the level's 22 degrees it casts nothing.
    // A shallow sun needs a much longer shadow camera, and PlayCanvas derives
    // that range from shadowDistance. This holds the art direction fixed and
    // varies only shadowDistance, so the frame says whether the range is the
    // cause and what value buys the shadow back.
    if (argument("probe", "off") === "dist") {
      const tentShot = VIEWPOINTS.find((viewpoint) => viewpoint.name === "21-tent-shadow");
      if (tentShot === undefined) throw new Error("no 21-tent-shadow viewpoint");
      const yaw = yawTo(tentShot.position, tentShot.lookAt);
      const pitch = tentShot.pitch ?? pitchTo(tentShot.position, tentShot.lookAt);
      await page.evaluate(
        ([x, y, z, yawDegrees, pitchDegrees]) => {
          window.__ECHO_PLAYER__!.setView([x, y, z], yawDegrees, pitchDegrees);
        },
        [tentShot.position[0], tentShot.position[1], tentShot.position[2], yaw, pitch] as const,
      );
      await page.waitForTimeout(800);
      for (const distance of [32, 64, 120, 240]) {
        const applied = await page.evaluate((value: number) => {
          const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
          const sun = engine?.root.findByName("sun-light");
          if (sun === undefined || sun === null) return { error: "no sun" };
          sun.light.shadowDistance = value;
          const light = sun.light.light;
          return {
            shadowDistance: sun.light.shadowDistance,
            orthoHeight: light?.shadowCamera?.orthoHeight ?? null,
            farClip: light?.shadowCamera?.farClip ?? null,
          };
        }, distance);
        console.error(`shadowDistance ${distance}: ${JSON.stringify(applied)}`);
        await page.waitForTimeout(1200);
        const path = resolve(REPORTS_DIR, `${prefix}-21-dist-${distance}.png`);
        await page.screenshot({ path });
        console.error(`frame stats dist-${distance}: ${JSON.stringify(await measureFrame(path))}`);
      }
    }

    // The repro casts, the level does not, and the environment atlas was not it.
    // This walks the level's own scene through the remaining differences, one
    // at a time, capturing after each: the three omni lamps off, the sun moved to
    // the repro's angle and height, and the slab's own material swapped for a
    // plain StandardMaterial with no maps.
    if (argument("probe", "off") === "level") {
      const tentShot = VIEWPOINTS.find((viewpoint) => viewpoint.name === "21-tent-shadow");
      if (tentShot === undefined) throw new Error("no 21-tent-shadow viewpoint");
      const yaw = yawTo(tentShot.position, tentShot.lookAt);
      const pitch = tentShot.pitch ?? pitchTo(tentShot.position, tentShot.lookAt);
      await page.evaluate(
        ([x, y, z, yawDegrees, pitchDegrees]) => {
          window.__ECHO_PLAYER__!.setView([x, y, z], yawDegrees, pitchDegrees);
        },
        [tentShot.position[0], tentShot.position[1], tentShot.position[2], yaw, pitch] as const,
      );
      await page.waitForTimeout(800);
      const shoot = async (label: string): Promise<void> => {
        const path = resolve(REPORTS_DIR, `${prefix}-21-level-${label}.png`);
        await page.screenshot({ path });
        console.error(`frame stats level-${label}: ${JSON.stringify(await measureFrame(path))}`);
      };
      await shoot("baseline");
      const omni = await page.evaluate(() => {
        const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
        if (engine === undefined) return { error: "no engine" };
        let off = 0;
        engine.root.forEach((node: any) => {
          if (node.light?.type === "omni") { node.light.enabled = false; off += 1; }
        });
        return { omnisDisabled: off };
      });
      console.error(`omni lamps off: ${JSON.stringify(omni)}`);
      await page.waitForTimeout(900);
      await shoot("no-omni");
      const sunMoved = await page.evaluate(() => {
        const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
        const sun = engine?.root.findByName("sun-light");
        if (sun === undefined || sun === null) return { error: "no sun" };
        sun.setEulerAngles(-45, 35, 0);
        sun.setLocalPosition(0, 10, 0);
        return { moved: true, position: sun.getPosition().toString?.() ?? null };
      });
      console.error(`sun moved to the repro's angle: ${JSON.stringify(sunMoved)}`);
      await page.waitForTimeout(900);
      await shoot("repro-sun");
      const plain = await page.evaluate(() => {
        const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
        if (engine === undefined) return { error: "no engine" };
        let slab: any = null;
        engine.root.forEach((node: any) => {
          if (slab === null && String(node.name ?? "").startsWith("ground-slab-")) slab = node;
        });
        const instance = slab?.render?.meshInstances?.[0];
        if (instance === undefined) return { error: "no slab instance" };
        const Ctor = instance.material.constructor;
        const material = new Ctor();
        material.diffuse = new (instance.material.diffuse?.constructor ?? Object)(0.75, 0.72, 0.68);
        material.useMetalness = false;
        material.update();
        const swapped: any[] = [];
        engine.root.forEach((node: any) => {
          if (!String(node.name ?? "").startsWith("ground-slab-")) return;
          for (const item of node.render?.meshInstances ?? []) {
            swapped.push(item);
            item.material = material;
          }
        });
        return { slabs: swapped.length };
      });
      console.error(`plain material on the slabs: ${JSON.stringify(plain)}`);
      await page.waitForTimeout(900);
      await shoot("plain-slab");
    }

    // The plain repro in the same CI proves the engine can cast a shadow, so the
    // bisect runs from the level side now: take one feature away at a time until
    // the shadow appears. Image-based lighting first, because the level is lit by
    // an environment atlas and the repro is not, and that is the largest lighting
    // difference between the two scenes.
    if (argument("probe", "off") === "env") {
      const tentShot = VIEWPOINTS.find((viewpoint) => viewpoint.name === "21-tent-shadow");
      if (tentShot === undefined) throw new Error("no 21-tent-shadow viewpoint");
      const yaw = yawTo(tentShot.position, tentShot.lookAt);
      const pitch = tentShot.pitch ?? pitchTo(tentShot.position, tentShot.lookAt);
      await page.evaluate(
        ([x, y, z, yawDegrees, pitchDegrees]) => {
          window.__ECHO_PLAYER__!.setView([x, y, z], yawDegrees, pitchDegrees);
        },
        [tentShot.position[0], tentShot.position[1], tentShot.position[2], yaw, pitch] as const,
      );
      await page.waitForTimeout(800);
      const shoot = async (label: string): Promise<void> => {
        const path = resolve(REPORTS_DIR, `${prefix}-21-tent-shadow-${label}.png`);
        await page.screenshot({ path });
        console.error(`frame stats ${label}: ${JSON.stringify(await measureFrame(path))}`);
      };
      const before = await page.evaluate(() => {
        const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
        const scene = engine?.scene;
        if (scene === undefined) return { error: "no scene" };
        return {
          envAtlas: scene.envAtlas?.name ?? null,
          ambient: scene.ambientLight === null ? null : [scene.ambientLight.r, scene.ambientLight.g, scene.ambientLight.b],
          fog: scene.fog?.type ?? null,
        };
      });
      console.error(`level lighting before: ${JSON.stringify(before)}`);
      await shoot("env-on");
      const off = await page.evaluate(() => {
        const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
        const scene = engine?.scene;
        if (scene === undefined) return { error: "no scene" };
        (window as unknown as Record<string, any>)["__ENV_SAVED__"] = scene.envAtlas;
        scene.envAtlas = null;
        return { envAtlasNow: scene.envAtlas?.name ?? null };
      });
      console.error(`env atlas removed: ${JSON.stringify(off)}`);
      await page.waitForTimeout(900);
      await shoot("no-env");
      const fogOff = await page.evaluate(() => {
        const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
        const scene = engine?.scene;
        if (scene === undefined) return { error: "no scene" };
        const saved = { type: scene.fog?.type };
        if (scene.fog !== undefined && scene.fog !== null) scene.fog.type = "none";
        (window as unknown as Record<string, any>)["__FOG_SAVED__"] = saved;
        return saved;
      });
      console.error(`fog off: ${JSON.stringify(fogOff)}`);
      await page.waitForTimeout(900);
      await shoot("no-env-no-fog");
    }

    // Which graphics device are we actually on, and does it have a depth-texture
    // path at all? A WebGL1 context without WEBGL_depth_texture and a WebGL2
    // context look identical from the receiver's side, and only one of them can
    // be blamed on the renderer.
    const mapProbe = await page.evaluate(() => {
      const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
      if (engine === undefined) return { error: "engine not exposed" };
      const device = engine.graphicsDevice;
      const gl = device.gl;
      const probeCanvas = document.createElement("canvas");
      const webgl2Available = probeCanvas.getContext("webgl2") !== null;
      const light = engine.root.findByName("sun-light")?.light?.light;
      const rt = light?.shadowMap;
      const out: Record<string, unknown> = {
        isWebGL2: device.isWebGL2 ?? device.webgl2 ?? null,
        versionString: device.versionString ?? null,
        glVersion: gl?.getParameter(gl.VERSION) ?? null,
        glslVersion: gl?.getParameter(gl.SHADING_LANGUAGE_VERSION) ?? null,
        renderer: (() => {
          try {
            const ext = gl?.getExtension("WEBGL_debug_renderer_info");
            return ext === null || ext === undefined ? null : gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
          } catch { return null; }
        })(),
        webgl2ContextAvailableInPage: webgl2Available,
        extDepthTexture: device.extDepthTexture === undefined ? "undefined" : device.extDepthTexture !== null,
        hasShadowMap: rt !== undefined && rt !== null,
      };
      if (rt !== undefined && rt !== null) {
        out.width = rt.width;
        out.height = rt.height;
        out.samples = rt.samples;
        out.hasDepthBuffer = (rt.depthBuffer ?? rt._depthBuffer) !== undefined && (rt.depthBuffer ?? rt._depthBuffer) !== null;
        out.colorFormat = rt.colorBuffer?.format ?? null;
        out.depthFormat = (rt.depthBuffer ?? rt._depthBuffer)?.format ?? null;
      }
      return out;
    });
    console.error(`shadow map probe: ${JSON.stringify(mapProbe)}`);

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
        // The box the shadow camera was fitted to, which is the number that
        // decides whether an 800 m plateau can show a 6.5 m shadow at all.
        shadowCasterAabb: data?.shadowCasterAabb === undefined || data?.shadowCasterAabb === null
          ? null
          : { min: data.shadowCasterAabb.getMin(), max: data.shadowCasterAabb.getMax() },
        shadowCasterAabbValid: data?.shadowCasterAabbValid ?? null,
        shadowOrthoHeight: data?.shadowCamera?.orthoHeight ?? null,
        shadowCameraNear: data?.shadowCamera?.nearClip ?? null,
        // Where known ground points land in the shadow map. A point outside
        // [0,1] in x/y is outside the map, whatever the settings say; a point
        // inside it but with depth past the far clip is outside in z. This is
        // the difference between "the map does not cover the camp" and "the map
        // covers it and the lookup is being thrown away".
        shadowProbe: (() => {
          const m = data?.shadowMatrix;
          if (m === undefined || m === null) return null;
          const at = [m.data[0], m.data[1], m.data[2], m.data[3], m.data[4], m.data[5], m.data[6], m.data[7],
                      m.data[8], m.data[9], m.data[10], m.data[11], m.data[12], m.data[13], m.data[14], m.data[15]];
          const points: [number, number, number, string][] = [
            [-10.2, 0.05, 14.6, "tent A base"],
            [-11.7, 0.05, 8.4, "tent A shadow guess -z"],
            [-8.7, 0.05, 20.8, "tent A shadow guess +z"],
            [-14.0, 0.05, 6.2, "tent B base"],
            [12.0, -2.8, 7.0, "pit floor centre"],
            [-2.5, 0.05, -7.0, "under the camera"],
          ];
          return points.map(([x, y, z, label]) => {
            const cx = at[0] * x + at[4] * y + at[8] * z + at[12];
            const cy = at[1] * x + at[5] * y + at[9] * z + at[13];
            const cz = at[2] * x + at[6] * y + at[10] * z + at[14];
            const cw = at[3] * x + at[7] * y + at[11] * z + at[15];
            const u = (cx / cw) * 0.5 + 0.5;
            const v = (cy / cw) * 0.5 + 0.5;
            const d = cz / cw;
            return {
              label,
              u: Math.round(u * 1000) / 1000,
              v: Math.round(v * 1000) / 1000,
              depth: Math.round(d * 1000) / 1000,
              inside: u >= 0 && u <= 1 && v >= 0 && v <= 1 && d >= -1 && d <= 1,
            };
          });
        })(),
        shadowCameraFar: data?.shadowCamera?.farClip ?? null,
        // Which objects are in the map, by name. A count says shadows exist
        // somewhere; the names say whether the tent is one of them.
        // Where the shadow camera actually sits, next to where the render
        // camera sits. If they are metres apart the map covers somewhere else,
        // and no amount of caster bookkeeping will put a shadow under the tent.
        renderCameraPosition: cameraComponent?.camera?.node?.getPosition?.() ?? null,
        shadowCameraPosition: data?.shadowCamera?.node?.getPosition?.() ?? null,
        shadowCameraProjection: data?.shadowCamera?.projection ?? null,
        shadowCameraOrthoHeight: data?.shadowCamera?.orthoHeight ?? null,
        shadowCameraFarClip: data?.shadowCamera?.farClip ?? null,
        casterNames: Array.isArray(data?.visibleCasters)
          ? data.visibleCasters
              .map((instance: { node?: { name?: string } }) => instance?.node?.name ?? "?")
              .slice(0, 200)
          : null,
      };
    });

    // The four reads that decide whether a surface can receive a shadow at all.
    // The plateau is the only surface in the scene whose mesh instance is built
    // without a node, so the same four reads are taken on it and on a surface
    // that demonstrably receives (the tent, and the merged pit floor).
    const receivers = await page.evaluate(() => {
      const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
      if (engine === undefined) return { error: "engine not exposed" };
      const wanted: Record<string, any> = {};
      engine.root.forEach((node: any) => {
        const name = String(node.name ?? "");
        let label: string | null = null;
        if (name.startsWith("ground-slab-")) label = "ground-slab";
        else if (name.startsWith("far-ground-")) label = "far-ground";
        else if (name === "tent_bell") label = "tent";
        else if (name.indexOf("pit_main") >= 0) label = "pit-floor-or-wall";
        if (label === null || wanted[label] !== undefined) return;
        const render = node.render;
        const instance = render?.meshInstances?.[0];
        if (instance === undefined) return;
        const material = instance.material;
        wanted[label] = {
          entity: node.name,
          instanceNode: instance.node?.name ?? null,
          hasNode: instance.node !== undefined && instance.node !== null,
          receiveShadows: instance.receiveShadows ?? null,
          componentReceiveShadows: render.receiveShadows ?? null,
          useLighting: material?.useLighting ?? null,
          noShadowBit: ((instance.shaderDefs ?? 0) & 1) !== 0,
          castShadows: instance.castShadows ?? null,
          // The fields that could differ between a slab that receives and one
          // that does not. The material is ruled out; these are what is left.
          primitive: instance.mesh?.primitive?.map((p: number) => p) ?? null,
          meshAabb: instance.mesh?.aabb === null || instance.mesh?.aabb === undefined
            ? null
            : { min: instance.mesh.aabb.getMin(), max: instance.mesh.aabb.getMax() },
          count: instance.count ?? null,
          visible: instance.visible ?? null,
          layer: instance.layer ?? null,
          mask: instance.mask ?? null,
          shaderDefs: instance.shaderDefs ?? null,
          materialBlend: material?.blendType ?? null,
          materialDepthTest: material?.depthTest ?? null,
          materialDepthWrite: material?.depthWrite ?? null,
          materialUseMetalness: material?.useMetalness ?? null,
          materialCull: material?.cull ?? null,
          shaderVariant: material?.shader?.variantKey ?? material?.shader?.name ?? null,
        };
      });
      return wanted;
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
    console.error(`shadow receivers: ${JSON.stringify(receivers)}`);
    const skyState = await page.evaluate(() => ({ resolve: (window as unknown as Record<string, any>)["__ECHO_SKY_RESOLVE__"], asset: (window as unknown as Record<string, any>)["__ECHO_SKY_ASSET__"], state: (window as unknown as Record<string, any>)["__ECHO_SKY__"] }));
    const skyApplied = await page.evaluate(() => {
      const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
      return { skybox: engine?.scene?.skybox?.name ?? null, envAtlas: engine?.scene?.envAtlas?.name ?? null };
    });
    console.error(`sky state: ${JSON.stringify({ skyState, skyApplied })}`);

    if (consoleErrors.length > 0) console.error(`console errors before capture: ${JSON.stringify(consoleErrors.slice(0, 8))}`);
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
      const path = resolve(REPORTS_DIR, `${prefix}-${viewpoint.name}${frameSuffix}.png`);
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
  } finally {
    await browser.close();
    server.stop();
  }
};

await main();
