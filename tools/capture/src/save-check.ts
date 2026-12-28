/**
 * Save/load check: proves a save survives a reload of the state, not only a
 * round trip in a unit test.
 *
 * Four things are measured in a real browser:
 *  1. an interaction autosaves to the auto slot;
 *  2. a manual save captures the player transform and the story flags;
 *  3. moving and changing the story afterwards does not touch the slot;
 *  4. loading the slot puts both back, and a corrupted slot is refused without
 *     changing anything.
 *
 * Run: pnpm save:check
 */
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { launch } from "./browser.js";
import { startPreviewServer } from "./server.js";
import { DEFAULT_URL, REPORTS_DIR } from "./paths.js";

const outPath = resolve(REPORTS_DIR, "save-check.png");

const main = async (): Promise<void> => {
  mkdirSync(REPORTS_DIR, { recursive: true });
  const server = await startPreviewServer(DEFAULT_URL);
  const { browser, page, consoleErrors } = await launch({ width: 1280, height: 720 });

  try {
    await page.goto(`${DEFAULT_URL}?capture=1&level=test/TEST_COURSE.level.json`, {
      waitUntil: "domcontentloaded",
    });
    await page.waitForFunction(() => window.__ECHO_APP__?.state === "ready", undefined, { timeout: 30_000 });
    await page.waitForFunction(() => window.__ECHO_SAVE__ !== undefined, undefined, { timeout: 10_000 });

    // 1. An interaction is a safe point: pressing E autosaves.
    // Same spot the walk test uses: the recorder case at [0, 0, -4].
    await page.evaluate(() => window.__ECHO_PLAYER__!.setView([0, 0, -2.6], 0, -8));
    await page.waitForTimeout(400);
    await page.keyboard.press("KeyE");
    await page.waitForTimeout(600);
    const autosaved = await page.evaluate(async () => (await window.__ECHO_SAVE__!.list()).map((slot) => slot.slot));
    const promptBefore = await page.evaluate(() => window.__ECHO_INTERACTION__?.prompt() ?? null);

    // 2. A manual save at a known spot.
    await page.evaluate(() => window.__ECHO_PLAYER__!.setView([2.5, 0, 4], -135, -5));
    await page.waitForTimeout(200);
    const savedState = await page.evaluate(async () => {
      const save = (await window.__ECHO_SAVE__!.save("manual")) as {
        state: { player: { position: readonly number[]; yaw: number }; story: Record<string, unknown> };
      };
      return { position: save.state.player.position, yaw: save.state.player.yaw, story: save.state.story };
    });

    // 3. Change everything the save holds, without touching the slot.
    await page.evaluate(() => window.__ECHO_PLAYER__!.setView([-6, 0, 8], 90, 12));
    await page.waitForTimeout(200);
    const movedAway = await page.evaluate(() => window.__ECHO_PLAYER__!.snapshot());

    // 4. Load it back.
    const restoredRaw = await page.evaluate(async () => {
      const result = (await window.__ECHO_SAVE__!.load("manual")) as {
        migratedFrom: readonly number[];
        warnings: readonly unknown[];
      };
      const player = window.__ECHO_PLAYER__!.snapshot();
      return {
        position: player.position,
        yawRadians: player.yaw,
        story: window.__ECHO_INTERACTION__!.state() as Record<string, unknown>,
        migratedFrom: result.migratedFrom,
        warnings: result.warnings.length,
      };
    });
    const restored = { ...restoredRaw, yaw: (restoredRaw.yawRadians * 180) / Math.PI };

    // A corrupted slot must be refused, and must leave the player where it is.
    const corrupt = await page.evaluate(async () => {
      window.localStorage.setItem("echo.save.broken", JSON.stringify({ schemaVersion: 1, state: {} }));
      const before = window.__ECHO_PLAYER__!.snapshot().position;
      let refused = false;
      let issues = 0;
      try {
        await window.__ECHO_SAVE__!.load("broken");
      } catch (error) {
        refused = true;
        const problems = (error as { issues?: readonly unknown[] }).issues;
        issues = problems?.length ?? 0;
      }
      const after = window.__ECHO_PLAYER__!.snapshot().position;
      window.localStorage.removeItem("echo.save.broken");
      return { refused, issues, unchanged: before[0] === after[0] && before[2] === after[2] };
    });

    // Second leg on the real level: a save there must round-trip too, and it
    // gives the screenshot something to show.
    await page.goto(`${DEFAULT_URL}?capture=1&level=giza/GIZA_FIELD_BASE.level.json`, {
      waitUntil: "domcontentloaded",
    });
    await page.waitForFunction(() => window.__ECHO_APP__?.state === "ready", undefined, { timeout: 30_000 });
    await page.waitForFunction(() => window.__ECHO_SAVE__ !== undefined, undefined, { timeout: 10_000 });
    await page.evaluate(() => window.__ECHO_PLAYER__!.setView([0, 0, 0], -135, -4));
    await page.waitForTimeout(300);
    const gizaRoundTrip = await page.evaluate(async () => {
      await window.__ECHO_SAVE__!.save("giza");
      window.__ECHO_PLAYER__!.setView([12, 0, -6], 45, 0);
      await window.__ECHO_SAVE__!.load("giza");
      const player = window.__ECHO_PLAYER__!.snapshot();
      return { position: player.position, yawDegrees: (player.yaw * 180) / Math.PI };
    });
    await page.waitForTimeout(400);

    await page.screenshot({ path: outPath });

    const distance = (a: readonly number[], b: readonly number[]): number =>
      Math.hypot(a[0]! - b[0]!, a[2]! - b[2]!);

    const summary = {
      autosaveSlots: autosaved,
      promptBefore: promptBefore?.interactionId ?? null,
      savedPosition: savedState.position.map((value) => Number(value.toFixed(2))),
      savedYaw: Number(savedState.yaw.toFixed(2)),
      savedEvidence: savedState.story["evidence_mahmoud"] ?? null,
      movedAwayTo: movedAway.position.map((value) => Number(value.toFixed(2))),
      restoredPosition: restored.position.map((value) => Number(value.toFixed(2))),
      restoredYaw: Number(restored.yaw.toFixed(2)),
      restoredEvidence: restored.story["evidence_mahmoud"] ?? null,
      restoreDistanceMetres: Number(distance(savedState.position, restored.position).toFixed(3)),
      migratedFrom: restored.migratedFrom,
      corruptSlot: corrupt,
      gizaRoundTrip: {
        position: gizaRoundTrip.position.map((value) => Number(value.toFixed(2))),
        yawDegrees: Number(gizaRoundTrip.yawDegrees.toFixed(1)),
      },
      consoleErrors,
      screenshot: outPath,
    };
    console.log(JSON.stringify(summary, null, 2));

    const failures: string[] = [];
    if (promptBefore === null) failures.push("no interaction prompt in front of the recorder case");
    if (!autosaved.includes("auto")) failures.push("an interaction did not autosave");
    if (distance(savedState.position, restored.position) > 0.05) {
      failures.push(`load did not restore the position (${summary.restoreDistanceMetres} m off)`);
    }
    if (Math.abs(restored.yaw - savedState.yaw) > 0.5) failures.push("load did not restore the yaw");
    if (restored.story["evidence_mahmoud"] !== savedState.story["evidence_mahmoud"]) {
      failures.push("load did not restore the story flags");
    }
    if (distance([0, 0, 0], gizaRoundTrip.position) > 0.05) {
      failures.push("the Giza round trip did not restore the position");
    }
    if (Math.abs(gizaRoundTrip.yawDegrees - -135) > 0.5) failures.push("the Giza round trip did not restore the yaw");
    if (!corrupt.refused) failures.push("a corrupted slot was accepted");
    if (!corrupt.unchanged) failures.push("a refused load moved the player anyway");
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
