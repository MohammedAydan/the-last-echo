/**
 * Measures the interface's geometry at several window sizes.
 *
 * Not a screenshot: it reports numbers a person can check - overflow, elements
 * outside the viewport, panels whose content is clipped, and elements that
 * overlap - so "what breaks at a small window" is a measurement rather than an
 * opinion.
 */
import { launch } from "./browser.js";
import { startPreviewServer } from "./server.js";
import { DEFAULT_URL } from "./paths.js";

const SIZES: readonly (readonly [number, number])[] = [
  [800, 600],
  [1024, 600],
  [1280, 720],
  [1600, 900],
  [1920, 1080],
  [2560, 1440],
  [3440, 1440],
  [3840, 2160],
];

/**
 * `--check` turns the table into a gate: a layout that overflows, clips or
 * overlaps exits non-zero, so a change to the type scale finds out here rather
 * than in a message from someone who noticed.
 */
const check = process.argv.includes("--check");
let failures = 0;
const SCREENS = ["title", "menu", "paused", "settings", "playing"] as const;

const main = async (): Promise<void> => {
  const server = await startPreviewServer(DEFAULT_URL);
  const { browser, page } = await launch({ width: 1280, height: 720 });
  try {
    const scale = Number(process.argv[process.argv.indexOf("--scale") + 1] ?? "1");
    await page.goto(`${DEFAULT_URL}?capture=1&level=test/TEST_COURSE.level.json`, { waitUntil: "domcontentloaded" });
    await page.evaluate(`(() => { const key = Object.keys(localStorage).find((k) => k.includes("echo")); const raw = key === undefined ? {} : JSON.parse(localStorage.getItem(key) || "{}"); raw.uiScale = ${scale}; localStorage.setItem("echo.ui.settings.v1", JSON.stringify(raw)); })()`);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => (window as unknown as Record<string, any>)["__ECHO_UI__"] !== undefined, undefined, { timeout: 60_000 });
    for (const [w, h] of SIZES) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(250);
      for (const screen of SCREENS) {
        const report = (await page.evaluate(`(() => {
          const ui = window.__ECHO_UI__;
          ui.setScreen(${JSON.stringify(screen)});
          if (${JSON.stringify(screen)} === "playing") {
            for (const p of document.querySelectorAll("#echo-recorder")) p.removeAttribute("hidden");
          }
          const vw = window.innerWidth, vh = window.innerHeight;
          const out = [];
          const doc = document.documentElement;
          if (doc.scrollWidth > vw + 1) out.push("horizontal overflow: " + doc.scrollWidth + " > " + vw);
          if (doc.scrollHeight > vh + 1) out.push("vertical overflow: " + doc.scrollHeight + " > " + vh);
          const interesting = document.querySelectorAll(".e-root *");
          for (const node of interesting) {
            const style = getComputedStyle(node);
            if (style.display === "none" || style.visibility === "hidden") continue;
            const r = node.getBoundingClientRect();
            if (r.width < 1 || r.height < 1) continue;
            if (node.closest(".e-scrim") !== null) continue;
            const name = node.tagName.toLowerCase() + "." + (String(node.className).split(" ")[0] || "-");
            if (r.right > vw + 1) out.push("outside right: " + name + " right=" + Math.round(r.right) + " > " + vw);
            if (r.left < -1) out.push("outside left: " + name + " left=" + Math.round(r.left));
            if (r.bottom > vh + 1) out.push("outside bottom: " + name + " bottom=" + Math.round(r.bottom) + " > " + vh);
            if (node.scrollHeight > node.clientHeight + 2 && (style.overflow === "hidden" || style.overflowY === "hidden")) {
              out.push("clipped content: " + name + " " + node.scrollHeight + " in " + node.clientHeight);
            }
          }
          const corner = document.querySelector(".e-hud__corner");
          const panel = document.querySelector(".e-panel");
          if (corner !== null && panel !== null) {
            const a = corner.getBoundingClientRect(), b = panel.getBoundingClientRect();
            const overlap = !(a.right < b.left || a.left > b.right || a.bottom < b.top || a.top > b.bottom);
            if (overlap) out.push("HUD plate overlaps the panel");
          }
          const rootFont = getComputedStyle(document.querySelector(".e-root")).fontSize;
          return { screen: ${JSON.stringify(screen)}, rootFont, issues: Array.from(new Set(out)) };
        })()`)) as { screen: string; rootFont: string; issues: string[] };
        if (report.issues.length > 0) failures += 1;
        console.log(`${w}x${h} ${report.screen.padEnd(9)} root=${report.rootFont.padEnd(7)} ${report.issues.length === 0 ? "ok" : report.issues.join(" | ")}`);
      }
    }
  } finally {
    await browser.close();
    server.stop();
  }
  if (check && failures > 0) {
    console.error(`${failures} layout problem(s)`);
    process.exitCode = 1;
  }
};
main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
