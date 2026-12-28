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
  await page.evaluate("(function(){window.__ECHO_PLAYER__.setView([-120,11,42], -68.8, -4.2);})()");
  await page.waitForTimeout(600);
  const box = await page.evaluate(`(function(){
    var g=window.__ECHO_ENGINE__.root.findByName('ground'); var out={total:0,mud:0,minx:1e9,maxx:-1e9,minz:1e9,maxz:-1e9};
    g.children.forEach(function(c){ out.total++; if(c.name.indexOf('-mud')>0){ out.mud++;
      var p=c.getPosition(); out.minx=Math.min(out.minx,p.x); out.maxx=Math.max(out.maxx,p.x);
      out.minz=Math.min(out.minz,p.z); out.maxz=Math.max(out.maxz,p.z);} });
    return JSON.stringify(out); })()`);
  console.log('mud bounds', box);
  await page.evaluate("(function(){var e=window.__ECHO_ENGINE__;e.root.find(function(x){if(x.light&&x.light.type==='directional')x.light.castShadows=false;return false;});})()");
  await page.waitForTimeout(700);
  await page.screenshot({ path: "/tmp/tle/reports/k2-noshadow.png" });
  console.log("ok");
} finally { await browser.close(); server.stop(); }
