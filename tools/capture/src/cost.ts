/**
 * Cost harness: what one frame actually costs, frame by frame.
 *
 * The runtime records a FrameCost per frame into window.__ECHO_COST_LOG__ (see
 * packages/game-runtime/src/bench/cost.ts). This reads that ring out and writes
 * it to reports/, so a change to LOD, streaming, shadows or textures can be
 * argued with a number instead of a hunch.
 *
 * Run: pnpm cost [-- --frames 60] [-- --out reports/cost.jsonl]
 *
 * Every run here is software-rendered unless ECHO_CHROME_PATH points at a
 * browser with a real GPU, and the summary says which. A SwiftShader frame time
 * is not a hardware measurement.
 */
import { execFileSync } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync, readSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { resolve } from "node:path";
import { BOOT_TIMEOUT_MS, launch, waitForReady } from "./browser.js";
import { startPreviewServer } from "./server.js";
import { DEFAULT_URL, REPORTS_DIR, REPO_ROOT } from "./paths.js";

/**
 * What every row carries about where it came from.
 *
 * A cost file without a base is the same trap as a frame pair without one: it
 * looks like a measurement of the current tree and it is a measurement of
 * whichever tree was checked out when someone ran it. `dirty` is the part that
 * matters most - a row stamped with a SHA from a tree that had uncommitted
 * changes is a row that cannot be reproduced, and saying so is cheaper than
 * discovering it a week later.
 */
interface Stamp {
  readonly base: string;
  readonly dirty: boolean;
  readonly capturedAt: string;
  /**
   * The far ground's triangle count as the registry declares it, next to the
   * primitives the frame actually submitted. The two are different claims - what
   * the asset is against what was drawn - and when the far ground is re-meshed
   * the first changes before the second does, so a run either side of that
   * change is identifiable from the row alone.
   */
  readonly farGroundTriangles: number | null;
  /**
   * Registry rows whose declared triangle count does not match the file.
   *
   * The registry is a claim about a file, and the file is the authority: one
   * placed asset was found claiming 3,995 triangles for a 7,990-triangle mesh,
   * and 79 tier rows disagree in the direction that matters - the files are
   * heavier than the claim, because a simplifier has a floor it cannot go below.
   * An empty list is a result; a missing field is not.
   */
  readonly registryMismatches: readonly { assetId: string; level: number; claimed: number; actual: number }[] | null;
  /**
   * Whether the player was walking for this run.
   *
   * A pacing file is a measurement of a pose the same way a frame is: standing at
   * spawn the clipmap never rebuilds and no switch distance is ever crossed, so a
   * standing file cannot show a walking hitch and must not be read as one.
   */
  readonly walk: boolean;
}

interface FrameCost {
  readonly frame: number;
  /** When the frame ended, on the page's clock. Absent on rows written before it existed. */
  readonly atMs?: number;
  readonly frameTimeMs: number;
  readonly drawCalls: number;
  readonly drawCallsForward: number;
  readonly drawCallsShadow: number;
  readonly primitives: number;
  readonly textureBytes: number;
  readonly residentAssetBytes: number;
  readonly tiers: Readonly<Record<string, number>> | null;
  /** Which pose the frame was drawn from: `spawn`, `edge`, or `unknown`. */
  readonly camera?: string;
  /** Which form the merged sandbag row was drawn in. */
  readonly rowMerge?: { state: string; segments: number; pieces: number };
  /**
   * Clipmap levels rebuilt since the scene was built, cumulative, or null when
   * the ground is the slab path. The difference between two rows is what the
   * later frame spent rebuilding ground.
   */
  readonly clipmapRebuilds?: number | null;
  /** Textures with a GPU size at this frame. A rise during play is a first upload. */
  readonly uploadedTextures?: number | null;
  /** Shader programs built so far. A rise is a variant compiling in that frame. */
  readonly programs?: number | null;
  /** Tier switches so far. A rise is a switch the later frame paid for. */
  readonly tierSwitches?: number | null;
  /** Entities the LOD switch watches. Zero means nothing ships tiers. */
  readonly lodSubjects?: number | null;
}

const argument = (name: string, fallback: string): string => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] !== undefined ? (process.argv[index + 1] as string) : fallback;
};

const frames = Number(argument("frames", "30"));
/** Hold the forward key for the run: a standing frame cannot show a walking hitch. */
const walk = process.argv.includes("--walk");
/**
 * Where the per-frame log goes.
 *
 * Resolved from the repository root, because that is what the usage line above
 * says: `--out reports/cost.jsonl`. It used to be resolved against `reports/`,
 * so the documented call wrote `reports/reports/cost.jsonl`, failed with ENOENT,
 * and - behind a `continue-on-error` step that uploaded whatever was on disk -
 * put the committed file back as if it were this run's measurement. Three
 * branches produced byte-identical "measurements" that way.
 */
const outPath = resolve(REPO_ROOT, argument("out", "reports/cost.jsonl"));

const mean = (values: readonly number[]): number =>
  values.length === 0 ? 0 : values.reduce((total, value) => total + value, 0) / values.length;

const median = (values: readonly number[]): number => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
};

const mb = (bytes: number): number => Math.round((bytes / (1024 * 1024)) * 10) / 10;

const git = (args: readonly string[]): string => {
  try {
    return execFileSync("git", [...args], { cwd: REPO_ROOT, encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
};

const farGroundTriangles = (): number | null => {
  try {
    const registry = JSON.parse(readFileSync(join(REPO_ROOT, "assets/manifests/asset-registry.json"), "utf8")) as {
      assets?: readonly { assetId?: string; triangles?: number }[];
    };
    const entry = registry.assets?.find((asset) => asset.assetId === "env.terrain.plateau");
    return typeof entry?.triangles === "number" ? entry.triangles : null;
  } catch {
    return null;
  }
};

/** Triangles in a GLB, counted from its index accessors. Null when it cannot be read. */
const glbTriangles = (path: string): number | null => {
  try {
    const head = openSync(path, "r");
    const buffer = Buffer.alloc(4 * 1024 * 1024);
    const read = readSync(head, buffer, 0, buffer.length, 0);
    closeSync(head);
    if (read < 20) return null;
    let offset = 12;
    let json: { accessors?: { count: number }[]; meshes?: { primitives: { indices?: number; attributes?: Record<string, number> }[] }[] } | null = null;
    while (offset + 8 <= read) {
      const chunkLength = buffer.readUInt32LE(offset);
      const chunkType = buffer.readUInt32LE(offset + 4);
      if (chunkType === 0x4e4f534a && offset + 8 + chunkLength <= read) {
        json = JSON.parse(buffer.subarray(offset + 8, offset + 8 + chunkLength).toString("utf8"));
        break;
      }
      offset += 8 + chunkLength;
    }
    if (json === null || json.meshes === undefined) return null;
    const accessors = json.accessors ?? [];
    let triangles = 0;
    for (const mesh of json.meshes) {
      for (const primitive of mesh.primitives) {
        if (primitive.indices !== undefined) triangles += Math.floor((accessors[primitive.indices]?.count ?? 0) / 3);
        else {
          const position = primitive.attributes?.["POSITION"];
          if (position !== undefined) triangles += Math.floor((accessors[position]?.count ?? 0) / 3);
        }
      }
    }
    return triangles;
  } catch {
    return null;
  }
};

/** Every registry row that disagrees with the file it points at. */
const registryMismatches = (): { assetId: string; level: number; claimed: number; actual: number }[] | null => {
  const found: { assetId: string; level: number; claimed: number; actual: number }[] = [];
  try {
    const registry = JSON.parse(readFileSync(join(REPO_ROOT, "assets/manifests/asset-registry.json"), "utf8")) as {
      assets?: readonly {
        assetId?: string;
        runtimePath?: string;
        triangles?: number;
        lods?: readonly { level?: number; runtimePath?: string; triangles?: number }[];
      }[];
    };
    for (const asset of registry.assets ?? []) {
      const id = asset.assetId ?? "unnamed";
      if (asset.runtimePath !== undefined && asset.triangles !== undefined) {
        const actual = glbTriangles(join(REPO_ROOT, asset.runtimePath));
        if (actual !== null && actual !== asset.triangles) found.push({ assetId: id, level: 0, claimed: asset.triangles, actual });
      }
      for (const tier of asset.lods ?? []) {
        if (tier.runtimePath === undefined || tier.triangles === undefined) continue;
        const actual = glbTriangles(join(REPO_ROOT, tier.runtimePath));
        if (actual !== null && actual !== tier.triangles) {
          found.push({ assetId: id, level: tier.level ?? 0, claimed: tier.triangles, actual });
        }
      }
    }
  } catch {
    // Null, not an empty list: a scan that could not run and a scan that found
    // nothing are different facts, and an absent check read as a clean one is
    // the defect this field exists to catch.
    return null;
  }
  return found;
};

const main = async (): Promise<void> => {
  // Stamped once, before the browser starts: every row in this file is one run
  // of one tree, and the file has to say which.
  const stamp: Stamp = {
    base: git(["rev-parse", "HEAD"]),
    dirty: git(["status", "--porcelain"]).length > 0,
    capturedAt: new Date().toISOString(),
    farGroundTriangles: farGroundTriangles(),
    registryMismatches: registryMismatches(),
    walk,
  };
  mkdirSync(REPORTS_DIR, { recursive: true });
  const server = await startPreviewServer(DEFAULT_URL);
  const { browser, page, consoleErrors } = await launch({ width: 1280, height: 720 });

  try {
    // A frame budget has to hold from the view that sees the whole site, so
    // `--camera edge` poses the camera and takes the player runtime out of the
    // way, since it owns the camera and would overwrite the pose.
    const cameraArg = process.argv.indexOf("--camera");
    const camera = cameraArg >= 0 ? process.argv[cameraArg + 1] : undefined;
    const rowArg = process.argv.indexOf("--row");
    const row = rowArg >= 0 ? process.argv[rowArg + 1] : undefined;
    const rowQuery = row === undefined ? "" : `&row=${encodeURIComponent(row)}`;
    const query = camera === undefined ? `?capture=1${rowQuery}` : `?capture=1&player=off&camera=${encodeURIComponent(camera)}${rowQuery}`;
    await page.goto(`${DEFAULT_URL}${query}`, { waitUntil: "domcontentloaded" });
    const bootMs = await waitForReady(page);
    console.log(`boot to ready: ${bootMs} ms`);
    // A probe frame first: the frame after a long load carries the load in its
    // frame time and would poison the mean.
    await page.waitForFunction((target) => (window.__ECHO_APP__?.frameCount ?? 0) >= target, 3, { timeout: BOOT_TIMEOUT_MS });
    const startFrame = await page.evaluate(() => window.__ECHO_APP__?.frameCount ?? 0);
    /**
     * `--walk` holds the forward key for the whole run.
     *
     * A standing frame is the one pose where nothing that stutters happens: the
     * clipmap rebuilds a level only when the viewer crosses its cell, and the LOD
     * switch changes a tier only when the viewer crosses a switch distance. A
     * pacing run taken standing still reports a flat distribution and an empty
     * attribution, and reads as "no stutter" - which is the answer a player who
     * says it stutters will not recognise. The key is the player's own forward
     * binding (`player-runtime.ts`), not a camera teleport: a teleport moves the
     * clipmap several cells at once and rebuilds every dirty level in one update,
     * which is a discontinuity, not walking.
     */
    /**
     * Long tasks, which are the only view of garbage collection and of a shader
     * compiling on first use that a page can offer: both are main-thread stalls
     * over 50 ms, both are invisible to a frame counter, and neither announces
     * what it was. They are recorded with their start time and matched to the
     * frame they landed in; naming the cause is left to the reader, because the
     * browser does not name it and a harness that guessed would be worse than one
     * that stayed quiet.
     */
    await page.evaluate(() => {
      const scope = window as unknown as { __ECHO_LONG_TASKS__?: { start: number; duration: number }[] };
      scope.__ECHO_LONG_TASKS__ = [];
      if (typeof PerformanceObserver === "undefined") return;
      try {
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            scope.__ECHO_LONG_TASKS__?.push({ start: Math.round(entry.startTime), duration: Math.round(entry.duration) });
          }
        }).observe({ entryTypes: ["longtask"] });
      } catch {
        // `longtask` is Chromium-only; a browser that refuses it leaves the list
        // empty, which the summary reports as unavailable rather than as zero.
      }
    });
    if (walk) await page.keyboard.down("KeyW");
    await page.waitForFunction(
      (target) => (window.__ECHO_APP__?.frameCount ?? 0) >= target,
      startFrame + frames,
      { timeout: BOOT_TIMEOUT_MS * 2 },
    );
    if (walk) await page.keyboard.up("KeyW");

    const log = (await page.evaluate(() => {
      const scope = window as unknown as { __ECHO_COST_LOG__?: FrameCost[] };
      return scope.__ECHO_COST_LOG__ ?? [];
    })) as FrameCost[];
    const eventTimes = (await page.evaluate(() => {
      const scope = window as unknown as {
        __ECHO_CLIPMAP__?: { rebuildTimes?: readonly number[] };
        __ECHO_SWITCH_TIMES__?: readonly number[];
      };
      return {
        clipmap: scope.__ECHO_CLIPMAP__?.rebuildTimes ?? null,
        switch: scope.__ECHO_SWITCH_TIMES__ ?? null,
      };
    })) as { clipmap: readonly number[] | null; switch: readonly number[] | null };
    const longTasks = (await page.evaluate(() => {
      const scope = window as unknown as { __ECHO_LONG_TASKS__?: { start: number; duration: number }[] };
      return scope.__ECHO_LONG_TASKS__ ?? null;
    })) as { start: number; duration: number }[] | null;
    const renderer = (await page.evaluate(() => {
      const canvas = document.getElementById("echo-canvas");
      const gl = canvas instanceof HTMLCanvasElement ? (canvas.getContext("webgl2") ?? canvas.getContext("webgl")) : null;
      if (gl === null) return "unknown";
      const extension = gl.getExtension("WEBGL_debug_renderer_info");
      return extension === null
        ? String(gl.getParameter(gl.RENDERER))
        : String(gl.getParameter(extension.UNMASKED_RENDERER_WEBGL));
    })) as string;
    const software = /swiftshader|llvmpipe|softpipe|software/i.test(renderer);

    const measured = log.filter((entry) => entry.frame > startFrame);
    const samples = measured.map((entry) => entry.frameTimeMs);
    /**
     * The p-th percentile of the frame times, nearest-rank.
     *
     * A mean is the one number a stutter hides behind: a session that runs at 60
     * with four 120 ms hitches a minute has a mean inside the budget and a
     * player who says it stutters. p99 and the counts over a frame are what say
     * whether the complaint is real, and they need enough frames to mean
     * anything - over 30 frames p99 is the slowest frame, not a percentile.
     */
    const percentile = (values: readonly number[], p: number): number => {
      if (values.length === 0) return 0;
      const sorted = [...values].sort((a, b) => a - b);
      const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
      return sorted[rank] as number;
    };
    const overMs = (limit: number): number => samples.filter((value) => value > limit).length;
    /**
     * Every frame after the first, tagged with the work that ran in it.
     *
     * Only work the frame can name is tagged. A clipmap level rebuild and a tier
     * switch are both visible in the row itself, so a slow frame can be
     * attributed to one without guessing; a slow frame with neither is left
     * unattributed, and that bucket is where garbage collection and a shader
     * compiling on first use would be. Guessing between those two from the
     * outside would aim the fix at the wrong one.
     */
    const paced = measured.slice(1).map((entry, index) => {
      const previous = measured[index] as FrameCost;
      const now = entry.clipmapRebuilds ?? null;
      const before = previous.clipmapRebuilds ?? null;
      const rebuilt = now !== null && before !== null && now > before;
      return {
        frame: entry.frame,
        ms: entry.frameTimeMs,
        tierSwitch: JSON.stringify(entry.tiers ?? {}) !== JSON.stringify(previous.tiers ?? {}),
        clipmapRebuild: rebuilt,
      };
    });
    const rebuildFrames = paced.filter((entry) => entry.clipmapRebuild);
    const switchFrames = paced.filter((entry) => entry.tierSwitch);
    const unexplained = paced.filter((entry) => !entry.clipmapRebuild && !entry.tierSwitch);
    const slow = (list: readonly { ms: number }[]): { mean: number; max: number } => ({
      mean: Math.round(mean(list.map((entry) => entry.ms)) * 10) / 10,
      max: Math.max(0, ...list.map((entry) => entry.ms)),
    });
    const eventSummary = (times: readonly number[] | null): { count: number; totalMs: number; maxMs: number; p99Ms: number } | null =>
      times === null || times.length === 0
        ? (times === null ? null : { count: 0, totalMs: 0, maxMs: 0, p99Ms: 0 })
        : {
            count: times.length,
            totalMs: Math.round(times.reduce((total, value) => total + value, 0) * 10) / 10,
            maxMs: Math.max(...times),
            p99Ms: percentile(times, 99),
          };
    /**
     * Programs and uploaded textures are cumulative counters, so what matters is
     * where they rise: a rise after the run started is a compile or an upload the
     * player paid for mid-session, not at load.
     */
    const rises = (read: (entry: FrameCost) => number | null | undefined): { created: number; frames: number; first: number | null; last: number | null } => {
      let frames = 0;
      let previous: number | null = null;
      let first: number | null = null;
      let last: number | null = null;
      for (const entry of measured) {
        const value = read(entry) ?? null;
        if (value === null) continue;
        if (first === null) first = value;
        last = value;
        if (previous !== null && value > previous) frames += 1;
        previous = value;
      }
      return { created: first === null || last === null ? 0 : last - first, frames, first, last };
    };
    const programDelta = rises((entry) => entry.programs);
    const uploadRise = rises((entry) => entry.uploadedTextures);
    const uploadDelta = {
      events: uploadRise.frames,
      frames: uploadRise.frames,
      bytes: measured.length === 0 ? 0 : (measured.at(-1)?.textureBytes ?? 0) - (measured[0]?.textureBytes ?? 0),
    };
    const summary = {
      frames: measured.length,
      renderer,
      hardwareGpu: !software,
      frameTimeMs: {
        mean: Math.round(mean(samples) * 10) / 10,
        median: median(samples),
        p90: percentile(samples, 90),
        p95: percentile(samples, 95),
        p99: percentile(samples, 99),
        max: Math.max(0, ...samples),
        over16ms: overMs(16.7),
        over33ms: overMs(33.3),
        over50ms: overMs(50),
      },
      /**
       * The work the player's CPU does, timed where it happens.
       *
       * This is the part that survives a software renderer: a clipmap rebuild and
       * a tier switch cost the same milliseconds whether a GPU or SwiftShader
       * draws the frame, so these numbers travel to a machine we cannot reach,
       * while the frame interval does not.
       */
      work: {
        clipmapRebuilds: eventSummary(eventTimes.clipmap),
        tierSwitches: eventSummary(eventTimes.switch),
        lodSubjects: measured.at(-1)?.lodSubjects ?? null,
        programsCreated: programDelta.created,
        framesThatCompiled: programDelta.frames,
        lateTextureUploads: uploadDelta.events,
        lateTextureUploadBytes: uploadDelta.bytes,
        framesThatUploaded: uploadDelta.frames,
      },
      // Where the slow frames went. A cause with no frames is as useful as one
      // with: it rules itself out, which is what stops the next fix being aimed
      // at the wrong subsystem.
      pacing: {
        attributedFrames: paced.length,
        clipmapRebuild: { frames: rebuildFrames.length, ...slow(rebuildFrames) },
        tierSwitch: { frames: switchFrames.length, ...slow(switchFrames) },
        unattributed: { frames: unexplained.length, ...slow(unexplained) },
        slowest: [...paced].sort((a, b) => b.ms - a.ms).slice(0, 10),
        // A long task is a stall the browser saw as one piece of work. Null, not
        // zero, when the observer could not be installed: an empty list is a
        // result and a missing measurement is not.
        longTasks: longTasks === null
          ? null
          : {
              count: longTasks.length,
              totalMs: longTasks.reduce((total, task) => total + task.duration, 0),
              worstMs: Math.max(0, ...longTasks.map((task) => task.duration)),
              // The ones that landed inside a frame: those are the stalls that
              // show up as a hitch rather than as background work between frames.
              inFrames: longTasks.filter((task) => measured.some((entry) => entry.atMs !== undefined
                && task.start + task.duration >= entry.atMs - entry.frameTimeMs
                && task.start <= entry.atMs)).length,
            },
      },
      drawCalls: {
        mean: Math.round(mean(measured.map((entry) => entry.drawCalls))),
        forward: Math.round(mean(measured.map((entry) => entry.drawCallsForward))),
        shadow: Math.round(mean(measured.map((entry) => entry.drawCallsShadow))),
      },
      primitives: Math.round(mean(measured.map((entry) => entry.primitives))),
      textureMB: mb(mean(measured.map((entry) => entry.textureBytes))),
      residentAssetMB: mb(mean(measured.map((entry) => entry.residentAssetBytes))),
      tiers: measured.at(-1)?.tiers ?? {},
      // Which pose this file is a measurement of, so two runs are never diffed
      // as if they were the same view. `unknown` means the scene published none.
      camera: measured.at(-1)?.camera ?? "unknown",
      // Whether the player was walking. A pacing file that does not say is a
      // standing frame, and a standing frame cannot show a walking hitch.
      walk,
      rowMerge: measured.at(-1)?.rowMerge ?? null,
      base: stamp.base,
      dirty: stamp.dirty,
      capturedAt: stamp.capturedAt,
      farGroundTriangles: stamp.farGroundTriangles,
      registryMismatches: stamp.registryMismatches === null ? null : stamp.registryMismatches.length,
      // Forward and shadow separately, not just the total: a caster that arrives
      // through a tier node shows up here and nowhere else in a single number.
      passes: {
        forward: Math.round(mean(measured.map((entry) => entry.drawCallsForward))),
        shadow: Math.round(mean(measured.map((entry) => entry.drawCallsShadow))),
      },
      consoleErrors,
    };

    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, `${measured.map((entry) => JSON.stringify({ ...stamp, ...entry })).join("\n")}\n`, "utf8");
    console.log(JSON.stringify(summary, null, 2));
    console.log(`per-frame log: ${outPath}`);
    if (measured.length < 300) {
      console.log(`pacing: ${measured.length} frames is too few for a p99 - run with --frames 600 before quoting one`);
    }
    if (software) console.log("software renderer: these frame times say nothing about a real GPU");
    await page.screenshot({ path: `${REPORTS_DIR}/cost.png` });
    console.log(`screenshot: ${REPORTS_DIR}/cost.png`);
  } finally {
    await browser.close();
    server.stop();
  }
};

await main();
