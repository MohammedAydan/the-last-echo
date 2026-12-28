import { launch } from "./tools/capture/src/browser.js";
import { startPreviewServer } from "./tools/capture/src/server.js";
import { DEFAULT_URL } from "./tools/capture/src/paths.js";
const server = await startPreviewServer(DEFAULT_URL);
const { browser, page } = await launch({ width: 900, height: 600 });
try {
  const t0 = Date.now();
  await page.goto(`${DEFAULT_URL}?capture=1`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.__ECHO_APP__?.state === "ready", undefined, { timeout: 180_000 });
  const tReady = Date.now() - t0;
  const res = await page.evaluate(`(function(){
    var out = performance.getEntriesByType('resource').map(function(e){
      return { n: e.name.split('/').slice(-2).join('/'), s: e.decodedBodySize || e.transferSize || 0, d: Math.round(e.duration) };
    }).filter(function(e){ return e.s > 0; });
    out.sort(function(a,b){ return b.s - a.s; });
    var total = out.reduce(function(a,e){ return a + e.s; }, 0);
    return JSON.stringify({ total: total, count: out.length, top: out.slice(0, 12) });
  })()`);
  console.log("ready in ms:", tReady);
  console.log(res);
} finally { await browser.close(); server.stop(); }
