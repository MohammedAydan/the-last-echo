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
import { DISTANCE_PROBES, OCCLUSION_PROBES, REVERB_PROBES, SINGLE_PROBES, type ProbeSpec } from "./audio-probe-assets.js";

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
const WATCHDOG_MS = 180_000;
let watchdog: ReturnType<typeof setTimeout> | undefined;
/**
 * Re-arm the watchdog. It used to be one timer for the whole run, so a stall
 * could only ever name the phase the run was in when the total budget ran out -
 * and a phase that legitimately takes a minute on a slow runner looked the same
 * as one that had hung. Every phase now gets its own budget, and the message
 * names the phase that stopped moving.
 */
const armWatchdog = (): void => {
  if (watchdog !== undefined) clearTimeout(watchdog);
  watchdog = setTimeout(() => {
    console.error(`STALLED in "${phase}" after ${WATCHDOG_MS / 1000} s of no progress; the browser call never returned.`);
    console.error(`console errors so far: ${"see the log above"}`);
    process.exit(1);
  }, WATCHDOG_MS);
  watchdog.unref();
};
const setPhase = (next: string): void => {
  phase = next;
  armWatchdog();
};
armWatchdog();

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
    setPhase("navigate");
    await page.goto(`${DEFAULT_URL}?capture=1&level=test/TEST_COURSE.level.json`, { waitUntil: "domcontentloaded" });
    setPhase("boot to ready");
    const bootMs = await waitForReady(page);
    console.log(`boot to ready: ${bootMs} ms`);
    setPhase("wait for __ECHO_AUDIO__");
    await page.waitForFunction(() => window.__ECHO_AUDIO__ !== undefined, undefined, { timeout: 15_000 });

    setPhase("unlock the audio context");
    await page.evaluate(async () => {
      await window.__ECHO_AUDIO__!.unlock();
    });
    // Wait for the whole decode set, not for six of it. The probe phase below
    // renders its own audio in an OfflineAudioContext, and doing that while the
    // runtime was still decoding the other 180 assets put both on one thread:
    // the phase that takes about ten seconds here ran past two minutes on a
    // runner and the watchdog called it a stall. Settling first costs a few
    // seconds and makes the measurement phase's cost predictable.
    setPhase("wait for the decode set to settle");
    try {
      await page.waitForFunction(
        () => {
          const snapshot = window.__ECHO_AUDIO__?.snapshot();
          if (snapshot === undefined) return false;
          const decoded = snapshot.decodedAssets ?? 0;
          const pending = snapshot.undecodedAssets?.length ?? 0;
          return decoded >= 6 && pending === 0;
        },
        undefined,
        { timeout: 60_000 },
      );
    } catch {
      const pending = await page.evaluate(() => window.__ECHO_AUDIO__?.snapshot().undecodedAssets?.length ?? 0);
      console.warn(`decode set did not settle in 60 s; ${pending} assets still undecoded, measuring anyway`);
    }

    setPhase("read the audio snapshot");
    const state = await page.evaluate(() => window.__ECHO_AUDIO__!.snapshot());

    // 1. Offline render: every core sound must produce signal, and the model
    //    must make a far sound quieter than a near one, and a wall duller.
    // The probe list is passed in rather than written into the closure: this
    // function is serialised and run in the page, so a module constant would
    // not be there. The list itself lives in audio-probe-assets.ts, where a
    // unit test can check every id against the runtime registry.
    //
    // One call per group, so a stall names the group and the log carries how
    // long each took.
    const runGroup = async (group: string, specs: readonly ProbeSpec[]): Promise<readonly ProbeMeasurement[]> => {
      setPhase(`offline probes: ${group}`);
      const startedAt = Date.now();
      const measured = await page.evaluate(
        async (requests: readonly ProbeSpec[]): Promise<readonly ProbeMeasurement[]> =>
          window.__ECHO_AUDIO__!.probe(requests),
        specs,
      );
      console.log(`probe group "${group}": ${measured.length} assets in ${Date.now() - startedAt} ms`);
      return measured;
    };

    const single = await runGroup("single", SINGLE_PROBES);
    const distance = await runGroup("distance", DISTANCE_PROBES);
    const occlusion = await runGroup("occlusion", OCCLUSION_PROBES);
    const reverb = await runGroup("reverb", REVERB_PROBES);
    const probes = { single, distance, occlusion, reverb };

    // 2. Live bus: play events on the running graph and measure the master.
    setPhase("live measurement");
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
    setPhase("walk and listen");
    await page.keyboard.down("KeyW");
    await page.waitForTimeout(2500);
    await page.keyboard.up("KeyW");
    await page.waitForTimeout(300);

    await page.waitForTimeout(1200);
    const afterWalk = await page.evaluate(() => window.__ECHO_AUDIO__!.snapshot());
    const walkSteps = afterWalk.lastEvents.filter((event) => event.eventId.startsWith("audio.step."));
    const surfaces = [...new Set(walkSteps.map((event) => event.eventId.replace("audio.step.", "")))];

    setPhase("screenshot");
    await page.screenshot({ path: resolve(REPORTS_DIR, "audio-check.png") });

    const summary = {
      contextState: state.contextState,
      decodedAssets: state.decodedAssets,
      failedAssets: state.failedAssets,
      zones: state.zones,
      emitters: state.emitters,
      probes: probes.single.map((entry) => ({ assetId: entry.assetId, frames: entry.frames, rms: Number(entry.rms.toFixed(4)), peak: Number(entry.peak.toFixed(3)) })),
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
      // A probe whose id the runtime cannot resolve renders nothing and comes
      // back with zero frames. Calling that "rendered silence" cost two nights
      // on an id that was fiction rather than an asset that was broken, so the
      // two cases are named differently and both carry the frame count.
      if (entry.frames === 0) {
        failures.push(`${entry.assetId} is not in the runtime registry: no file to measure, so this id proves nothing`);
      } else if (entry.rms <= 0.0005) {
        failures.push(`${entry.assetId} rendered silence (rms ${entry.rms.toFixed(5)}, ${entry.frames} frames)`);
      }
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
