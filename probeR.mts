import { launch } from "./tools/capture/src/browser.js";
import { startPreviewServer } from "./tools/capture/src/server.js";
import { DEFAULT_URL } from "./tools/capture/src/paths.js";
const server = await startPreviewServer(DEFAULT_URL);
const { browser, page } = await launch({ width: 1429, height: 804 });
const shot = async (n: string) => { await page.waitForTimeout(700); await page.screenshot({ path: `/tmp/tle/reports/r-${n}.png` }); };
try {
  await page.goto(`${DEFAULT_URL}?capture=1`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.__ECHO_APP__?.state === "ready", undefined, { timeout: 90_000 });
  await page.waitForTimeout(2000);
  await page.evaluate("(function(){for (var p of document.querySelectorAll('.recorder-panel')) p.style.display='none';})()");
  await page.evaluate("(function(){window.__ECHO_PLAYER__.setView([-120,11,42], 180+58, 0);})()");
  await shot("all");
  await page.evaluate("(function(){var r=window.__ECHO_ENGINE__.root;var n=[];r.forEach(function(e){n.push(e.name);});console.log('NAMES '+n.join(','));var f=r.findByName('far-ground');if(f)f.enabled=false;})()");
  await shot("nofar");
  await page.evaluate("(function(){var r=window.__ECHO_ENGINE__.root;var f=r.findByName('far-ground');if(f)f.enabled=true;var g=r.findByName('ground');if(g)g.enabled=false;})()");
  await shot("noground");
  await page.evaluate("(function(){var r=window.__ECHO_ENGINE__.root;var g=r.findByName('ground');if(g)g.enabled=true;var s=r.findByName('ground-scatter');if(s)s.enabled=false;})()");
  await shot("noscatter");
  console.log("ok");
} finally { await browser.close(); server.stop(); }
