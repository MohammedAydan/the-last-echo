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
const { browser, page } = await launch({ width: 320, height: 180 });
const started = Date.now();
try {
  page.on("console", (message) => {
    const text = message.text();
    if (/player rig|character asset/i.test(text)) console.log("PAGE:", text.slice(0, 220));
  });
  await page.goto(`${DEFAULT_URL}?capture=1&level=test/TEST_COURSE.level.json`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => (window as any).__ECHO_APP__?.state !== "booting", undefined, { timeout: 114_000 });
  // The boot now waits for the rig, so `ready` already means the body is in the
  // world; a second is enough to let a frame draw it.
  await page.waitForTimeout(300);
  // Third person and walking: in first person the body is hidden, and a hidden
  // entity's animation does not tick - which is how a working rig can measure as
  // "the skeleton never moves".
  await page.evaluate(`(() => { for (const panel of Array.from(document.querySelectorAll('.recorder-panel'))) panel.style.display = 'none'; const p = window.__ECHO_PLAYER__; p.setMode('third'); p.setView([0,1.4,3.6], 0, -3.6); p.setInput({ forward: true }); })()`);
  await page.waitForTimeout(500);
  const first = await page.evaluate(`JSON.stringify(window.__ECHO_RIG__ ? window.__ECHO_RIG__.debug() : "no rig")`);
  await page.waitForTimeout(500);
  const second = await page.evaluate(`JSON.stringify(window.__ECHO_RIG__ ? window.__ECHO_RIG__.debug() : "no rig")`);
  console.log("DEBUG1:", first);
  console.log("DEBUG2:", second);
  const direct = await page.evaluate(`JSON.stringify(window.__ECHO_RIG__ ? window.__ECHO_RIG__.tryDirect() : "no rig")`);
  await page.waitForTimeout(700);
  const afterDirect = await page.evaluate(`JSON.stringify(window.__ECHO_RIG__ ? window.__ECHO_RIG__.debug().pelvisRotation : null)`);
  console.log("DIRECT:", direct);
  console.log("AFTER DIRECT:", afterDirect);
  const audit = await page.evaluate(`JSON.stringify(window.__ECHO_RIG__ ? window.__ECHO_RIG__.skinAudit() : "no rig")`);
  console.log("AUDIT:", audit);
  const bone = await page.evaluate(`JSON.stringify(window.__ECHO_RIG__ ? window.__ECHO_RIG__.boneTest() : "no rig")`);
  console.log("BONE:", bone);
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
