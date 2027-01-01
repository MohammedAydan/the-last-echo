/**
 * Two frames of the rigged player, placed by hand.
 *
 * `shots:player` aims its poses with offsets authored for Giza, so on the test
 * course they look into a hillside and report black - a pose without its world.
 * This tool puts the player at the spawn, walks it for a moment, and shoots one
 * frame from behind and one from the eyes, so the question "does the figure draw"
 * has a picture with the figure in it.
 *
 * Run: pnpm rig:shots [-- --width 640 --height 360]
 */
import { mkdirSync } from "node:fs";
import { launch } from "./browser.js";
import { startPreviewServer } from "./server.js";
import { DEFAULT_URL, REPORTS_DIR } from "./paths.js";
import { isSettled } from "./settle.js";

const argument = (name: string, fallback: string): string => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] !== undefined ? (process.argv[index + 1] as string) : fallback;
};
const width = Number(argument("width", "640"));
const height = Number(argument("height", "360"));
const level = argument("level", "test/TEST_COURSE.level.json");
// Extra query flags, e.g. `--params shadows=0`. A frame exists to show the figure,
// not to be pretty, so the cheap switches belong to whoever is shooting.
const params = argument("params", "");

mkdirSync(REPORTS_DIR, { recursive: true });
const t0 = Date.now();
const server = await startPreviewServer(DEFAULT_URL);
void server;
const { browser, page } = await launch({ width, height });
try {
  const url = `${DEFAULT_URL}?capture=1&level=${level}${params === "" ? "" : `&${params}`}`;
  const bootStart = Date.now();
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => (window as any).__ECHO_APP__?.state === "ready", undefined, { timeout: 115_000 });
  // Printed because a frame job that takes thirty seconds is a frame job people
  // stop running, and the boot and the screenshot are the two numbers that say
  // which half is expensive.
  console.log(`boot ${((Date.now() - bootStart) / 1000).toFixed(1)}s for ${url}`);
  await page.waitForFunction(() => (window as any).__ECHO_PLAYER__ !== undefined, undefined, { timeout: 30_000 });
  await page.waitForTimeout(250);
  // The recorder panel is HUD, not the figure.
  await page.evaluate(`(() => { for (const panel of Array.from(document.querySelectorAll('.recorder-panel'))) panel.style.display = 'none'; })()`);

  /**
   * Waits for the pose to be the one that was asked for.
   *
   * "The numbers stopped changing" is not a condition an idle loop ever meets, so
   * settling is read off the state graph instead: the state has to be the expected
   * one, its progress has to have advanced past the transition, and two reads
   * 200 ms apart have to show it still advancing. A graph stopped on zero passes
   * the first two and fails the third, which is the case that produced a T-pose
   * frame and looked like a broken rig.
   */
  const settle = async (match: string): Promise<string> => {
    const read = async (): Promise<{ activeState: string | null; progress: number | null } | null> => {
      const raw = String(await page.evaluate(`JSON.stringify(window.__ECHO_RIG__ ? window.__ECHO_RIG__.debug() : null)`));
      return raw === "null" ? null : (JSON.parse(raw) as { activeState: string | null; progress: number | null });
    };
    for (let attempt = 0; attempt < 15; attempt += 1) {
      const first = await read();
      await page.waitForTimeout(200);
      const second = await read();
      if (first === null || second === null) return "no rig";
      const state = second.activeState ?? "";
      if (isSettled(first, second, { match })) {
        return `${state} at ${(second.progress ?? 0).toFixed(2)} after ${attempt + 1} reads`;
      }
    }
    return `never settled on ${match}`;
  };

  const shot = async (name: string, setup: string, match: string): Promise<void> => {
    await page.evaluate(setup);
    console.log(`settle ${name}: ${await settle(match)}`);
    const path = `${REPORTS_DIR}/rig-${name}.png`;
    const shotStart = Date.now();
    await page.screenshot({ path });
    console.log(`wrote ${path} in ${((Date.now() - shotStart) / 1000).toFixed(1)}s (elapsed ${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  };

  // Third person, walking: the figure from behind on the ground it stands on.
  const pairMode = argument("pair", "") === "1";
  if (!pairMode && argument("only", "") !== "2") await shot(
    "03-third-walking",
    `(() => { const p = window.__ECHO_PLAYER__; p.setMode('third'); p.setView([0, 0, 6], 0, -6); p.setInput({ forward: true, jog: false }); })()`,
    "Walk",
  );

  if (pairMode) {
    // Two frames of the walk, one step apart.
    //
    // A pair is the only way to see whether a foot lands where the ground is: one
    // frame shows a pose, and a pose can be right in the air. The step is half the
    // clip's cycle, read off the state graph's own progress rather than from a
    // stopwatch, because the clip plays at the rate the body moves and a fixed wait
    // is a wait for an unknown fraction of a step.
    const readProgress = async (): Promise<number | null> => {
      const raw = String(await page.evaluate(`JSON.stringify(window.__ECHO_RIG__ ? window.__ECHO_RIG__.debug() : null)`));
      if (raw === "null") return null;
      const parsed = JSON.parse(raw) as { progress: number | null };
      return parsed.progress;
    };
    await page.evaluate(`(() => { const p = window.__ECHO_PLAYER__; p.setMode('third'); p.setView([0, 0, 6], 0, -6); p.setInput({ forward: true, jog: false }); })()`);
    console.log(`settle walk-pair: ${await settle("Walk")}`);
    // Read the progress after the screenshot, not before it: a screenshot on this
    // renderer takes a frame or two, and the number that belongs to the picture is
    // the one the picture was drawn at.
    const a = `${REPORTS_DIR}/rig-05-walk-step-a.png`;
    await page.screenshot({ path: a });
    const first = await readProgress();
    console.log(`wrote ${a} at progress ${first === null ? "unknown" : first.toFixed(3)}`);
    const target = first === null ? null : (first + 0.5) % 1;
    let reached = false;
    for (let attempt = 0; attempt < 120 && target !== null; attempt += 1) {
      const now = await readProgress();
      if (now !== null && Math.abs(now - target) < 0.03) {
        reached = true;
        break;
      }
      await page.waitForTimeout(50);
    }
    console.log(`step: from ${first?.toFixed(3) ?? "?"} to ${target?.toFixed(3) ?? "?"} reached=${String(reached)}`);
    const b = `${REPORTS_DIR}/rig-06-walk-step-b.png`;
    await page.screenshot({ path: b });
    const second = await readProgress();
    console.log(`wrote ${b} at progress ${second?.toFixed(3) ?? "unknown"}`);
    // The gap, measured rather than intended: a pair that is not one step apart is
    // not a pair, and the log is where that is visible instead of the picture.
    if (first !== null && second !== null) {
      const gap = (second - first + 1) % 1;
      console.log(`pair gap: ${gap.toFixed(3)} of a cycle (${(gap * 2).toFixed(2)} steps)`);
    } else {
      console.log("pair gap: unknown");
    }
    console.log("pair done");
  } else if (argument("only", "") === "2") {
    await shot(
      "01-first-person",
      `(() => { const p = window.__ECHO_PLAYER__; p.setMode('first'); p.setView([0, 0, 6], 0, -12); })()`,
      "Idle",
    );
    console.log("single shot done");
  } else if (argument("only", "") !== "") { console.log("single shot done"); } else {
  // Third person, tilted up, so the figure is against the sky rather than against
  // a black hillside where a dark body cannot be told from the ground.
  await shot(
    "04-third-against-sky",
    `(() => { const p = window.__ECHO_PLAYER__; p.setInput(null); p.setMode('third'); p.setView([0, 0, 6], 0, -22); })()`,
    "Idle",
  );

  // Third person, standing, closer: the figure at rest.
  await shot(
    "02-third-idle",
    `(() => { const p = window.__ECHO_PLAYER__; p.setInput(null); p.setMode('third'); p.setView([0, 0, 6], 180, -4); })()`,
    "Idle",
  );

  // First person: the arms, from the eyes.
  await shot(
    "01-first-person",
    `(() => { const p = window.__ECHO_PLAYER__; p.setMode('first'); p.setView([0, 0, 6], 0, -12); })()`,
    "Idle",
  );

  }
  const state = await page.evaluate(`(() => { const app = window.__ECHO_ENGINE__; const rig = app.root.findByName('player-rig'); const out = []; const walk = (e, d) => { if (d > 2) return; out.push(e.name + (e.enabled ? '' : ' (off)')); for (const c of e.children) walk(c, d + 1); }; if (rig) walk(rig, 0); return out.join(' / '); })()`);
  console.log("rig tree:", state);
} finally {
  await browser.close();
  // The preview server keeps the event loop alive, so the process outlives its work:
  // this tool printed "pair done" and then sat there until the job's forty-five
  // minute timeout cancelled it, and the frames it had written were never uploaded.
  server.stop();
  process.exit(0);
}
