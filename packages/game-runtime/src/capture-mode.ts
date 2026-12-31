/**
 * Whether this page is a capture, and whether it was told to skip the title.
 *
 * The capture start exists because a check that photographs the game cannot
 * press a key. The Windows smoke sent Enter to a window whose focus stayed
 * elsewhere, and the frame it took was the title screen twenty-three times in a
 * row: 0.0% of 21888 sampled pixels differed. A check cannot tell "the game did
 * not start" from "the key never arrived", so the app is given a way to say
 * "start" that does not depend on a keyboard.
 *
 * It is only honoured inside capture mode. A normal launch has no `capture`
 * parameter and no host flag, so a player cannot skip the title by accident and
 * the smoke that tests the title screen keeps testing it.
 */
export interface CaptureMode {
  /** Capture mode: the interface is driven explicitly, not by a person. */
  readonly capture: boolean;
  /** Start in the game instead of on the title screen. */
  readonly start: boolean;
}

export const captureMode = (
  params: { has(name: string): boolean; get(name: string): string | null },
  /** The host's own flag, set before the page loads (`--capture-start`). */
  hostSaysStart = false,
): CaptureMode => {
  const capture = hostSaysStart || params.has("capture");
  const start = capture && (hostSaysStart || params.get("start") === "1");
  return { capture, start };
};
