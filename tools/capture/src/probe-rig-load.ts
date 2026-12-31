/**
 * Does the rigged body load, and how often does it not?
 *
 * One boot per run: the question is a rate, and a rate needs repeated boots of
 * the same build rather than one long session.
 *
 * Run: npx tsx tools/capture/src/probe-rig-load.ts
 */
import { launch } from "./browser.js";
import { startPreviewServer } from "./server.js";
import { DEFAULT_URL } from "./paths.js";

const server = await startPreviewServer(DEFAULT_URL);
void server;
const { browser, page } = await launch({ width: 240, height: 135 });
const started = Date.now();
try {
  await page.goto(`${DEFAULT_URL}?capture=1&level=test/TEST_COURSE.level.json`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => (window as any).__ECHO_APP__?.state !== "booting", undefined, { timeout: 95_000 });
  page.on("console", (message) => {
    const text = message.text();
    if (/character asset|player rig/i.test(text)) console.log("PAGE:", text.slice(0, 160));
  });
  // The boot now waits for the rig, so `ready` already means the body is in the
  // world; a second is enough to let a frame draw it.
  await page.waitForTimeout(1000);
  const result = await page.evaluate(`(() => {
    const app = window.__ECHO_ENGINE__;
    const player = window.__ECHO_PLAYER__;
    const rig = app && app.root.findByName("player-rig");
    const cam = app && app.root.findByName("player-camera");
    return JSON.stringify({
      state: (window.__ECHO_APP__ || {}).state,
      issues: ((window.__ECHO_APP__ || {}).issues || []).map((i) => i.message || i.code),
      rig: player && player.rigState ? player.rigState() : "no api",
      rigChildren: rig ? rig.children.length : -1,
      cameraChildren: cam ? cam.children.length : -1
    });
  })()`);
  console.log(`run at ${((Date.now() - started) / 1000).toFixed(1)}s: ${result}`);
} catch (error) {
  console.log(`run failed at ${((Date.now() - started) / 1000).toFixed(1)}s: ${String(error).slice(0, 140)}`);
} finally {
  await browser.close();
}
