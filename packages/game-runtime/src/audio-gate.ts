/**
 * The audio gate: one gesture turns the sound on, and the player is told so.
 *
 * A browser will not start an AudioContext until the page has seen a gesture,
 * and it does not have to be a click: a keypress counts. Games get this wrong by
 * waiting for a click on the canvas, which leaves anyone who starts playing with
 * the keyboard in silence while every asset sits loaded and every bed waits.
 *
 * So: any of the four gestures unlocks, and a quiet line in the corner says why
 * nothing is heard until one arrives.
 */
import type { Application } from "playcanvas";
import type { AudioRuntime } from "./audio-runtime.js";

/** Gestures that a browser accepts as user activation. */
export const AUDIO_GESTURES = ["keydown", "pointerdown", "touchstart", "click"] as const;

export interface AudioGate {
  readonly element: HTMLElement;
  /** How many gestures have tried to unlock, so a check can prove a keypress counts. */
  readonly unlocks: () => number;
  /** Shows or hides the line to match the context's real state. */
  update(): void;
  dispose(): void;
}

export interface AudioGateOptions {
  readonly app: Application;
  readonly audio: AudioRuntime;
  readonly document: Document;
}

export const installAudioGate = ({ app, audio, document }: AudioGateOptions): AudioGate => {
  const element = document.createElement("div");
  element.id = "echo-audio-gate";
  element.setAttribute("role", "status");
  element.setAttribute("aria-live", "polite");
  element.textContent = "الصوت مقفول · اضغط أي زرار";
  document.body.appendChild(element);

  let unlocks = 0;
  const unlock = (): void => {
    unlocks += 1;
    void audio.unlock();
  };
  for (const gesture of AUDIO_GESTURES) {
    window.addEventListener(gesture, unlock, { capture: true, passive: true });
  }

  let hidden = false;
  const update = (): void => {
    const running = audio.snapshot().contextState === "running";
    if (running === hidden) return;
    hidden = running;
    element.classList.toggle("is-hidden", running);
    element.setAttribute("aria-hidden", running ? "true" : "false");
  };
  const tick = (): void => {
    update();
  };
  app.on("update", tick);
  update();

  return {
    element,
    unlocks: () => unlocks,
    update,
    dispose: () => {
      for (const gesture of AUDIO_GESTURES) {
        window.removeEventListener(gesture, unlock, { capture: true });
      }
      app.off("update", tick);
      element.remove();
    },
  };
};
