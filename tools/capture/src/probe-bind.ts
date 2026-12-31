/**
 * Are the animation tracks bound to the skeleton?
 *
 * Run: npx tsx tools/capture/src/probe-bind.ts
 */
import { launch } from "./browser.js";
import { startPreviewServer } from "./server.js";
import { DEFAULT_URL } from "./paths.js";

const server = await startPreviewServer(DEFAULT_URL);
void server;
const { browser, page } = await launch({ width: 240, height: 135 });
try {
  await page.goto(`${DEFAULT_URL}?capture=1&level=test/TEST_COURSE.level.json`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => (window as any).__ECHO_APP__?.state !== "booting", undefined, { timeout: 100_000 });
  await page.waitForTimeout(2500);
  const before = await page.evaluate(`(() => { const r = window.__ECHO_RIG__; const m = r.root.children[0]; const p = m.findByName('pelvis'); return JSON.stringify(p ? p.getLocalRotation().data : null); })()`);
  await page.waitForTimeout(1200);
  const after = await page.evaluate(`(() => { const r = window.__ECHO_RIG__; const m = r.root.children[0]; const p = m.findByName('pelvis'); return JSON.stringify(p ? p.getLocalRotation().data : null); })()`);
  console.log("PELVIS before:", before);
  console.log("PELVIS after: ", after);
  const info = await page.evaluate(`(() => { try {
    const rigApi = window.__ECHO_RIG__;
    const trace = { hasRig: !!rigApi, rigState: rigApi && rigApi.state ? rigApi.state() : null };
    const rig = rigApi ? rigApi.root : null;
    const model = rig && rig.children[0];
    const anim = model && model.anim;
    const layer = anim && anim.baseLayer;
    const stateNames = layer && layer.states ? Object.keys(layer.states) : null;
    const activeName = layer ? layer.activeState : null;
    const state = layer && stateNames && activeName !== null ? layer.states[activeName] : null;
    const track = state ? (state.animations && state.animations[0]) : null;
    const out = { trackName: track && track.name, keys: track ? Object.keys(track) : null };
    const curves = track && (track.curves || track._curves);
    out.curves = curves ? curves.length : null;
    if (curves && curves.length) {
      const paths = curves[0].paths || curves[0]._paths;
      out.firstPaths = paths ? paths.slice(0, 3) : null;
      out.resolves = paths ? paths.slice(0, 3).map((p) => !!(model && model.findByPath(p))) : null;
    }
    out.modelName = model ? model.name : null;
    out.activeState = activeName;
    out.stateCount = stateNames ? stateNames.length : null;
    out.stateKeys = state ? Object.keys(state) : null;
    out.childNames = model ? model.children.map((c) => c.name).slice(0, 6) : null;
    const armature = model && model.findByName('Armature');
    out.armatureChildren = armature ? armature.children.map((c) => c.name).slice(0, 6) : null;
    out.trace = trace;
    const states = layer ? layer.states : null;
    if (states) {
      const first = Array.isArray(states) ? states[0] : states[Object.keys(states)[0]];
      out.firstState = first ? Object.keys(first) : null;
      out.firstStateName = first && first.name;
      out.firstStateAnims = first && first.animations ? first.animations.length : null;
    }
    return JSON.stringify(out);
  } catch (error) { return "ERR " + String(error).slice(0, 240); } })()`);
  console.log("BIND:", info);
} finally {
  await browser.close();
}
