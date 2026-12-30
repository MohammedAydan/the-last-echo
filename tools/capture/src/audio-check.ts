/**
 * Audio check: proves sound is produced, not that code exists.
 *
 * Three independent kinds of evidence:
 *  1. an offline render of the same graph, measured sample by sample, so a
 *     passing check means the graph really produced signal;
 *  2. the live master bus, measured with an analyser while events play;
 *  3. the runtime's own event log after a real walk, so footsteps reached the
 *     audio system from the player and not from a test calling playEvent.
 *
 * Run: pnpm audio:check
 */
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { launch, waitForReady } from "./browser.js";
import { startPreviewServer } from "./server.js";
import { DEFAULT_URL, REPORTS_DIR } from "./paths.js";

interface ProbeMeasurement {
  readonly assetId: string;
  readonly frames: number;
  readonly peak: number;
  readonly rms: number;
  readonly tailRms: number;
}

/**
 * Where the check is, so a stall can say so.
 *
 * This step hung for twenty-five minutes on main: the app booted, printed
 * "boot to ready: 5060 ms", and then nothing until the job died. The reason is
 * that `page.evaluate` has no default timeout - an `unlock()` or a `probe()`
 * that never resolves waits forever, and a browser call that never returns is
 * indistinguishable from a slow machine until the job's own wall expires.
 *
 * A crash and a hang are different failures. The process-level catch upstream
 * covers the first; this covers the second, and it names the phase rather than
 * reporting that time passed.
 */
let phase = "startup";
const WATCHDOG_MS = 120_000;
const watchdog = setTimeout(() => {
  console.error(`STALLED in "${phase}" after ${WATCHDOG_MS / 1000} s; the browser call never returned.`);
  console.error(`console errors so far: ${"see the log above"}`);
  process.exit(1);
}, WATCHDOG_MS);
watchdog.unref();

const main = async (): Promise<void> => {
  mkdirSync(REPORTS_DIR, { recursive: true });
  const server = await startPreviewServer(DEFAULT_URL);
  const { browser, page, consoleErrors } = await launch({
    width: 1280,
    height: 720,
    extraArgs: ["--autoplay-policy=no-user-gesture-required"],
    muteAudio: false,
  });

  const failures: string[] = [];
  try {
    phase = "navigate";
    await page.goto(`${DEFAULT_URL}?capture=1&level=test/TEST_COURSE.level.json`, { waitUntil: "domcontentloaded" });
    phase = "boot to ready";
    const bootMs = await waitForReady(page);
    console.log(`boot to ready: ${bootMs} ms`);
    phase = "wait for __ECHO_AUDIO__";
    await page.waitForFunction(() => window.__ECHO_AUDIO__ !== undefined, undefined, { timeout: 15_000 });

    phase = "unlock the audio context";
    await page.evaluate(async () => {
      await window.__ECHO_AUDIO__!.unlock();
    });
    phase = "wait for six decoded assets";
    await page.waitForFunction(() => (window.__ECHO_AUDIO__?.snapshot().decodedAssets ?? 0) >= 6, undefined, {
      timeout: 20_000,
    });

    phase = "read the audio snapshot";
    const state = await page.evaluate(() => window.__ECHO_AUDIO__!.snapshot());

    // 1. Offline render: every core sound must produce signal, and the model
    //    must make a far sound quieter than a near one, and a wall duller.
    phase = "offline probes";
    const probes = await page.evaluate(
      async (): Promise<{
          single: readonly ProbeMeasurement[];
          distance: readonly ProbeMeasurement[];
          occlusion: readonly ProbeMeasurement[];
          reverb: readonly ProbeMeasurement[];
        }> => {
        const audio = window.__ECHO_AUDIO__!;
        const single = await audio.probe([
          { assetId: "audio.footstep.sand_v1" },
          { assetId: "audio.footstep.stone_v1" },
          { assetId: "audio.footstep.metal_v1" },
          { assetId: "audio.puzzle.pulse_v1" },
          { assetId: "audio.ambience.wind_open_v1", gainDb: -6 },
          { assetId: "audio.ambience.wind_desert_cc0", gainDb: -6 },
          { assetId: "audio.ambience.tunnel_drip_cc0", gainDb: -6 },
          { assetId: "audio.ambience.street_night_v1", gainDb: -6 },
          { assetId: "audio.ambience.city_hum_cc0", gainDb: -6 },
          { assetId: "audio.ambience.birds_dawn_cc0", gainDb: -6 },
          { assetId: "audio.cloth.move_cc0_v1", gainDb: -6 },
          { assetId: "audio.music.sting_desert_mystic_cc0", gainDb: -6 },
          { assetId: "audio.sfx.door.wood_open_cc0", gainDb: -6 },
          { assetId: "audio.sfx.hatch.metal_close_cc0", gainDb: -6 },
          { assetId: "audio.sfx.pick.stone_ccby_v1", gainDb: -6 },
          { assetId: "audio.sfx.canvas.rustle_ccby_v1", gainDb: -6 },
          { assetId: "audio.footstep.wood_cc0_v1", gainDb: -6 },
          { assetId: "audio.footstep.gravel_cc0_v1", gainDb: -6 },
          { assetId: "audio.footstep.mud_cc0_v1", gainDb: -6 },
          { assetId: "audio.sfx.tent.flap_open_ccby", gainDb: -6 },
          { assetId: "audio.sfx.sand.slide_cc0_v1", gainDb: -6 },
          { assetId: "audio.recorder.click_v1" },
        ]);
        const distance = await audio.probe([
          { assetId: "audio.puzzle.pulse_v1", distanceMetres: 2, gainDb: -3 },
          { assetId: "audio.puzzle.pulse_v1", distanceMetres: 20, gainDb: -3 },
        ]);
        const occlusion = await audio.probe([
          { assetId: "audio.puzzle.pulse_v1", distanceMetres: 6, gainDb: -3, occlusion: 0 },
          { assetId: "audio.puzzle.pulse_v1", distanceMetres: 6, gainDb: -3, occlusion: 0.9 },
        ]);
        // A short click, so anything after 0.35 s is the room answering.
        const reverb = await audio.probe([
          { assetId: "audio.recorder.click_v1", gainDb: 0 },
          { assetId: "audio.recorder.click_v1", gainDb: 0, reverb: "tunnel" },
        ]);
        return { single, distance, occlusion, reverb };
      },
    );

    // 2. Live bus: play events on the running graph and measure the master.
    phase = "live measurement";
    const live = await page.evaluate(async () => {
      const audio = window.__ECHO_AUDIO__!;
      const before = audio.snapshot().eventsPlayed;
      const timeBefore = audio.snapshot().contextTime;
      for (const eventId of ["audio.step.sand", "audio.puzzle.pulse", "audio.recorder.click"]) {
        // A first play of an undecoded event is dropped by design; retry once
        // the buffer is in, which is what a level's preload makes unnecessary.
        for (let attempt = 0; attempt < 3; attempt += 1) {
          const played = audio.playEvent(eventId, { position: [0, 1, 2] });
          await new Promise((resolve) => setTimeout(resolve, 150));
          if (played !== null) break;
        }
      }
      const measured = await audio.measureLive(600);
      const snapshot = audio.snapshot();
      return {
        before,
        after: snapshot.eventsPlayed,
        contextState: snapshot.contextState,
        clockAdvanced: snapshot.contextTime - timeBefore,
        ...measured,
      };
    });

    // 3. A real walk: footsteps must reach the audio system from the player.
    phase = "walk and listen";
    await page.keyboard.down("KeyW");
    await page.waitForTimeout(2500);
    await page.keyboard.up("KeyW");
    await page.waitForTimeout(300);

    await page.waitForTimeout(1200);
    const afterWalk = await page.evaluate(() => window.__ECHO_AUDIO__!.snapshot());
    const walkSteps = afterWalk.lastEvents.filter((event) => event.eventId.startsWith("audio.step."));
    const surfaces = [...new Set(walkSteps.map((event) => event.eventId.replace("audio.step.", "")))];

    phase = "screenshot";
    await page.screenshot({ path: resolve(REPORTS_DIR, "audio-check.png") });

    const summary = {
      contextState: state.contextState,
      decodedAssets: state.decodedAssets,
      failedAssets: state.failedAssets,
      zones: state.zones,
      emitters: state.emitters,
      probes: probes.single.map((entry) => ({ assetId: entry.assetId, rms: Number(entry.rms.toFixed(4)), peak: Number(entry.peak.toFixed(3)) })),
      distanceNear: Number((probes.distance[0]?.rms ?? 0).toFixed(4)),
      distanceFar: Number((probes.distance[1]?.rms ?? 0).toFixed(4)),
      occlusionClear: Number((probes.occlusion[0]?.rms ?? 0).toFixed(4)),
      occlusionBehindWall: Number((probes.occlusion[1]?.rms ?? 0).toFixed(4)),
      dryTail: Number((probes.reverb[0]?.tailRms ?? 0).toFixed(5)),
      tunnelTail: Number((probes.reverb[1]?.tailRms ?? 0).toFixed(5)),
      reverbSpace: state.reverbSpace,
      reverbsLoaded: state.reverbsLoaded,
      liveContextState: live.contextState,
      liveClockAdvanced: Number(live.clockAdvanced.toFixed(2)),
      liveRms: Number(live.rms.toFixed(5)),
      livePeak: Number(live.peak.toFixed(4)),
      liveEventsPlayed: live.after - live.before,
      footstepsFromWalk: walkSteps.length,
      surfacesHeard: surfaces,
      consoleErrors,
    };
    console.log(JSON.stringify(summary, null, 2));

    for (const entry of probes.single) {
      if (entry.rms <= 0.0005) failures.push(`${entry.assetId} rendered silence (rms ${entry.rms.toFixed(5)})`);
    }
    const near = probes.distance[0]?.rms ?? 0;
    const far = probes.distance[1]?.rms ?? 0;
    if (!(near > far * 2)) failures.push(`distance model: near ${near.toFixed(4)} is not at least twice far ${far.toFixed(4)}`);
    const clear = probes.occlusion[0]?.rms ?? 0;
    const walled = probes.occlusion[1]?.rms ?? 0;
    if (!(clear > walled * 1.2)) failures.push(`occlusion: clear ${clear.toFixed(4)} is not louder than behind a wall ${walled.toFixed(4)}`);
    const dryTail = probes.reverb[0]?.tailRms ?? 0;
    const tunnelTail = probes.reverb[1]?.tailRms ?? 0;
    if (!(tunnelTail > Math.max(0.0005, dryTail * 3))) {
      failures.push(`reverb tail: tunnel ${tunnelTail.toFixed(5)} is not clearly above dry ${dryTail.toFixed(5)}`);
    }
    if (!state.reverbsLoaded.includes("small_room")) failures.push(`small_room reverb never loaded: ${state.reverbsLoaded.join(",")}`);
    if (live.after - live.before < 3) failures.push(`live graph played ${live.after - live.before} of 3 events`);
    if (live.contextState !== "running") failures.push(`AudioContext is ${live.contextState}, not running`);
    if (live.clockAdvanced <= 0.1) failures.push(`AudioContext clock advanced ${live.clockAdvanced.toFixed(2)} s`);
    if (live.rms <= 0.0002) failures.push(`live master bus measured rms ${live.rms.toFixed(5)}: nothing came out`);
    if (walkSteps.length === 0) failures.push("walking produced no footstep events in the audio log");
    if (!afterWalk.zones.some((zone) => zone.profile === "test_room" && zone.weight > 0.5)) {
      failures.push(`test_room zone weight did not rise: ${JSON.stringify(afterWalk.zones)}`);
    }
    if (consoleErrors.length > 0) failures.push(`console errors: ${consoleErrors.join(" | ")}`);

    if (failures.length > 0) {
      for (const failure of failures) console.error(`FAIL ${failure}`);
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
    server.stop();
  }
};

try {
  await main();
} catch (error) {
  // A check that dies must say where and why. Without this the only evidence is
  // a step that turned red with no FAIL line in it.
  console.error(`CRASH in "${phase}": ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`);
  if (error instanceof Error && error.stack !== undefined) console.error(error.stack);
  process.exit(2);
} finally {
  clearTimeout(watchdog);
  console.log(`audio check finished, phase "${phase}", exit ${process.exitCode ?? 0}`);
}
