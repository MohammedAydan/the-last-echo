/**
 * Headless walk test: proves the player controller runs in the browser, not
 * only in unit tests.
 *
 * It loads the test course, holds W, and checks three things a screenshot
 * cannot: the camera moved, the wall stopped it, and crouching lowered the eye.
 *
 * Run: pnpm walk
 */
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { launch } from "./browser.js";
import { startPreviewServer } from "./server.js";
import { DEFAULT_URL, REPORTS_DIR } from "./paths.js";

const url = DEFAULT_URL;
const outPath = resolve(REPORTS_DIR, "walk.png");

const main = async (): Promise<void> => {
  mkdirSync(REPORTS_DIR, { recursive: true });
  const server = await startPreviewServer(url);
  const { browser, page, consoleErrors } = await launch({ width: 1280, height: 720 });

  try {
    await page.goto(`${url}?capture=1&level=test/TEST_COURSE.level.json`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.__ECHO_APP__?.state === "ready", undefined, { timeout: 30_000 });
    await page.waitForFunction(() => window.__ECHO_PLAYER__ !== undefined, undefined, { timeout: 10_000 });

    const start = await page.evaluate(() => window.__ECHO_PLAYER__!.snapshot());

    await page.keyboard.down("KeyW");
    await page.waitForTimeout(3000);
    await page.keyboard.up("KeyW");
    await page.waitForTimeout(200);

    const afterWalk = await page.evaluate(() => window.__ECHO_PLAYER__!.snapshot());

    await page.keyboard.down("KeyC");
    await page.waitForTimeout(700);
    const crouched = await page.evaluate(() => window.__ECHO_PLAYER__!.snapshot());
    await page.keyboard.up("KeyC");
    await page.waitForTimeout(500);
    const standing = await page.evaluate(() => window.__ECHO_PLAYER__!.snapshot());

    // Interaction: stand in front of the recorder case and press E.
    await page.evaluate(() => window.__ECHO_PLAYER__!.setView([0, 0, -2.6], 0, -8));
    await page.waitForTimeout(500);
    const promptBefore = await page.evaluate(() => window.__ECHO_INTERACTION__?.prompt() ?? null);
    const evidenceBefore = await page.evaluate(() => window.__ECHO_INTERACTION__?.state()["evidence_mahmoud"] ?? null);
    await page.keyboard.press("KeyE");
    await page.waitForTimeout(400);
    const evidenceAfter = await page.evaluate(() => window.__ECHO_INTERACTION__?.state()["evidence_mahmoud"] ?? null);

    const threatBefore = await page.evaluate(() => window.__ECHO_THREAT__?.snapshot() ?? null);
    await page.evaluate(() => window.__ECHO_THREAT__?.hearNoise("run", 1, [0, 0, 0]));
    await page.waitForTimeout(300);
    const threatAfter = await page.evaluate(() => window.__ECHO_THREAT__?.snapshot() ?? null);

    await page.screenshot({ path: outPath });

    const travelled = Math.hypot(
      afterWalk.position[0] - start.position[0],
      afterWalk.position[2] - start.position[2],
    );
    const wallZ = -7.7;
    const summary = {
      start: start.position.map((value: number) => Number(value.toFixed(2))),
      afterWalk: afterWalk.position.map((value: number) => Number(value.toFixed(2))),
      travelledMetres: Number(travelled.toFixed(2)),
      neverPastWall: afterWalk.position[2] > wallZ,
      wallGap: Number((afterWalk.position[2] - wallZ).toFixed(2)),
      eyeStanding: Number(start.eye[1].toFixed(2)),
      eyeCrouched: Number(crouched.eye[1].toFixed(2)),
      stanceWhileCrouched: crouched.stance,
      stanceAfterRelease: standing.stance,
      promptShown: promptBefore?.interactionId ?? null,
      evidenceBefore,
      evidenceAfter,
      threatBefore: threatBefore?.awareness ?? null,
      threatAfter: threatAfter?.awareness ?? null,
      threatState: threatAfter?.state ?? null,
      consoleErrors,
      screenshot: outPath,
    };
    console.log(JSON.stringify(summary, null, 2));

    const failures: string[] = [];
    if (travelled < 3) failures.push(`only travelled ${travelled.toFixed(2)} m holding W for 3 s`);
    if (!summary.neverPastWall) failures.push(`walked through the wall to z=${afterWalk.position[2]}`);
    if (crouched.eye[1] >= start.eye[1] - 0.2) failures.push("crouch did not lower the eye");
    if (standing.stance !== "stand") failures.push("did not stand back up");
    if (summary.promptShown !== "inspect_recorder_case") failures.push("no prompt when facing the recorder case");
    if (!(typeof evidenceAfter === "number" && typeof evidenceBefore === "number" && evidenceAfter > evidenceBefore)) {
      failures.push("pressing E did not advance the story state");
    }
    if (!(typeof threatAfter?.awareness === "number" && typeof threatBefore?.awareness === "number" && threatAfter.awareness > threatBefore.awareness)) {
      failures.push("a noise did not raise the Listener's awareness");
    }
    if (consoleErrors.length > 0) failures.push(`console errors: ${consoleErrors.join(" | ")}`);
    if (failures.length > 0) {
      for (const failure of failures) console.error(`FAIL ${failure}`);
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
    server.stop();
  }
};

await main();
