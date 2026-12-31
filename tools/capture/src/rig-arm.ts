/**
 * How close the third-person camera gets, and whether that depends on the spot.
 *
 * Reads the camera's real distance for a list of asked distances in one pass, then
 * repeats at several positions so "the camera is too close at the spawn" can be
 * told apart from "the camera is too close everywhere".
 */
import { launch } from "./browser.js";
import { startPreviewServer } from "./server.js";
import { DEFAULT_URL } from "./paths.js";

const server = await startPreviewServer(DEFAULT_URL);
void server;
const { browser, page } = await launch({ width: 320, height: 180 });
const started = Date.now();
try {
  await page.goto(`${DEFAULT_URL}?capture=1&level=test/TEST_COURSE.level.json`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => (window as any).__ECHO_APP__?.state === "ready", undefined, { timeout: 110_000 });
  await page.evaluate(`(() => { const p = window.__ECHO_PLAYER__; p.setMode('third'); p.setView([0,0,6], 0, -6); p.setInput(null); })()`);

  // Ten positions, default distance: every one has to keep the camera at least
  // 1.2 m away and out of geometry.
  for (const [x, z] of [[0, 6], [8, 6], [-8, 6], [0, 18], [0, -6], [4, 2], [-4, 2], [12, 12], [-12, 12], [0, 30]] as [number, number][]) {
    const at = await page.evaluate(`(() => {
      const p = window.__ECHO_PLAYER__;
      p.setCameraDistance(3.1);
      // Feet on the ground, not at y=0: three of the last ten points were below
      // the terrain and the camera correctly refused to sit in the rock.
      p.setView([${x}, p.groundHeight(${x}, ${z}), ${z}], 0, -6);
      const r = p.cameraReport();
      return JSON.stringify({ x: ${x}, z: ${z}, asked: r.asked, actual: Number(r.actual.toFixed(3)), inside: r.insideGeometry, clearance: Number(r.groundClearance.toFixed(2)), mode: r.mode });
    })()`);
    await page.waitForTimeout(60);
    const settled = await page.evaluate(`JSON.stringify(window.__ECHO_PLAYER__.cameraReport())`);
    console.log("AT:", at, "->", settled);
  }
  console.log(`done at ${((Date.now() - started) / 1000).toFixed(1)}s`);
} catch (error) {
  console.log(`failed at ${((Date.now() - started) / 1000).toFixed(1)}s: ${String(error).slice(0, 140)}`);
} finally {
  await browser.close();
}
