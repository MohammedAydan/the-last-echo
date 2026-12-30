import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { launch } from "./browser.js";
import { startPreviewServer } from "./server.js";
import { DEFAULT_URL, REPORTS_DIR } from "./paths.js";
const main = async (): Promise<void> => {
  mkdirSync(REPORTS_DIR, { recursive: true });
  const server = await startPreviewServer(DEFAULT_URL);
  const { browser, page, consoleErrors } = await launch({ width: 640, height: 360 });
  const out: Record<string, unknown> = { consoleErrors };
  try {
    const started = Date.now();
    await page.goto(`${DEFAULT_URL}?capture=1`, { waitUntil: "domcontentloaded" });
    let state = "unknown";
    while (Date.now() - started < 105_000) {
      state = await page.evaluate(() => window.__ECHO_APP__?.state ?? "missing").catch(() => "crashed");
      if (state !== "booting" && state !== "unknown" && state !== "missing") break;
      await page.waitForTimeout(400);
    }
    out.boot = { state, ms: Date.now() - started, level: await page.evaluate(() => window.__ECHO_APP__?.levelId ?? null).catch(() => null), entities: await page.evaluate(() => window.__ECHO_APP__?.entityCount ?? null).catch(() => null) };
    if (state === "ready") {
      await page.waitForFunction(() => window.__ECHO_PLAYER__ !== undefined, undefined, { timeout: 15_000 });
      out.spawn = await page.evaluate(() => {
        const p = window.__ECHO_PLAYER__!;
        const s = p.snapshot();
        const g = p.groundAt?.(s.position[0], s.position[2]);
        return { position: s.position.map((v: number) => Number(v.toFixed(2))), eye: Number(s.eye[1].toFixed(2)), ground: g === undefined ? null : Number(g.toFixed(2)), footAboveGround: g === undefined ? null : Number((s.position[1] - g).toFixed(3)) };
      });
      out.stairGround = await page.evaluate(() => {
        const p = window.__ECHO_PLAYER__!;
        const rows: unknown[] = [];
        for (let x = 1.0; x <= 6.01; x += 0.25) {
          const g = p.groundAt?.(x, 4.6);
          rows.push([Number(x.toFixed(2)), g === undefined ? null : Number(g.toFixed(2))]);
        }
        return rows;
      });
      await page.screenshot({ path: resolve(REPORTS_DIR, "giza-boot.png") });
    }
    console.log(JSON.stringify(out, null, 2));
  } finally {
    await browser.close();
    server.stop();
  }
};
await main();
