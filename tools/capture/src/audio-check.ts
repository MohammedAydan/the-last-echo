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

const main = async (): Promise<void> => {
  const startedAt = Date.now();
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
    await page.goto(`${DEFAULT_URL}?capture=1&level=test/TEST_COURSE.level.json`, { waitUntil: "domcontentloaded" });
    const bootMs = await waitForReady(page);
    console.log(`boot to ready: ${bootMs} ms`);
    await page.waitForFunction(() => window.__ECHO_AUDIO__ !== undefined, undefined, { timeout: 15_000 });

    await page.evaluate(async () => {
      await window.__ECHO_AUDIO__!.unlock();
    });
    await page.waitForFunction(() => (window.__ECHO_AUDIO__?.snapshot().decodedAssets ?? 0) >= 6, undefined, {
      timeout: 20_000,
    });

    const state = await page.evaluate(() => window.__ECHO_AUDIO__!.snapshot());

    // 1. Offline render: every core sound must produce signal, and the model
    //    must make a far sound quieter than a near one, and a wall duller.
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
    await page.keyboard.down("KeyW");
    await page.waitForTimeout(2500);
    await page.keyboard.up("KeyW");
    await page.waitForTimeout(300);

    await page.waitForTimeout(1200);
    const afterWalk = await page.evaluate(() => window.__ECHO_AUDIO__!.snapshot());
    const walkSteps = afterWalk.lastEvents.filter((event) => event.eventId.startsWith("audio.step."));
    const surfaces = [...new Set(walkSteps.map((event) => event.eventId.replace("audio.step.", "")))];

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
    // Always printed, pass or fail. A check that says nothing on success and
    // nothing on a crash cannot be told apart from one that never ran, and this
    // one exited 1 on main with no message at all.
    const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);
    console.log(`AUDIO CHECK: ${failures.length === 0 ? "pass" : `fail (${failures.length})`} in ${elapsed}s`);
  } finally {
    // A browser that has already died rejects on close, and that rejection used
    // to escape as an exit code with no message - which reads exactly like an
    // assertion failure in the log.
    try {
      await browser.close();
    } catch (error) {
      console.error(`browser close failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    server.stop();
  }
};

// Two different meanings need two different numbers: 1 is "the check found
// something", 2 is "the check itself died". Without this split a crash and a
// failure are the same line in the log and every red run costs a re-run to
// tell which one it is.
try {
  await main();
} catch (error) {
  console.error("CRASH the audio check died before it could report a result");
  console.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
  process.exitCode = 2;
}
