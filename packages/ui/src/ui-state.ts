/**
 * The interface state machine, as data.
 *
 * Screens do not decide when they appear: the runtime asks this table. Keeping
 * the legal transitions in one place is what stops a pause menu opening over the
 * loading screen, and it is testable without a browser.
 */
export type UiScreen = "loading" | "title" | "menu" | "playing" | "paused" | "settings" | "error";

/** Where settings was opened from, so closing it goes back there. */
export type SettingsOrigin = "title" | "menu" | "paused";

export interface UiState {
  readonly screen: UiScreen;
  readonly settingsOrigin: SettingsOrigin | null;
  readonly locale: "ar" | "en";
}

export const initialUiState = (): UiState => ({ screen: "loading", settingsOrigin: null, locale: "ar" });

const ALLOWED: Readonly<Record<UiScreen, readonly UiScreen[]>> = {
  loading: ["title", "error"],
  title: ["menu", "settings", "playing", "error"],
  menu: ["title", "playing", "settings"],
  playing: ["paused", "title"],
  paused: ["playing", "settings", "title"],
  settings: ["title", "menu", "paused"],
  error: ["loading"],
};

/**
 * Which screens dim the world behind themselves.
 *
 * It is a rule rather than a line in the renderer because the scrim is a layer
 * with an owner: whoever appends it has to take it away. The renderer appends one
 * for these screens and owns every layer it appends; a screen that is not here
 * must leave nothing behind it, and the capture asserts that on the frame.
 */
export const screenHasScrim = (screen: UiScreen): boolean =>
  screen === "menu" || screen === "paused" || screen === "settings";

export const canTransition = (from: UiScreen, to: UiScreen): boolean => ALLOWED[from].includes(to);

export type UiEvent =
  | { readonly type: "booted" }
  | { readonly type: "failed" }
  | { readonly type: "openMenu" }
  | { readonly type: "closeMenu" }
  | { readonly type: "start" }
  | { readonly type: "pause" }
  | { readonly type: "resume" }
  | { readonly type: "openSettings" }
  | { readonly type: "closeSettings" }
  | { readonly type: "toTitle" }
  | { readonly type: "setLocale"; readonly locale: "ar" | "en" };

/**
 * Applies one event. A transition that is not legal leaves the state untouched
 * rather than throwing: an input that arrives one frame early must not take the
 * interface down.
 */
export const reduceUiState = (state: UiState, event: UiEvent): UiState => {
  const go = (to: UiScreen, extra: Partial<UiState> = {}): UiState =>
    canTransition(state.screen, to) ? { ...state, ...extra, screen: to } : state;

  switch (event.type) {
    case "booted":
      return go("title");
    case "failed":
      return go("error");
    case "openMenu":
      return go("menu");
    case "closeMenu":
      return go("title");
    case "start":
      return go("playing");
    case "pause":
      return go("paused");
    case "resume":
      return go("playing");
    case "openSettings": {
      const origin: SettingsOrigin | null =
        state.screen === "title" || state.screen === "menu" || state.screen === "paused" ? state.screen : null;
      if (origin === null) return state;
      return { ...state, screen: "settings", settingsOrigin: origin };
    }
    case "closeSettings": {
      const origin = state.settingsOrigin ?? "title";
      if (state.screen !== "settings") return state;
      return { ...state, screen: origin, settingsOrigin: null };
    }
    case "toTitle":
      return go("title");
    case "setLocale":
      return { ...state, locale: event.locale };
    default:
      return state;
  }
};
