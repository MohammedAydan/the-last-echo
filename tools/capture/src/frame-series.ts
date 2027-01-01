/**
 * One page, every frame, from boot until the ring fills or the clock runs out.
 *
 * The frame is not one number. The same build measured seventy milliseconds four
 * seconds after it was ready and two and a third seconds fifty frames later, and a
 * table that reads one moment says whichever of those its sample point landed on.
 * That is not a scene with a cost, it is a scene that changes while it runs, and the
 * only way to see which is to keep every frame and the counters beside it.
 *
 * So this tool answers "when did it get slow, and what was growing" instead of
 * "which switch is expensive". It keeps the whole ring - six hundred frames - and
 * prints the first sixty one by one, because the step from fast to slow happens
 * somewhere in there and a sample every fiftieth frame can miss it.
 *
 * Run: pnpm frame-series
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BOOT_TIMEOUT_MS, launch, waitForReady } from "./browser.js";
import { startPreviewServer } from "./server.js";
import { DEFAULT_URL, REPORTS_DIR } from "./paths.js";

/**
 * The two pages worth comparing: the build as shipped, and the build with the rig
 * switched off at boot. If the rig is what starts the slide, these two series
 * separate at a frame number and nothing else has to be argued.
 */
const CONFIGS: readonly { readonly name: string; readonly query: string }[] = [
  { name: "baseline", query: "" },
  { name: "rig=0", query: "rig=0" },
];

/** The probe keeps a ring of six hundred frames; asking for more asks for nothing. */
const TARGET_FRAMES = 600;
/**
 * Wall clock, not frames.
 *
 * At two and a third seconds a frame, six hundred frames is twenty-three minutes a
 * page, and the job has forty in total. Eight minutes a page covers the slide - the
 * frame is already slow by the fiftieth - and leaves the runner time to upload what
 * it saw. The text says how many frames that bought, so a short series is never
 * mistaken for a complete one.
 */
const MAX_PAGE_MS = 8 * 60_000;
/** How often the page is asked what it has. */
const POLL_MS = 5_000;

interface SeriesFrame {
  readonly frame: number;
  readonly atMs: number;
  readonly frameTimeMs: number;
  readonly drawCalls: number | null;
  readonly forward: number | null;
  readonly shadow: number | null;
  readonly scene: Record<string, unknown> | null;
}

const main = async (): Promise<void> => {
  const server = await startPreviewServer(DEFAULT_URL);
  const { browser } = await launch({ width: 1600, height: 813 });
  const series: { name: string; query: string; frames: SeriesFrame[]; consoleErrors: string[]; note: string }[] = [];
  try {
    for (const config of CONFIGS) {
      const page = await browser.newPage();
      const complaints: string[] = [];
      const note = (text: string): void => {
        const clean = text.replace(/\s+/g, " ").slice(0, 200);
        if (complaints.length < 20 && !complaints.includes(clean)) complaints.push(clean);
      };
      page.on("console", (message) => {
        if (message.type() === "error") note(message.text());
      });
      page.on("pageerror", (error) => note(String(error)));
      page.on("requestfailed", (request) => note(`request failed ${request.url()} ${request.failure()?.errorText ?? ""}`));
      page.on("response", (response) => {
        if (response.status() >= 400) note(`HTTP ${String(response.status())} ${response.url()}`);
      });
      try {
        const query = config.query === "" ? "?cost=1" : `?cost=1&${config.query}`;
        await page.goto(`${DEFAULT_URL}${query}`, { waitUntil: "domcontentloaded" });
        await waitForReady(page, BOOT_TIMEOUT_MS);
        const started = Date.now();
        let frames: SeriesFrame[] = [];
        // Poll rather than sleep a fixed time: the page may fill the ring in two
        // minutes or never, and a settle that assumes either is a number about the
        // settle.
        while (Date.now() - started < MAX_PAGE_MS) {
          frames = await page.evaluate(() => {
            const log = (window as unknown as { __ECHO_COST_LOG__?: readonly Record<string, unknown>[] }).__ECHO_COST_LOG__ ?? [];
            return log.map((entry) => ({
              frame: Number(entry["frame"] ?? 0),
              atMs: Number(entry["atMs"] ?? 0),
              frameTimeMs: Number(entry["frameTimeMs"] ?? 0),
              drawCalls: (entry["drawCalls"] as number | undefined) ?? null,
              forward: (entry["drawCallsForward"] as number | undefined) ?? null,
              shadow: (entry["drawCallsShadow"] as number | undefined) ?? null,
              scene: (entry["scene"] as Record<string, unknown> | null | undefined) ?? null,
            }));
          });
          if (frames.length >= TARGET_FRAMES) break;
          await page.waitForTimeout(POLL_MS);
        }
        if (frames.length === 0) throw new Error("no frames in __ECHO_COST_LOG__: the cost probe is off or the page never drew");
        series.push({
          name: config.name,
          query,
          frames,
          consoleErrors: complaints,
          note: `captured ${String(frames.length)} frames in ${String(Math.round((Date.now() - started) / 1000))} s`,
        });
      } catch (error) {
        series.push({ name: config.name, query: config.query, frames: [], consoleErrors: complaints, note: String(error).slice(0, 200) });
      } finally {
        await page.close();
      }
    }
  } finally {
    await browser.close();
    server.stop();
  }

  const round = (value: unknown): string => (typeof value === "number" ? String(Math.round(value)) : "-");
  const cell = (frame: SeriesFrame, key: string): string => round((frame.scene ?? {})[key]);
  console.log(`frames: ${series.map((entry) => `${entry.name} ${String(entry.frames.length)}`).join(", ")}`);
  console.log("");
  for (const entry of series) {
    console.log(`== ${entry.name} (${entry.note})`);
    const header =
      "frame  atMs      frameMs  draws  fwd  shadow  rootKids  meshes  mats  textures  listeners  heapMB  dtMs";
    console.log(header);
    const line = (frame: SeriesFrame): string =>
      `${String(frame.frame).padEnd(6)} ${String(frame.atMs).padEnd(9)} ${String(Math.round(frame.frameTimeMs)).padEnd(8)} ${String(frame.drawCalls ?? "-").padEnd(6)} ${String(frame.forward ?? "-").padEnd(4)} ${String(frame.shadow ?? "-").padEnd(7)} ${cell(frame, "rootChildren").padEnd(9)} ${cell(frame, "meshInstances").padEnd(7)} ${cell(frame, "materials").padEnd(5)} ${cell(frame, "textures").padEnd(9)} ${cell(frame, "listeners").padEnd(10)} ${cell(frame, "heapMB").padEnd(7)} ${cell(frame, "dtMs")}`;
    // The first sixty frames, one by one: the slide happens in there, and a sample
    // every fiftieth frame can step straight over it.
    for (const frame of entry.frames.slice(0, 60)) console.log(line(frame));
    if (entry.frames.length > 60) {
      console.log(`... every 50th frame from ${String(entry.frames.length)} captured ...`);
      for (const frame of entry.frames.filter((row) => row.frame % 50 === 0)) console.log(line(frame));
    }
    if (entry.consoleErrors.length > 0) {
      console.log("console errors:");
      for (const complaint of entry.consoleErrors) console.log(`  ${complaint}`);
    } else {
      console.log("console errors: none");
    }
    console.log("");
  }

  mkdirSync(REPORTS_DIR, { recursive: true });
  const outPath = join(REPORTS_DIR, "frame-series.json");
  writeFileSync(outPath, `${JSON.stringify({ configs: CONFIGS, series }, null, 2)}\n`, "utf8");
  console.log(`written: ${outPath}`);
};

await main();
