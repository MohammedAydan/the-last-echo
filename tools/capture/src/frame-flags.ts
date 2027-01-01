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
  // The rig with a material that carries no map, no normal and no specular. Same
  // meshes, same skin, same animation: a frame that returns to normal with this
  // switch is paying for the rig's fragments, and one that stays slow is paying
  // for its vertices.
  { name: "rigmat=basic", query: "rigmat=basic", asks: "the rig's fragments against its vertices" },
  // The three that ask about a rig that is loaded and not drawn. Every capture so
  // far was the first-person view, where the body is disabled and the arms are off:
  // the forward pass is identical with the rig and with `?rig=0`, so the twenty-three
  // times difference is not a drawing cost at all. These separate what is left.
  { name: "anim=0", query: "anim=0", asks: "the animation graph, with the rig not drawn" },
  { name: "view=third", query: "view=third", asks: "the rig actually drawn, behind the player" },
  { name: "body=off", query: "body=off", asks: "the control: hidden, still loaded" },
  // One category of the scene per configuration. The frame is 2686 ms at 272 draw
  // calls and roughly 42% of it is accounted for; the way to find the rest is to
  // take one part out and measure the same frame, not to rank it from a different
  // measurement. Each row carries how many entities and meshes it actually hid.
  { name: "hide=ground", query: "hide=ground", asks: "the ground clipmap" },
  { name: "hide=sky", query: "hide=sky", asks: "the sky" },
  { name: "hide=pyramid", query: "hide=pyramid", asks: "the pyramids" },
  { name: "hide=dune", query: "hide=dune", asks: "the dunes" },
  { name: "hide=trench", query: "hide=trench", asks: "the trench" },
  { name: "hide=camp", query: "hide=camp", asks: "the camp" },
  { name: "hide=prop", query: "hide=prop", asks: "the props" },
  { name: "hide=player-rig", query: "hide=player-rig", asks: "the player rig" },
  // Antialiasing, on its own. The engine defaults it on and nothing in this repo
  // turns it off, so every frame measured today paid for it. `post=1` came out 23%
  // faster than the frame it makes more expensive because the post stack renders the
  // scene into a single-sample target; this is the switch that separates the two.
  { name: "aa=0", query: "aa=0", asks: "multisampling on the backbuffer" },
  // The category bisect, on the frame without multisampling.
  //
  // `aa=0` took 48% off the frame with a spread of 0.3% across runs, so a category
  // measured with antialiasing on is measured on a baseline twice the size of the
  // thing being measured. These are the same categories with the samples already
  // gone, and `aa0` is the reference the deltas are taken against.
  { name: "aa0", query: "aa=0", asks: "the frame without multisampling" },
  { name: "aa0+post=1", query: "aa=0&post=1", asks: "the post stack on a frame that is not paying for multisampling" },
  { name: "aa0+hide=ground", query: "aa=0&hide=ground", asks: "the ground clipmap" },
  { name: "aa0+hide=sky", query: "aa=0&hide=sky", asks: "the sky" },
  { name: "aa0+hide=pyramid", query: "aa=0&hide=pyramid", asks: "the pyramids" },
  { name: "aa0+hide=dune", query: "aa=0&hide=dune", asks: "the dunes" },
  { name: "aa0+hide=trench", query: "aa=0&hide=trench", asks: "the trench" },
  { name: "aa0+hide=camp", query: "aa=0&hide=camp", asks: "the camp" },
  { name: "aa0+hide=prop", query: "aa=0&hide=prop", asks: "the props" },
  { name: "aa0+hide=player-rig", query: "aa=0&hide=player-rig", asks: "the player rig" },
  // The sample count on one route. The backbuffer is four samples or one and nothing
  // between, so a two-sample frame has to be a render target - which is what these
  // three are: the same offscreen path with the effects off, differing only in how
  // many samples the scene pass pays for.
  { name: "aart=1", query: "aart=1", asks: "the scene in a render target, one sample" },
  { name: "aart=2", query: "aart=2", asks: "two samples on the same route" },
  { name: "aart=4", query: "aart=4", asks: "four samples on the same route" },
];

/**
 * What each switch must show in the counters once the page has taken it.
 *
 * A row whose flag was requested and whose page says it saw it can still be a row
 * about something else - the first table had `post=1` drawing 397 calls against
 * the baseline's 272 and coming out 23% *faster*, which is not a thing. So a
 * switch that has a counter is checked against it, and a row that fails says
 * FLAG-NOT-APPLIED instead of a time.
 */
interface RowFacts {
  readonly shadow: number | null;
  readonly rebuilds: number | null;
  readonly draws: number | null;
  readonly rigDrawn: number | null;
  readonly animTicks: number | null;
  readonly cameraActive: boolean | null;
  readonly hiddenMeshes: number | null;
  readonly samples: number | null;
  readonly frameSamples: number | null;
}

const EXPECTS: Readonly<Record<string, (row: RowFacts) => string | null>> = {
  "shadows=0": (row) => (row.shadow === 0 ? null : `shadow pass still drawing: ${String(row.shadow)} calls`),
  "ground=slab": (row) => (row.rebuilds === null ? null : `clipmap still rebuilding: ${String(row.rebuilds)}`),
  "rig=0": (row) => (row.draws === null ? "no draw count" : null),
  "post=1": (row) => (row.draws === null ? "no draw count" : null),
  // A switch that only changes what is drawn has to prove something was drawn.
  "anim=0": (row) =>
    row.animTicks === null ? "no animation count" : row.animTicks === 0 ? null : `animation still ticking: ${String(row.animTicks)}`,
  "view=third": (row) =>
    row.rigDrawn === null ? "no rig count" : row.rigDrawn > 0 ? null : "the rig is not drawn in this view",
  "body=off": (row) =>
    row.rigDrawn === null ? "no rig count" : row.rigDrawn === 0 ? null : `the rig is still drawing: ${String(row.rigDrawn)}`,
  // A category that hid nothing is not a free category, it is a name that does not
  // exist in this build, and it has to say so rather than report a full frame.
  "aa=0": (row) => (row.samples === null ? "no sample count" : row.samples <= 1 ? null : `still multisampled: ${String(row.samples)} samples`),
  "aart=1": (row) => (row.frameSamples === null ? "no frame sample count" : row.frameSamples === 1 ? null : `scene pass at ${String(row.frameSamples)} samples`),
  "aart=2": (row) => (row.frameSamples === null ? "no frame sample count" : row.frameSamples === 2 ? null : `scene pass at ${String(row.frameSamples)} samples`),
  "aart=4": (row) => (row.frameSamples === null ? "no frame sample count" : row.frameSamples === 4 ? null : `scene pass at ${String(row.frameSamples)} samples`),
  ...Object.fromEntries(
    [
      "hide=ground", "hide=sky", "hide=pyramid", "hide=dune", "hide=trench", "hide=camp", "hide=prop", "hide=player-rig",
      "aa0+hide=ground", "aa0+hide=sky", "aa0+hide=pyramid", "aa0+hide=dune", "aa0+hide=trench", "aa0+hide=camp", "aa0+hide=prop", "aa0+hide=player-rig",
    ].map((name) => [
      name,
      (row: RowFacts) =>
        row.hiddenMeshes === null ? "no hide count" : row.hiddenMeshes > 0 ? null : "hid nothing: the name matches no entity in this build",
    ]),
  ),
};

/**
 * Which configurations to run, when a caller wants one question answered.
 *
 * The whole table is eighteen page loads and half an hour; a question like "is the
 * rig paying for fragments or vertices" is two of them and twelve minutes. The
 * names are the `name` fields above, comma separated, in `ECHO_FRAME_FLAGS_ONLY`.
 */
const ONLY = (process.env["ECHO_FRAME_FLAGS_ONLY"] ?? "")
  .split(",")
  .map((entry) => entry.trim())
  .filter((entry) => entry !== "");
const SELECTED = ONLY.length === 0 ? CONFIGS : CONFIGS.filter((config) => ONLY.includes(config.name));
if (SELECTED.length === 0) {
  throw new Error(`ECHO_FRAME_FLAGS_ONLY named no configuration: ${ONLY.join(", ")}`);
}

/**
 * Runs per configuration.
 *
 * Three is the default because a frame is a minimum over a machine that is not
 * idle. A bisect over eight categories is eighty page loads at three runs and does
 * not fit in the job's forty minutes, so the caller can ask for two: the same
 * question, one fewer sample of the noise.
 */
const RUNS = Number(process.env["ECHO_FRAME_FLAGS_RUNS"] ?? "3") || 3;
/** Frames read per run, after the boot's own frames have gone by. */
const FRAMES = 40;
/**
 * Frames thrown away at the head of every run.
 *
 * The first frames after a boot are not the frame: shader compiles, texture
 * uploads and the clipmap's first builds land in them, and on a shared runner one
 * of those can be five seconds long. A median over a set that contains one is a
 * number about the compile, not about the scene.
 */
const WARMUP = 10;
const SETTLE_MS = 4000;
/**
 * How far apart the three runs' minima may be before the runner is the finding.
 *
 * On a busy machine the minimum is the frame closest to what the scene costs -
 * everything above it is other people's work. If even the minima disagree by more
 * than this, the machine cannot answer the question and saying so is worth more
 * than another table.
 */
const RUNS_AGREE_WITHIN = 0.15;

interface FrameRow {
  readonly config: string;
  readonly run: number;
  readonly medianMs: number | null;
  /** The frame closest to what the scene costs: everything above it is noise. */
  readonly minMs: number | null;
  readonly p25Ms: number | null;
  readonly p75Ms: number | null;
  /** Frames the statistics are computed on, after the warm-up is dropped. */
  readonly n: number;
  /** What the page said its own query string was, as it read it. */
  readonly pageSearch: string | null;
  /** Null when the switch took; a reason when it did not. */
  readonly flag: string | null;
  readonly frames: readonly number[];
  readonly drawCalls: number | null;
  readonly forward: number | null;
  readonly shadow: number | null;
  readonly clipmapRebuilds: number | null;
  readonly rigTriangles: number | null;
  readonly rigVertices: number | null;
  readonly rigBones: number | null;
  /** The rig's own account of itself: did it load, how many instances would draw. */
  readonly rigLoaded: string | null;
  readonly rigReason: string | null;
  readonly rigMeshInstances: number | null;
  readonly rigDrawn: number | null;
  readonly rigSkinned: number | null;
  /** Frames the rig's own update ran with its animation enabled. */
  readonly animTicks: number | null;
  /** The engine's own skin rebuild counter, read off the skin instance. */
  readonly skinUpdates: number | null;
  /** Whether a camera is still enabled up the whole chain. False means an empty frame. */
  readonly cameraActive: boolean | null;
  /** Multisample count the device reported, so `aa=0` can be checked. */
  readonly samples: number | null;
  readonly frameSamples: number | null;
  /** Meshes `?hide=` switched off, and the entities it matched. */
  readonly hiddenMeshes: number | null;
  readonly hiddenEntities: number | null;
  /** Instances per scene group, so the vocabulary is in the table and not guessed. */
  readonly drawGroups: Record<string, number> | null;
  /**
   * Console errors, failed requests and 4xx/5xx responses from this run.
   *
   * A load that fails and is retried every frame costs a frame without drawing
   * anything, and it leaves a line in the console. A table without this column
   * cannot tell that apart from a slow scene.
   */
  readonly consoleErrors: readonly string[];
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

const quantile = (values: readonly number[], fraction: number): number | null => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const at = Math.min(sorted.length - 1, Math.max(0, Math.round(fraction * (sorted.length - 1))));
  return sorted[at]!;
};

const minimum = (values: readonly number[]): number | null => (values.length === 0 ? null : Math.min(...values));

const main = async (): Promise<void> => {
  const server = await startPreviewServer(DEFAULT_URL);
  const { browser } = await launch({ width: 1600, height: 813 });
  const rows: FrameRow[] = [];
  try {
    for (const config of SELECTED) {
      for (let run = 1; run <= RUNS; run += 1) {
        const page = await browser.newPage();
        const query = config.query === "" ? "?cost=1" : `?cost=1&${config.query}`;
        // Everything the page complains about, kept for the row. A 404 on a GLB or a
        // KTX2 that will not decode is a frame spent retrying a load that cannot
        // succeed, and it is invisible in a draw count and in a frame time.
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
          await page.goto(`${DEFAULT_URL}${query}`, { waitUntil: "domcontentloaded" });
          await waitForReady(page, BOOT_TIMEOUT_MS);
          // Wait for the frames, not for a stopwatch. A fixed settle gave one
          // usable frame a run: the log holds the frames drawn during the boot
          // too, so ten of them were warm-up and the eleventh was the whole
          // sample. The wait is on the log reaching warm-up plus sample.
          await page.waitForFunction(
            (want: number) => {
              const log = (window as unknown as { __ECHO_COST_LOG__?: readonly unknown[] }).__ECHO_COST_LOG__;
              return (log?.length ?? 0) >= want;
            },
            WARMUP + FRAMES,
            { timeout: 240_000 },
          );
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
              pageSearch: window.location.search,
              times: tail.map((entry) => entry["frameTimeMs"]).filter((value): value is number => typeof value === "number"),
              drawCalls: (last["drawCalls"] as number | undefined) ?? null,
              forward: (last["drawCallsForward"] as number | undefined) ?? null,
              shadow: (last["drawCallsShadow"] as number | undefined) ?? null,
              rebuilds: (last["clipmapRebuilds"] as number | null | undefined) ?? null,
              rigTriangles: (last["rigTriangles"] as number | null | undefined) ?? null,
              rigVertices: (last["rigVertices"] as number | null | undefined) ?? null,
              rigBones: (last["rigBones"] as number | null | undefined) ?? null,
              rig: (last["rigApi"] as Record<string, unknown> | null | undefined) ?? null,
              rebuildSeries: tail.map((entry) => (entry["clipmapRebuilds"] as number | null | undefined) ?? null),
              camera: (last["camera"] as string | undefined) ?? null,
              samples: (last["samples"] as number | null | undefined) ?? null,
              frameSamples: (last["frameSamples"] as number | null | undefined) ?? null,
              hidden: (last["hidden"] as { patterns: string[]; entities: number; meshes: number } | null | undefined) ?? null,
              drawGroups: (last["drawGroups"] as Record<string, number> | null | undefined) ?? null,
              renderer: (window as unknown as { __ECHO_APP__?: { glRenderer?: string } }).__ECHO_APP__?.glRenderer ?? null,
            };
          }, WARMUP + FRAMES);
          // A run that read no frame is not a slow frame, it is no measurement.
          // Say which, by name, instead of leaving a null in a column that reads
          // like a number.
          if (read.times.length === 0) {
            throw new Error(
              `no frame times in __ECHO_COST_LOG__ (log length ${read.logLength}): the cost probe is off or the page never drew`,
            );
          }
          // The warm-up comes off the head of what was read, not off the log:
          // every run starts from a fresh page, so every run has one.
          const measured = read.times.slice(Math.min(WARMUP, Math.max(0, read.times.length - 1)));
          const rig = read.rig ?? {};
          const rigNumber = (key: string): number | null => {
            const value = rig[key];
            return typeof value === "number" ? value : null;
          };
          const rigText = (key: string): string | null => {
            const value = rig[key];
            return typeof value === "string" ? value : null;
          };
          const rigFlag = (key: string): boolean | null => {
            const value = rig[key];
            return typeof value === "boolean" ? value : null;
          };
          const expects = EXPECTS[config.name];
          const complaint = expects === undefined ? null : expects({
            shadow: read.shadow,
            rebuilds: read.rebuilds,
            draws: read.drawCalls,
            rigDrawn: rigNumber("drawn"),
            animTicks: rigNumber("animTicks"),
            cameraActive: rigFlag("cameraActive"),
            hiddenMeshes: read.hidden === null ? null : read.hidden.meshes,
            samples: read.samples,
            frameSamples: read.frameSamples,
          });
          rows.push({
            config: config.name,
            run,
            medianMs: median(measured),
            minMs: minimum(measured),
            p25Ms: quantile(measured, 0.25),
            p75Ms: quantile(measured, 0.75),
            n: measured.length,
            pageSearch: read.pageSearch,
            flag: complaint,
            frames: measured,
            drawCalls: read.drawCalls,
            forward: read.forward,
            shadow: read.shadow,
            clipmapRebuilds: read.rebuilds,
            rigTriangles: read.rigTriangles,
            rigVertices: read.rigVertices,
            rigBones: read.rigBones,
            rigLoaded: rigText("loadState"),
            rigReason: rigText("loadReason"),
            rigMeshInstances: rigNumber("meshInstances"),
            rigDrawn: rigNumber("drawn"),
            rigSkinned: rigNumber("skinned"),
            animTicks: rigNumber("animTicks"),
            skinUpdates: rigNumber("skinUpdates"),
            cameraActive: rigFlag("cameraActive"),
            samples: read.samples,
            frameSamples: read.frameSamples,
            hiddenMeshes: read.hidden === null ? null : read.hidden.meshes,
            hiddenEntities: read.hidden === null ? null : read.hidden.entities,
            drawGroups: read.drawGroups,
            consoleErrors: complaints,
            rebuildSeries: read.rebuildSeries,
            camera: read.camera,
            renderer: read.renderer,
          });
        } catch (error) {
          rows.push({
            config: config.name,
            run,
            medianMs: null,
            minMs: null,
            p25Ms: null,
            p75Ms: null,
            n: 0,
            pageSearch: null,
            flag: null,
            frames: [],
            drawCalls: null,
            forward: null,
            shadow: null,
            clipmapRebuilds: null,
            rigTriangles: null,
            rigVertices: null,
            rigBones: null,
            rigLoaded: null,
            rigReason: null,
            rigMeshInstances: null,
            rigDrawn: null,
            rigSkinned: null,
            animTicks: null,
            skinUpdates: null,
            cameraActive: null,
            samples: null,
            frameSamples: null,
            hiddenMeshes: null,
            hiddenEntities: null,
            drawGroups: null,
            consoleErrors: complaints,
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

  const mins = (config: string): number[] =>
    rows
      .filter((row) => row.config === config && row.minMs !== null)
      .map((row) => row.minMs as number);

  // The reference is `baseline` when it was run, and otherwise the first
  // configuration selected: a subset that starts from the frame without
  // multisampling has no row called baseline, and a delta column of dashes is a
  // table that cannot say what anything cost.
  const reference = SELECTED.some((config) => config.name === "baseline") ? "baseline" : (SELECTED[0]?.name ?? "baseline");
  const baselineMin = minimum(mins(reference));
  const round = (value: number | null): string => (value === null ? "-" : String(Math.round(value)));

  console.log(`renderer: ${rows[0]?.renderer ?? "unknown"}`);
  console.log("");
  console.log("config        flag              run  min ms  p25   p75   n   delta(min)  draws  fwd  shadow  rebuilds  rigTri  rigVert  bones  drawn  ticks  skin  cam  hid  err  page");
  for (const config of SELECTED) {
    const pair = rows.filter((row) => row.config === config.name);
    for (const row of pair) {
      const delta =
        row.minMs !== null && baselineMin !== null && config.name !== reference
          ? `${(((row.minMs - baselineMin) / baselineMin) * 100).toFixed(1)}%`
          : "-";
      const verdict = row.error !== undefined ? row.error : (row.flag ?? "ok");
      console.log(
        `${config.name.padEnd(13)} ${verdict.slice(0, 17).padEnd(18)} ${String(row.run).padEnd(4)} ${round(row.minMs).padEnd(7)} ${round(row.p25Ms).padEnd(5)} ${round(row.p75Ms).padEnd(5)} ${String(row.n).padEnd(3)} ${delta.padEnd(11)} ${String(row.drawCalls ?? "-").padEnd(6)} ${String(row.forward ?? "-").padEnd(4)} ${String(row.shadow ?? "-").padEnd(7)} ${String(row.clipmapRebuilds ?? "-").padEnd(10)} ${String(row.rigTriangles ?? "-").padEnd(7)} ${String(row.rigVertices ?? "-").padEnd(8)} ${String(row.rigBones ?? "-").padEnd(6)} ${String(row.rigDrawn ?? "-").padEnd(6)} ${String(row.animTicks ?? "-").padEnd(6)} ${String(row.skinUpdates ?? "-").padEnd(5)} ${String(row.cameraActive ?? "-").padEnd(4)} ${String(row.hiddenMeshes ?? "-").padEnd(6)} ${String(row.consoleErrors.length).padEnd(4)} ${row.pageSearch ?? "-"}`,
      );
    }
  }

  // What the page said, verbatim, before any number is read as a result: a failed
  // GLB or a texture that will not decode is a frame spent on a load that cannot
  // finish, and it is the first thing to rule out.
  const complained = rows.filter((row) => row.consoleErrors.length > 0);
  if (complained.length > 0) {
    console.log("");
    console.log("console errors:");
    for (const row of complained) {
      for (const line of row.consoleErrors) console.log(`  [${row.config} run ${String(row.run)}] ${line}`);
    }
  } else {
    console.log("");
    console.log("console errors: none in any run");
  }

  // The number the table is for: the fastest frame of the three runs, which is
  // the frame least interfered with. The spread across those three minima is the
  // check on the runner itself - if they disagree by more than a sixth, the
  // machine cannot answer the question and no column below means anything.
  console.log("");
  console.log("config        min of 3 runs  spread across runs  draws  shadow");
  let unstable = false;
  for (const config of SELECTED) {
    const values = mins(config.name);
    const low = minimum(values);
    const high = values.length === 0 ? null : Math.max(...values);
    const spread = low === null || high === null || low === 0 ? null : (high - low) / low;
    if (spread !== null && spread > RUNS_AGREE_WITHIN) unstable = true;
    const draws = rows.find((row) => row.config === config.name && row.drawCalls !== null)?.drawCalls ?? null;
    const shadow = rows.find((row) => row.config === config.name && row.shadow !== null)?.shadow ?? null;
    console.log(
      `${config.name.padEnd(13)} ${round(low).padEnd(14)} ${(spread === null ? "-" : `${(spread * 100).toFixed(1)}%`).padEnd(20)} ${String(draws ?? "-").padEnd(6)} ${String(shadow ?? "-")}`,
    );
  }
  if (unstable) {
    console.log("");
    console.log(
      `the three runs of at least one configuration differ by more than ${(RUNS_AGREE_WITHIN * 100).toFixed(0)}%: this runner cannot answer this question, and a table from it is not a measurement`,
    );
  }

  mkdirSync(REPORTS_DIR, { recursive: true });
  const outPath = join(REPORTS_DIR, "frame-flags.json");
  writeFileSync(
    outPath,
    `${JSON.stringify({ configs: SELECTED, rows, baselineMin, runsAgreeWithin: RUNS_AGREE_WITHIN, unstable }, null, 2)}\n`,
    "utf8",
  );
  console.log("");
  console.log(`written: ${outPath}`);
};

await main();
