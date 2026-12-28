import { launch } from "./tools/capture/src/browser.js";
import { startPreviewServer } from "./tools/capture/src/server.js";
import { DEFAULT_URL } from "./tools/capture/src/paths.js";
const server = await startPreviewServer(DEFAULT_URL);
const { browser, page } = await launch({ width: 1429, height: 804 });
try {
  await page.goto(`${DEFAULT_URL}?capture=1`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.__ECHO_APP__?.state === "ready", undefined, { timeout: 90_000 });
  await page.waitForTimeout(2000);
  await page.evaluate("(function(){for (var p of document.querySelectorAll('.recorder-panel')) p.style.display='none';})()");
  await page.evaluate("(function(){window.__ECHO_PLAYER__.setView([-120,11,42], 180+58, 0);})()");
  await page.waitForTimeout(700);
  await page.screenshot({ path: "/tmp/tle/reports/d-both.png" });
  await page.evaluate("(function(){window.__ECHO_ENGINE__.scene.skybox=null;})()");
  await page.waitForTimeout(600);
  await page.screenshot({ path: "/tmp/tle/reports/d-nosky.png" });
  await page.evaluate("(function(){var e=window.__ECHO_ENGINE__;e.scene.fog.type='none';})()");
  await page.waitForTimeout(600);
  await page.screenshot({ path: "/tmp/tle/reports/d-nosky-nofog.png" });
  console.log("ok");
} finally { await browser.close(); server.stop(); }
