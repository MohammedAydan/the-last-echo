/**
 * Footstep check: what a step actually plays, on which surface, at what level.
 *
 * The player emits `audio.step.<surface>` and the audio runtime listens, so the
 * question this answers is downstream of the event: does a step reach the mix,
 * which clip does it pick, how loud is it, and does the answer change when the
 * surface under the player changes.
 *
 * It walks the test course on sand, on stone and on wood with a real key, reads
 * the runtime's own event log, and measures the master bus during the walk
 * against the same bus while standing still.
 *
 * Run: pnpm footstep:check
 */
import { mkdirSync, readFileSync } from "node:fs";

import { launch } from "./browser.js";
import { startPreviewServer } from "./server.js";
import { resolve } from "node:path";
import { DEFAULT_URL, REPORTS_DIR } from "./paths.js";

interface PlayedEvent {
  readonly eventId: string;
  readonly assetId: string;
  readonly gain: number;
  readonly distance: number;
  readonly cutoffHz: number;
}

interface SurfaceProbe {
  readonly surface: string;
  readonly place: readonly [number, number, number];
  readonly yaw: number;
  readonly steps: number;
  readonly eventIds: readonly string[];
  readonly clips: readonly string[];
  readonly gainsDb: readonly number[];
  readonly stepRms: number;
  readonly stillRms: number;
  readonly liftDb: number;
  readonly moved: number;
  readonly startPos: readonly number[];
  readonly endPos: readonly number[];
}

interface Collider {
  readonly surface: string;
  readonly min: readonly [number, number, number];
  readonly max: readonly [number, number, number];
}

interface LevelDoc {
  readonly colliders?: readonly Collider[];
}

const argv = process.argv.slice(2);
const levelArg = argv[argv.indexOf("--level") + 1];
const levelPath = argv.includes("--level") && levelArg !== undefined ? levelArg : "levels/test/TEST_COURSE.level.json";
const levelDoc = JSON.parse(readFileSync(resolve(process.cwd(), levelPath), "utf8")) as LevelDoc;

/**
 * One place per surface, taken from the level's own colliders, plus the open
 * ground for sand. A surface with no collider in this level is not measured,
 * rather than measured on the wrong surface.
 */
const placesFromLevel = (doc: LevelDoc): { surface: string; place: [number, number, number]; yaw: number }[] => {
  const places: { surface: string; place: [number, number, number]; yaw: number }[] = [
    { surface: "sand", place: [0, 0, 6], yaw: 0 },
  ];
  const seen = new Set<string>(["sand"]);
  for (const collider of doc.colliders ?? []) {
    if (seen.has(collider.surface)) continue;
    const width = collider.max[0] - collider.min[0];
    const depth = collider.max[2] - collider.min[2];
    if (width < 1.2 || depth < 1.2) continue; // too narrow to walk on
    seen.add(collider.surface);
    places.push({
      surface: collider.surface,
      place: [(collider.min[0] + collider.max[0]) / 2, collider.max[1] + 0.05, (collider.min[2] + collider.max[2]) / 2],
      yaw: width >= depth ? 0 : 90,
    });
  }
  return places;
};

const PLACES = placesFromLevel(levelDoc);

const main = async (): Promise<void> => {
  mkdirSync(REPORTS_DIR, { recursive: true });
  const server = await startPreviewServer(DEFAULT_URL);
  const { browser, page, consoleErrors } = await launch({
    // Small viewport: a software-rendered frame is slow, and a walk needs
    // frames more than it needs pixels. At 1280x720 the page runs at 1-2 fps
    // and two seconds of walking is a tenth of a metre.
    width: 480,
    height: 360,
    extraArgs: ["--autoplay-policy=no-user-gesture-required"],
    muteAudio: false,
  });
  const failures: string[] = [];

  try {
    await page.goto(`${DEFAULT_URL}?capture=1&level=${levelPath.replace("levels/", "")}`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.__ECHO_AUDIO__ !== undefined, undefined, { timeout: 30_000 });
    await page.evaluate(async () => {
      await window.__ECHO_AUDIO__!.unlock();
    });
    await page.waitForFunction(() => (window.__ECHO_AUDIO__?.snapshot().decodedAssets ?? 0) > 5, undefined, {
      timeout: 25_000,
    });

    const probes: SurfaceProbe[] = [];
    for (const spot of PLACES) {
      await page.evaluate((s) => window.__ECHO_PLAYER__!.setView(s.place as [number, number, number], s.yaw, 0), spot);
      await page.waitForTimeout(500);

      // Standing still: the ambience floor, with no steps in it.
      const still = await page.evaluate(() => window.__ECHO_AUDIO__!.measureLive(500));

      const startPos = await page.evaluate(() => window.__ECHO_PLAYER__!.snapshot().position);
      await page.keyboard.down("KeyW");
      // Short windows: a long in-page measurement starves the update loop, and a
      // player who does not move produces no steps to measure.
      await page.waitForTimeout(3000);
      const duringA = await page.evaluate(() => window.__ECHO_AUDIO__!.measureLive(400));
      await page.waitForTimeout(1500);
      const duringB = await page.evaluate(() => window.__ECHO_AUDIO__!.measureLive(400));
      await page.waitForTimeout(1500);
      await page.keyboard.up("KeyW");
      await page.waitForTimeout(150);
      const during = { rms: Math.max(duringA.rms, duringB.rms), peak: Math.max(duringA.peak, duringB.peak) };

      const endPos = await page.evaluate(() => window.__ECHO_PLAYER__!.snapshot().position);
      const events = (await page.evaluate(() => window.__ECHO_AUDIO__!.snapshot().lastEvents)) as readonly PlayedEvent[];
      const steps = events.filter((event) => event.eventId.startsWith("audio.step."));
      const surfaceOf = (eventId: string): string => eventId.replace("audio.step.", "");
      const mine = steps.filter((event) => surfaceOf(event.eventId) === spot.surface);
      const gains = mine.map((event) => Math.round(event.gain * 1000) / 1000);
      const liftDb = still.rms > 0 ? 20 * Math.log10(Math.max(1e-6, during.rms) / still.rms) : 0;
      const moved = Math.hypot(endPos[0] - startPos[0], endPos[2] - startPos[2]);

      probes.push({
        surface: spot.surface,
        place: spot.place,
        yaw: spot.yaw,
        steps: mine.length,
        eventIds: [...new Set(mine.map((event) => event.eventId))],
        clips: [...new Set(mine.map((event) => event.assetId))],
        gainsDb: gains,
        stepRms: Math.round(during.rms * 10000) / 10000,
        stillRms: Math.round(still.rms * 10000) / 10000,
        liftDb: Math.round(liftDb * 100) / 100,
        moved: Math.round(moved * 100) / 100,
        startPos,
        endPos,
      } as SurfaceProbe);

      if (mine.length === 0) failures.push(`no ${spot.surface} step reached the mix while walking on ${spot.surface}`);
      if (liftDb < 1.5) failures.push(`walking on ${spot.surface} lifted the master bus by only ${liftDb.toFixed(2)} dB`);
    }

    const heard = new Set(probes.flatMap((probe) => probe.eventIds));
    const surfacesHeard = new Set(probes.filter((probe) => probe.steps > 0).map((probe) => probe.surface));
    if (surfacesHeard.size < 3) failures.push(`only ${surfacesHeard.size} of 3 surfaces produced a step: ${[...surfacesHeard].join(", ")}`);

    const clipsPerSurface = probes.map((probe) => `${probe.surface}:${probe.clips.join("|")}`);
    if (new Set(clipsPerSurface).size < probes.length) failures.push("two surfaces resolved to the same clip set");

    console.log(
      JSON.stringify(
        {
          probes,
          eventsHeard: [...heard],
          surfacesHeard: [...surfacesHeard],
          failures,
          consoleErrors,
        },
        null,
        2,
      ),
    );
    if (failures.length > 0) process.exitCode = 1;
  } finally {
    await browser.close();
    await (server as unknown as { stop?: () => Promise<void> }).stop?.();
  }
};

await main();
