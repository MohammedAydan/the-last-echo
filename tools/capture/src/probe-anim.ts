/**
 * Is the animation graph playing, and are its clips bound to the skeleton?
 *
 * Run: npx tsx tools/capture/src/probe-anim.ts
 */
import { launch } from "./browser.js";
import { startPreviewServer } from "./server.js";
import { DEFAULT_URL } from "./paths.js";

const server = await startPreviewServer(DEFAULT_URL);
void server;
const { browser, page } = await launch({ width: 240, height: 135 });
try {
  page.on("console", (m) => {
    const t = m.text();
    if (/anim|bind|track|clip/i.test(t)) console.log("PAGE:", t.slice(0, 200));
  });
  await page.goto(`${DEFAULT_URL}?capture=1&level=test/TEST_COURSE.level.json`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => (window as any).__ECHO_APP__?.state !== "booting", undefined, { timeout: 100_000 });
  await page.evaluate(`(() => { const p = window.__ECHO_PLAYER__; p.setMode('third'); p.setView([0,0,6], 0, -6); p.setInput({ forward: true }); })()`);
  await page.waitForTimeout(400);
  const info = await page.evaluate(`(() => { try {
    const app = window.__ECHO_ENGINE__;
    const rig = app.root.findByName('player-rig');
    const out = { rigChildren: rig ? rig.children.length : -1, anim: [] };
    const visit = (e) => {
      if (e.anim) {
        const layer = e.anim.baseLayer;
        out.anim.push({
          entity: e.name,
          playing: e.anim.playing,
          activeState: layer && layer.activeState,
          states: layer ? Object.keys(layer.states || {}) : null,
          assigned: layer ? Object.keys(layer.animations || {}) : null,
          layerKeys: layer ? Object.keys(layer) : null,
          speed: e.anim.speed,
          transitions: layer ? (layer.transitions || []).length : null
        });
      }
      for (const c of e.children) visit(c);
    };
    if (rig) visit(rig);
    return JSON.stringify(out);
    } catch (error) { return "ERR " + String(error).slice(0, 200); }
  })()`);
  console.log("ANIM:", info);
} finally {
  await browser.close();
}
