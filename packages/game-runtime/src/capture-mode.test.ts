import { describe, expect, it } from "vitest";
import { captureMode } from "./capture-mode.js";

const params = (query: string) => new URLSearchParams(query);

describe("captureMode", () => {
  it("is off for an ordinary launch", () => {
    expect(captureMode(params(""))).toEqual({ capture: false, start: false });
  });

  it("keeps the title screen in capture mode unless it is asked to start", () => {
    expect(captureMode(params("?capture=1"))).toEqual({ capture: true, start: false });
  });

  it("starts in the game when capture mode is told to", () => {
    expect(captureMode(params("?capture=1&start=1"))).toEqual({ capture: true, start: true });
  });

  it("refuses to skip the title outside capture mode", () => {
    // The whole point: a start flag on its own must do nothing, or a player
    // could reach the game past the title by adding a query string.
    expect(captureMode(params("?start=1"))).toEqual({ capture: false, start: false });
  });

  it("takes the host's flag as capture and start together", () => {
    // `--capture-start` on the installed app: there is no query string there,
    // and the host only sets the flag when it was launched for a capture.
    expect(captureMode(params(""), true)).toEqual({ capture: true, start: true });
  });

  it("does not start when the host flag is off and the query says nothing", () => {
    expect(captureMode(params("?level=test/ECHO_PUZZLES.level.json"), false)).toEqual({ capture: false, start: false });
  });
});
