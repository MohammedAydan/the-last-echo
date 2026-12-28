import { launch } from "./tools/capture/src/browser.js";
import { startPreviewServer } from "./tools/capture/src/server.js";
import { DEFAULT_URL } from "./tools/capture/src/paths.js";
const server = await startPreviewServer(DEFAULT_URL);
const { browser, page } = await launch({ width: 1429, height: 804 });
const hide = (kind: string) => `(function(){
  var g=window.__ECHO_ENGINE__.root.findByName('ground'); var n=0;
  g.children.forEach(function(c){ if(c.name.indexOf('-' + '${kind}')>0){ c.enabled=false; n++; } });
  return 'hid ${kind} ' + n; })()`;
const show = `(function(){ var g=window.__ECHO_ENGINE__.root.findByName('ground');
  g.children.forEach(function(c){ c.enabled=true; }); return 'all on'; })()`;
try {
  await page.goto(`${DEFAULT_URL}?capture=1`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.__ECHO_APP__?.state === "ready", undefined, { timeout: 90_000 });
  await page.waitForTimeout(2000);
  await page.evaluate("(function(){for (var p of document.querySelectorAll('.recorder-panel')) p.style.display='none';})()");
  await page.evaluate("(function(){window.__ECHO_PLAYER__.setView([-120,11,42], -68.8, -4.2);})()");
  await page.waitForTimeout(700);
  await page.screenshot({ path: "/tmp/tle/reports/k-all.png" });
  for (const k of ["mud", "gravel", "dust"]) {
    console.log(await page.evaluate(show));
    console.log(await page.evaluate(hide(k)));
    await page.waitForTimeout(600);
    await page.screenshot({ path: `/tmp/tle/reports/k-no-${k}.png` });
  }
  console.log("ok");
} finally { await browser.close(); server.stop(); }
