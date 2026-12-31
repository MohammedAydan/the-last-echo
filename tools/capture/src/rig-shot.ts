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

const argument = (name: string, fallback: string): string => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] !== undefined ? (process.argv[index + 1] as string) : fallback;
};
const width = Number(argument("width", "640"));
const height = Number(argument("height", "360"));
const level = argument("level", "test/TEST_COURSE.level.json");

mkdirSync(REPORTS_DIR, { recursive: true });
const t0 = Date.now();
const server = await startPreviewServer(DEFAULT_URL);
void server;
const { browser, page } = await launch({ width, height });
try {
  await page.goto(`${DEFAULT_URL}?capture=1&level=${level}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => (window as any).__ECHO_APP__?.state === "ready", undefined, { timeout: 100_000 });
  await page.waitForFunction(() => (window as any).__ECHO_PLAYER__ !== undefined, undefined, { timeout: 30_000 });
  await page.waitForTimeout(250);
  // The recorder panel is HUD, not the figure.
  await page.evaluate(`(() => { for (const panel of Array.from(document.querySelectorAll('.recorder-panel'))) panel.style.display = 'none'; })()`);

  const shot = async (name: string, setup: string): Promise<void> => {
    await page.evaluate(setup);
    await page.waitForTimeout(350);
    const path = `${REPORTS_DIR}/rig-${name}.png`;
    console.log(`elapsed ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    await page.screenshot({ path });
    console.log("wrote", path);
  };

  // Third person, walking: the figure from behind on the ground it stands on.
  if (argument("only", "") !== "2") await shot(
    "03-third-walking",
    `(() => { const p = window.__ECHO_PLAYER__; p.setMode('third'); p.setView([0, 0, 6], 0, -6); p.setInput({ forward: true, jog: false }); })()`,
  );

  if (argument("only", "") === "2") {
    await shot(
      "01-first-person",
      `(() => { const p = window.__ECHO_PLAYER__; p.setMode('first'); p.setView([0, 0, 6], 0, -12); })()`,
    );
    console.log("single shot done");
  } else if (argument("only", "") !== "") { console.log("single shot done"); } else {
  // Third person, tilted up, so the figure is against the sky rather than against
  // a black hillside where a dark body cannot be told from the ground.
  await shot(
    "04-third-against-sky",
    `(() => { const p = window.__ECHO_PLAYER__; p.setInput(null); p.setMode('third'); p.setView([0, 0, 6], 0, -22); })()`,
  );

  // Third person, standing, closer: the figure at rest.
  await shot(
    "02-third-idle",
    `(() => { const p = window.__ECHO_PLAYER__; p.setInput(null); p.setMode('third'); p.setView([0, 0, 6], 180, -4); })()`,
  );

  // First person: the arms, from the eyes.
  await shot(
    "01-first-person",
    `(() => { const p = window.__ECHO_PLAYER__; p.setMode('first'); p.setView([0, 0, 6], 0, -12); })()`,
  );

  }
  const state = await page.evaluate(`(() => { const app = window.__ECHO_ENGINE__; const rig = app.root.findByName('player-rig'); const out = []; const walk = (e, d) => { if (d > 2) return; out.push(e.name + (e.enabled ? '' : ' (off)')); for (const c of e.children) walk(c, d + 1); }; if (rig) walk(rig, 0); return out.join(' / '); })()`);
  console.log("rig tree:", state);
} finally {
  await browser.close();
}
