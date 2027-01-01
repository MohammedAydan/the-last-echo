/**
 * One frame, five ways: what each scene switch costs per frame.
 *
 * The bisect that split the frame into fill and non-fill (full resolution
 * against 1/16) put a floor under the frame that no viewport change moves: the
 * shadow pass rasterises into a map of its own size, so shrinking the frame
 * shrinks everything except the shadow map, the clipmap update and the CPU work.
 * That floor is 325 ms in the measurement it came from, and the question this
 * answers is which of those it is.
 *
 * Each configuration is loaded in its own page because these are URL switches
 * read during boot, and each is run twice: a frame time that moves more than 10%
 * between two runs of the same configuration is not a number, and the table says
 * so rather than averaging it away.
 *
 * Run: pnpm frame-flags
 *
 * Every run here is software-rendered unless ECHO_CHROME_PATH points at a
 * browser with a real GPU, and the table says which renderer produced it. A
 * SwiftShader frame time is not a hardware measurement; the deltas between
 * configurations are the part that transfers.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BOOT_TIMEOUT_MS, launch, waitForReady } from "./browser.js";
import { startPreviewServer } from "./server.js";
import { DEFAULT_URL, REPORTS_DIR } from "./paths.js";

/** The switches, and what each one is being asked. */
const CONFIGS: readonly { readonly name: string; readonly query: string; readonly asks: string }[] = [
  { name: "baseline", query: "", asks: "the frame as shipped" },
  { name: "shadows=0", query: "shadows=0", asks: "the shadow pass" },
  { name: "rig=0", query: "rig=0", asks: "the player rig" },
  { name: "ground=slab", query: "ground=slab", asks: "the clipmap against a flat slab" },
  // Post is off by default on a software rasteriser (scene.ts reads `post=1` to
  // force it on), so `post=0` would measure the baseline twice. This is the
  // switch that answers what the post stack costs when it is there.
  { name: "post=1", query: "post=1", asks: "the post stack, forced on" },
];

const RUNS = 2;
/** Frames read per run, after the boot's own frames have gone by. */
const FRAMES = 10;
const SETTLE_MS = 4000;
/** Two runs of one configuration that differ by more than this are not a number. */
const STABLE_WITHIN = 0.1;

interface FrameRow {
  readonly config: string;
  readonly run: number;
  readonly medianMs: number | null;
  readonly frames: readonly number[];
  readonly drawCalls: number | null;
  readonly forward: number | null;
  readonly shadow: number | null;
  readonly clipmapRebuilds: number | null;
  readonly rebuildSeries: readonly (number | null)[];
  readonly camera: string | null;
  readonly renderer: string | null;
  readonly error?: string;
}

const median = (values: readonly number[]): number | null => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.floor(sorted.length / 2)]!;
};

const main = async (): Promise<void> => {
  const server = await startPreviewServer(DEFAULT_URL);
  const { browser } = await launch({ width: 1600, height: 813 });
  const rows: FrameRow[] = [];
  try {
    for (const config of CONFIGS) {
      for (let run = 1; run <= RUNS; run += 1) {
        const page = await browser.newPage();
        const query = config.query === "" ? "?cost=1" : `?cost=1&${config.query}`;
        try {
          await page.goto(`${DEFAULT_URL}${query}`, { waitUntil: "domcontentloaded" });
          await waitForReady(page, BOOT_TIMEOUT_MS);
          await page.waitForTimeout(SETTLE_MS);
          const read = await page.evaluate((frames: number) => {
            // The probe publishes two globals: `__ECHO_COST_LOG__`, the ring of
            // the last six hundred frames, and `__ECHO_COST__`, the latest one.
            // Reading `__ECHO_COST__.frames` found neither - the single frame has
            // no such field - and every row came back null with no error, which is
            // a table that looks like a measurement and is not one.
            const scope = window as unknown as {
              __ECHO_COST_LOG__?: readonly Record<string, unknown>[];
              __ECHO_APP__?: { glRenderer?: string };
            };
            const all = scope.__ECHO_COST_LOG__ ?? [];
            const tail = all.slice(-frames);
            const last = tail[tail.length - 1] ?? {};
            return {
              logLength: all.length,
              times: tail.map((entry) => entry["frameTimeMs"]).filter((value): value is number => typeof value === "number"),
              drawCalls: (last["drawCalls"] as number | undefined) ?? null,
              forward: (last["drawCallsForward"] as number | undefined) ?? null,
              shadow: (last["drawCallsShadow"] as number | undefined) ?? null,
              rebuilds: (last["clipmapRebuilds"] as number | null | undefined) ?? null,
              rebuildSeries: tail.map((entry) => (entry["clipmapRebuilds"] as number | null | undefined) ?? null),
              camera: (last["camera"] as string | undefined) ?? null,
              renderer: (window as unknown as { __ECHO_APP__?: { glRenderer?: string } }).__ECHO_APP__?.glRenderer ?? null,
            };
          }, FRAMES);
          // A run that read no frame is not a slow frame, it is no measurement.
          // Say which, by name, instead of leaving a null in a column that reads
          // like a number.
          if (read.times.length === 0) {
            throw new Error(
              `no frame times in __ECHO_COST_LOG__ (log length ${read.logLength}): the cost probe is off or the page never drew`,
            );
          }
          rows.push({
            config: config.name,
            run,
            medianMs: median(read.times),
            frames: read.times,
            drawCalls: read.drawCalls,
            forward: read.forward,
            shadow: read.shadow,
            clipmapRebuilds: read.rebuilds,
            rebuildSeries: read.rebuildSeries,
            camera: read.camera,
            renderer: read.renderer,
          });
        } catch (error) {
          rows.push({
            config: config.name,
            run,
            medianMs: null,
            frames: [],
            drawCalls: null,
            forward: null,
            shadow: null,
            clipmapRebuilds: null,
            rebuildSeries: [],
            camera: null,
            renderer: null,
            error: String(error).slice(0, 200),
          });
        } finally {
          await page.close();
        }
      }
    }
  } finally {
    await browser.close();
    server.stop();
  }

  const baseline = median(
    rows.filter((row) => row.config === "baseline" && row.medianMs !== null).map((row) => row.medianMs!),
  );
  console.log(`renderer: ${rows[0]?.renderer ?? "unknown"}`);
  console.log("");
  console.log("config        run  median ms  delta vs baseline  draws  fwd  shadow  rebuilds  stable");
  for (const config of CONFIGS) {
    const pair = rows.filter((row) => row.config === config.name);
    const values = pair.map((row) => row.medianMs);
    const stable =
      values[0] !== null && values[1] !== null && values[0] !== undefined && values[1] !== undefined
        ? Math.abs(values[0] - values[1]) / Math.max(values[0], values[1]) <= STABLE_WITHIN
        : false;
    for (const row of pair) {
      const delta =
        row.medianMs !== null && baseline !== null && config.name !== "baseline"
          ? `${((row.medianMs - baseline) / baseline * 100).toFixed(1)}%`
          : "-";
      console.log(
        `${config.name.padEnd(13)} ${String(row.run).padEnd(4)} ${String(row.medianMs === null ? "error" : Math.round(row.medianMs)).padEnd(11)} ${delta.padEnd(18)} ${String(row.drawCalls ?? "-").padEnd(6)} ${String(row.forward ?? "-").padEnd(4)} ${String(row.shadow ?? "-").padEnd(7)} ${String(row.clipmapRebuilds ?? "-").padEnd(9)} ${row.error !== undefined ? row.error : stable ? "yes" : "NO"}`,
      );
    }
  }

  mkdirSync(REPORTS_DIR, { recursive: true });
  const outPath = join(REPORTS_DIR, "frame-flags.json");
  writeFileSync(outPath, `${JSON.stringify({ configs: CONFIGS, rows, baseline }, null, 2)}\n`, "utf8");
  console.log("");
  console.log(`written: ${outPath}`);
};

await main();
