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
  await page.waitForTimeout(600);
  const info = await page.evaluate(`(function(){
    var e=window.__ECHO_ENGINE__, out=[];
    e.root.find(function(x){ if(x.light && x.light.type==='directional'){ x.light.castShadows=false; } return false; });
    e.root.find(function(x){ if(x.render && x.render.meshInstances){ for(var m of x.render.meshInstances){ if(m.material && m.material.emissive){ } } } return false; });
    return 'lights off';
  })()`);
  console.log(info);
  await page.waitForTimeout(800);
  await page.screenshot({ path: "/tmp/tle/reports/r-noshadow.png" });
  console.log("ok");
} finally { await browser.close(); server.stop(); }
