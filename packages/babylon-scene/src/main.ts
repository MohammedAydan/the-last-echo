/**
 * The Babylon comparison scene: the same level, the same camera, the same
 * lights, rendered by a second engine.
 *
 * This exists so the engine gate in the plan (section 2.6) can be answered
 * with two reports instead of an argument. It is not the game: it draws the
 * level's footprint with primitives of the right size and count, because what
 * is being compared is the cost of the frame, not the fidelity of the assets.
 * A number from here is a number from here — it is never a claim about the
 * runtime's frame rate on the target machine.
 */
import {
  ArcRotateCamera,
  Color3,
  Color4,
  DirectionalLight,
  Engine,
  HemisphericLight,
  MeshBuilder,
  Scene,
  ShadowGenerator,
  StandardMaterial,
  Vector3,
  type Mesh,
} from "@babylonjs/core";
import type { BenchmarkReport, FrameStats, MemoryStats, RenderEnvironment } from "@echo/shared-contracts";
import { BENCHMARK_SCHEMA_VERSION } from "@echo/shared-contracts";

const DATA_BASE = "./data";
const LEVEL_FILE = "giza/GIZA_FIELD_BASE.level.json";

interface LevelEntity {
  readonly id: string;
  readonly asset: string;
  readonly position: readonly [number, number, number];
  readonly yaw?: number;
  readonly scale?: number;
}

interface LevelStructure {
  readonly id: string;
  readonly kind: string;
  readonly position: readonly [number, number, number];
  readonly size: readonly [number, number, number];
  readonly yaw?: number;
}

interface Level {
  readonly levelId: string;
  readonly worldBounds: { readonly x: number; readonly y: number; readonly z: number };
  readonly spawn: { readonly position: readonly [number, number, number]; readonly rotationY: number };
  readonly entities: readonly LevelEntity[];
  readonly structures: readonly LevelStructure[];
}

/**
 * Footprint in metres for the assets the level places. Anything unlisted gets
 * half a metre, which is the sandbag scale and keeps the triangle count honest
 * for the dressing that dominates the count.
 */
const FOOTPRINT: Readonly<Record<string, readonly [number, number, number]>> = {
  "prop.sandbag.scan_01": [0.62, 0.22, 0.4],
  "prop.sandbag.scan_02": [0.6, 0.2, 0.38],
  "prop.sandbag.scan_03": [0.64, 0.24, 0.42],
  "prop.sandbag.scan_04": [0.58, 0.21, 0.4],
  "prop.crate.wooden_01": [0.83, 0.35, 0.41],
  "prop.crate.wooden_02": [0.53, 0.46, 1.17],
  "prop.crate.military_01": [1.24, 0.46, 0.52],
  "prop.chest.wooden_01": [0.95, 0.62, 0.52],
  "prop.ladder.wooden_01": [0.5, 2.4, 0.12],
  "prop.ladder.leaning_01": [0.5, 2.4, 0.12],
  "env.rock.namaqualand_boulder_02": [1.6, 1.2, 1.4],
  "env.rock.namaqualand_boulder_04": [1.8, 1.3, 1.5],
  "env.boulder.desert": [2.4, 1.7, 2.0],
  "env.wood.dead_trunk": [3.2, 0.5, 0.4],
};

const footprint = (asset: string): readonly [number, number, number] => FOOTPRINT[asset] ?? [0.5, 0.4, 0.5];

const fetchJson = async <T,>(url: string): Promise<T> => {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return (await response.json()) as T;
};

const canvas = document.getElementById("babylon-canvas") as HTMLCanvasElement;
const engine = new Engine(canvas, true, { preserveDrawingBuffer: true, stencil: true }, true);
const scene = new Scene(engine);
scene.clearColor = new Color4(0.72, 0.74, 0.76, 1);

const build = (level: Level): { entityCount: number } => {
  const sand = new StandardMaterial("sand", scene);
  sand.diffuseColor = new Color3(0.72, 0.6, 0.44);
  sand.specularColor = new Color3(0.04, 0.04, 0.04);

  const stone = new StandardMaterial("stone", scene);
  stone.diffuseColor = new Color3(0.78, 0.7, 0.55);
  stone.specularColor = new Color3(0.05, 0.05, 0.05);

  // The plateau: the same 800 by 120 metres, subdivided at two metres so the
  // vertex count is the one the runtime's ground mesh carries.
  const ground = MeshBuilder.CreateGround(
    "ground",
    { width: level.worldBounds.x, height: level.worldBounds.z, subdivisions: 200, updatable: false },
    scene,
  );
  ground.material = sand;
  ground.receiveShadows = true;

  // The cuts: a floor and four inward faces per excavation, so the pit is a
  // hole in the ground and not a box lying on it.
  for (const structure of level.structures) {
    if (structure.kind !== "excavation" && structure.kind !== "trench") continue;
    const [w, depth, d] = structure.size;
    const [x, y, z] = structure.position;
    const floor = MeshBuilder.CreateGround("cut-floor", { width: w, height: d, subdivisions: 8 }, scene);
    floor.position = new Vector3(x, y - depth + 0.3, z);
    floor.material = sand;
    const walls = [
      { size: [w, depth, 0.2], at: [x, y - depth / 2, z - d / 2] },
      { size: [w, depth, 0.2], at: [x, y - depth / 2, z + d / 2] },
      { size: [0.2, depth, d], at: [x - w / 2, y - depth / 2, z] },
      { size: [0.2, depth, d], at: [x + w / 2, y - depth / 2, z] },
    ] as const;
    for (const wall of walls) {
      const box = MeshBuilder.CreateBox("cut-wall", { width: wall.size[0], height: wall.size[1], depth: wall.size[2] }, scene);
      box.position = new Vector3(wall.at[0], wall.at[1], wall.at[2]);
      box.material = stone;
      box.receiveShadows = true;
    }
  }

  // Structures: one box each, at the manifest's own size.
  for (const structure of level.structures) {
    if (structure.kind === "excavation" || structure.kind === "trench") continue;
    const [w, h, d] = structure.size;
    const box = MeshBuilder.CreateBox(structure.id, { width: w, height: h, depth: d }, scene);
    box.position = new Vector3(structure.position[0], structure.position[1] + h / 2, structure.position[2]);
    box.rotation.y = ((structure.yaw ?? 0) * Math.PI) / 180;
    box.material = structure.kind === "tent" || structure.kind === "canopy" ? sand : stone;
    box.receiveShadows = true;
    box.isPickable = false;
  }

  // Props: one prototype per asset, instanced for every placement. This is the
  // comparison that matters for the dressing: 120 placements, a handful of
  // draws, on both engines.
  const prototypes = new Map<string, Mesh>();
  for (const entity of level.entities) {
    let prototype = prototypes.get(entity.asset);
    if (prototype === undefined) {
      const [w, h, d] = footprint(entity.asset);
      prototype = MeshBuilder.CreateBox(`proto:${entity.asset}`, { width: w, height: h, depth: d }, scene);
      prototype.material = stone;
      prototype.receiveShadows = true;
      prototype.setEnabled(false);
      prototypes.set(entity.asset, prototype);
    }
    const instance = prototype.createInstance(entity.id);
    const scale = entity.scale ?? 1;
    instance.position = new Vector3(entity.position[0], entity.position[1] + (footprint(entity.asset)[1] * scale) / 2, entity.position[2]);
    instance.rotation.y = ((entity.yaw ?? 0) * Math.PI) / 180;
    instance.scaling = new Vector3(scale, scale, scale);
    instance.receiveShadows = true;
  }

  // The same light rig the runtime builds: one sun, one sky fill, a 2048 map
  // over 32 metres.
  const sun = new DirectionalLight("sun-light", new Vector3(-0.42, -0.62, -0.66), scene);
  sun.intensity = 1.05;
  sun.position = new Vector3(0, 40, 0);
  const fill = new HemisphericLight("sky-fill", new Vector3(0, 1, 0), scene);
  fill.intensity = 0.12;
  fill.diffuse = new Color3(0.76, 0.82, 0.9);
  fill.groundColor = new Color3(0.35, 0.28, 0.2);

  const shadows = new ShadowGenerator(2048, sun);
  shadows.useBlurExponentialShadowMap = false;
  shadows.useExponentialShadowMap = false;
  shadows.bias = -0.002;
  shadows.getShadowMap()?.renderList?.push(...scene.meshes);

  const [sx, sy, sz] = level.spawn.position;
  const camera = new ArcRotateCamera(
    "player-camera",
    ((level.spawn.rotationY + 180) * Math.PI) / 180,
    Math.PI / 2,
    12,
    new Vector3(sx, sy, sz),
    scene,
  );
  camera.minZ = 0.05;
  camera.maxZ = 4200;
  camera.fov = (68 * Math.PI) / 180;
  camera.attachControl(canvas, false);
  scene.activeCamera = camera;

  return { entityCount: level.entities.length };
};

const SOFTWARE = [/swiftshader/i, /llvmpipe/i, /softpipe/i, /software/i, /basic render/i];

const environment = (): RenderEnvironment => {
  const info = engine.getGlInfo();
  const vendor = String(info.vendor ?? "unavailable");
  const renderer = String(info.renderer ?? "unavailable");
  const software = SOFTWARE.find((pattern) => pattern.test(renderer) || pattern.test(vendor));
  return {
    userAgent: navigator.userAgent,
    hardwareConcurrency: navigator.hardwareConcurrency,
    devicePixelRatio: window.devicePixelRatio,
    canvasWidth: canvas.width,
    canvasHeight: canvas.height,
    webglVersion: engine.webGLVersion === 2 ? "webgl2" : "webgl1",
    glVendor: vendor,
    glRenderer: renderer,
    hardwareGpu: software === undefined,
    softwareRenderer: software === undefined ? null : software.source,
  };
};

const readHeap = (): number | null => {
  const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
  return typeof memory?.usedJSHeapSize === "number" ? memory.usedJSHeapSize : null;
};

const stats = (deltas: Float64Array, count: number): FrameStats => {
  if (count === 0) {
    return { sampleCount: 0, avgFps: 0, low1PercentFps: 0, p50FrameMs: 0, p95FrameMs: 0, p99FrameMs: 0, maxFrameMs: 0, minFrameMs: 0 };
  }
  const view = deltas.subarray(0, count);
  let sum = 0;
  for (let index = 0; index < view.length; index += 1) sum += view[index] as number;
  const mean = sum / view.length;
  const sorted = Float64Array.from(view).sort();
  const percentile = (quantile: number): number => {
    const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil(quantile * sorted.length) - 1));
    return sorted[rank] as number;
  };
  const slowest = Math.max(1, Math.ceil(sorted.length * 0.01));
  let slowSum = 0;
  for (let index = sorted.length - slowest; index < sorted.length; index += 1) slowSum += sorted[index] as number;
  return {
    sampleCount: view.length,
    avgFps: mean > 0 ? 1000 / mean : 0,
    low1PercentFps: slowSum > 0 ? 1000 / (slowSum / slowest) : 0,
    p50FrameMs: percentile(0.5),
    p95FrameMs: percentile(0.95),
    p99FrameMs: percentile(0.99),
    maxFrameMs: sorted[sorted.length - 1] as number,
    minFrameMs: sorted[0] as number,
  };
};

interface BenchOptions {
  readonly durationMs?: number;
  readonly warmupMs?: number;
}

const runBench = async (levelId: string, entityCount: number, options: BenchOptions = {}): Promise<BenchmarkReport> => {
  const durationMs = options.durationMs ?? 600_000;
  const warmupMs = options.warmupMs ?? 2000;
  const deltas = new Float64Array(4096);
  let count = 0;
  const heapStart = readHeap();
  const startedAt = performance.now();
  let last = startedAt;

  await new Promise<void>((resolve) => {
    const tick = (now: number): void => {
      const delta = now - last;
      last = now;
      if (now - startedAt >= warmupMs) {
        if (count === deltas.length) {
          const grown = new Float64Array(deltas.length * 2);
          grown.set(deltas);
          deltas.set(grown);
        }
        deltas[count] = delta;
        count += 1;
      }
      if (now - startedAt >= warmupMs + durationMs) {
        resolve();
        return;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

  const heapEnd = readHeap();
  const memory: MemoryStats | null =
    heapStart === null || heapEnd === null
      ? null
      : { jsHeapUsedBytesStart: heapStart, jsHeapUsedBytesEnd: heapEnd, jsHeapGrowthBytes: heapEnd - heapStart };
  const env = environment();
  const reasons: string[] = [];
  if (env.softwareRenderer !== null) reasons.push(`software rasteriser (${env.softwareRenderer})`);
  if (env.hardwareConcurrency < 4) reasons.push("fewer than four logical cores");
  return {
    schemaVersion: BENCHMARK_SCHEMA_VERSION,
    generatedAt: new Date().toISOString(),
    durationMs: Math.max(0, performance.now() - startedAt - warmupMs),
    warmupMs,
    levelId,
    entityCount,
    frames: stats(deltas, count),
    memory,
    environment: env,
    qualification: { qualifiesAsTargetBenchmark: reasons.length === 0, reasons },
  };
};

declare global {
  interface Window {
    __ECHO_BENCH__?: {
      engine: "babylon";
      run(options?: BenchOptions): Promise<BenchmarkReport>;
    };
    __ECHO_APP__?: { state: string; engine?: string };
  }
}

const main = async (): Promise<void> => {
  window.__ECHO_APP__ = { state: "booting", engine: "babylon" };
  const level = await fetchJson<Level>(`${DATA_BASE}/levels/${LEVEL_FILE}`);
  const { entityCount } = build(level);
  await scene.whenReadyAsync();
  engine.runRenderLoop(() => scene.render());
  window.addEventListener("resize", () => engine.resize());
  window.__ECHO_BENCH__ = { engine: "babylon", run: (options) => runBench(level.levelId, entityCount, options) };
  window.__ECHO_APP__ = { state: "ready", engine: "babylon" };
};

void main();
