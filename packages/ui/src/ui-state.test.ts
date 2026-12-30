import { describe, expect, it } from "vitest";
import { canTransition, initialUiState, reduceUiState, type UiState } from "./ui-state.js";

const at = (screen: UiState["screen"]): UiState => ({ ...initialUiState(), screen });

describe("the interface state machine", () => {
  it("starts on the loading screen", () => {
    expect(initialUiState().screen).toBe("loading");
  });

  it("goes from loading to the title once the level is ready", () => {
    expect(reduceUiState(at("loading"), { type: "booted" }).screen).toBe("title");
  });

  it("refuses to pause over the loading screen", () => {
    // A menu that can open before there is a game is the bug this table exists
    // to prevent: the state does not move, and it does not throw either.
    const state = reduceUiState(at("loading"), { type: "pause" });
    expect(state.screen).toBe("loading");
  });

  it("remembers where settings was opened from and returns there", () => {
    const fromPause = reduceUiState(at("paused"), { type: "openSettings" });
    expect(fromPause.screen).toBe("settings");
    expect(fromPause.settingsOrigin).toBe("paused");
    expect(reduceUiState(fromPause, { type: "closeSettings" }).screen).toBe("paused");

    const fromTitle = reduceUiState(at("title"), { type: "openSettings" });
    expect(reduceUiState(fromTitle, { type: "closeSettings" }).screen).toBe("title");
  });

  it("does not open settings from a screen that has no settings entry", () => {
    const state = reduceUiState(at("playing"), { type: "openSettings" });
    expect(state.screen).toBe("playing");
    expect(state.settingsOrigin).toBeNull();
  });

  it("resumes to play and pauses back", () => {
    expect(reduceUiState(at("playing"), { type: "pause" }).screen).toBe("paused");
    expect(reduceUiState(at("paused"), { type: "resume" }).screen).toBe("playing");
  });

  it("only allows the transitions the table declares", () => {
    expect(canTransition("loading", "playing")).toBe(false);
    expect(canTransition("title", "playing")).toBe(true);
    expect(canTransition("settings", "playing")).toBe(false);
  });

  it("keeps the locale across a transition", () => {
    const arabic = reduceUiState(initialUiState(), { type: "setLocale", locale: "ar" });
    const english = reduceUiState(arabic, { type: "setLocale", locale: "en" });
    expect(reduceUiState(english, { type: "booted" }).locale).toBe("en");
  });
});
