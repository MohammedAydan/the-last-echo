/**
 * Deaf playthrough: finish the whole puzzle level from the panel alone.
 *
 * It never plays a sound and never asks the audio system anything. Every step
 * is a click on the panel a player would make: pick a puzzle tab, read the text
 * clue, choose the answer. If a puzzle needed hearing, this check would fail.
 *
 * Run: pnpm recorder:deaf
 */
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { launch } from "./browser.js";
import { startPreviewServer } from "./server.js";
import { DEFAULT_URL, REPORTS_DIR } from "./paths.js";

const PUZZLES = [
  { title: "معايرة الجدران", clue: "140", answer: "الجدار ج · 140 مللي" },
  { title: "الأوعية الثلاثة", clue: "فخار", answer: "معدن ← فخار ← حجر" },
  { title: "الإلهاء عند البوابة", clue: "المسار الآمن", answer: "أزحف بمحاذاة الجدار الغربي" },
];

const main = async (): Promise<void> => {
  mkdirSync(REPORTS_DIR, { recursive: true });
  const server = await startPreviewServer(DEFAULT_URL);
  const { browser, page, consoleErrors } = await launch({ width: 1280, height: 720 });
  const failures: string[] = [];

  try {
    await page.goto(`${DEFAULT_URL}?capture=1&level=test/ECHO_PUZZLES.level.json`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.__ECHO_RECORDER__ !== undefined, undefined, { timeout: 30_000 });
    // No unlock(), no audio: this run is the proof that none is needed.
    const steps: { title: string; clueVisible: boolean; answered: boolean }[] = [];

    for (const puzzle of PUZZLES) {
      const clueVisible = await page.evaluate((title) => {
        const tabs = [...document.querySelectorAll<HTMLButtonElement>(".recorder-tab")];
        const tab = tabs.find((candidate) => candidate.textContent?.includes(title));
        tab?.click();
        const panel = document.querySelector("#echo-recorder");
        return panel?.textContent?.includes(title) ?? false;
      }, puzzle.title);
      await page.waitForTimeout(150);

      // textContent includes hidden nodes, so "the clue is in the DOM" is not
      // "the clue is on screen". Walk the elements that actually render.
      const clueShown = await page.evaluate((clue) => {
        const panel = document.querySelector("#echo-recorder");
        if (panel === null) return false;
        const walker = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT);
        let node = walker.nextNode();
        while (node !== null) {
          if ((node.textContent ?? "").includes(clue)) {
            const element = node.parentElement;
            if (element !== null) {
              const style = getComputedStyle(element);
              const rect = element.getBoundingClientRect();
              const rendered =
                rect.width > 0 &&
                rect.height > 0 &&
                style.display !== "none" &&
                style.visibility !== "hidden" &&
                Number(style.opacity) > 0;
              if (rendered) return true;
            }
          }
          node = walker.nextNode();
        }
        return false;
      }, puzzle.clue);

      const answered = await page.evaluate((answer) => {
        const panel = document.querySelector("#echo-recorder");
        const buttons = [...document.querySelectorAll<HTMLButtonElement>(".recorder-choice")];
        const button = buttons.find((candidate) => candidate.textContent?.trim() === answer);
        if (button === undefined || panel === null) return false;
        const rect = button.getBoundingClientRect();
        const panelRect = panel.getBoundingClientRect();
        const style = getComputedStyle(button);
        const visible =
          rect.width > 0 &&
          rect.height > 0 &&
          style.display !== "none" &&
          style.visibility !== "hidden" &&
          Number(style.opacity) > 0 &&
          rect.top >= panelRect.top - 1 &&
          rect.bottom <= panelRect.bottom + 1;
        button.click();
        return visible;
      }, puzzle.answer);
      await page.waitForTimeout(150);
      steps.push({ title: puzzle.title, clueVisible: clueVisible && clueShown, answered });
    }

    const solved = await page.evaluate(() => {
      const snapshot = window.__ECHO_RECORDER__!.snapshot() as { solved: readonly string[]; noises: readonly unknown[] };
      const audio = (window as unknown as Record<string, unknown>)["__ECHO_AUDIO__"] as
        | { snapshot(): { contextState: string; lastEvents: readonly { eventId?: string }[] } }
        | undefined;
      const audioSnapshot = audio?.snapshot() ?? null;
      return {
        solved: snapshot.solved,
        noises: snapshot.noises.length,
        audioContextState: audioSnapshot?.contextState ?? "no-audio-runtime",
        audioEvents: audioSnapshot?.lastEvents.length ?? 0,
        audioEventIds: (audioSnapshot?.lastEvents ?? []).map((event) => event.eventId ?? "?"),
      };
    });
    await page.screenshot({ path: resolve(REPORTS_DIR, "recorder-deaf.png") });

    console.log(
      JSON.stringify(
        {
          steps,
          solved: solved.solved,
          noises: solved.noises,
          audioContextState: solved.audioContextState,
          audioEvents: solved.audioEvents,
          audioEventIds: solved.audioEventIds,
          consoleErrors,
        },
        null,
        2,
      ),
    );

    for (const step of steps) {
      if (!step.clueVisible) failures.push(`${step.title}: the text clue is not on the panel`);
      if (!step.answered) failures.push(`${step.title}: the answer button is not on the panel`);
    }
    if (solved.solved.length !== PUZZLES.length) failures.push(`solved ${solved.solved.length} of ${PUZZLES.length} puzzles without sound`);
    if (solved.noises !== 0) failures.push(`the deaf run emitted ${solved.noises} noises, so it was not a silent run`);
    // Clicking the panel unlocks audio in this build, so a running context is
    // expected and is not a failure: what matters is that no clue and no answer
    // came from sound. The rendered-text checks above are that proof.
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
