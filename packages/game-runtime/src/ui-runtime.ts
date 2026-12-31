/**
 * The interface runtime: one root, one state machine, six screens.
 *
 * The UI is a DOM overlay above the canvas rather than PlayCanvas Element
 * components, and that is a deliberate choice: the screens are type-heavy,
 * right-to-left Arabic with mixed Latin, and they need hairline borders,
 * backdrop blur and text that reflows. Element components draw their text into a
 * texture atlas, which cannot hint glyphs at the device's pixel grid, cannot
 * flow a paragraph, and would put every one of these screens through the renderer
 * to gain nothing. The overlay costs no draw calls and never touches the frame
 * budget, which is the one thing the UI must not do.
 */
import {
  createHudScreen,
  createLoadingScreen,
  createMenuScreen,
  createPauseScreen,
  createSettingsScreen,
  createTitleScreen,
  createErrorScreen,
  createScrim,
  directionOf,
  initialUiState,
  installStyles,
  reduceUiState,
  screenHasScrim,
  strings,
  type SettingsScreen,
  type UiScreen,
  type UiStrings,
  type UiSettingsValues,
  type Screen,
  type HudScreen,
  type LoadingScreen,
} from "@echo/ui";
import { bearingDigits } from "./compass.js";

export interface UiSettings extends UiSettingsValues {}

export const DEFAULT_SETTINGS: UiSettings = {
  master: 0.85,
  footsteps: 1,
  music: 0.7,
  sensitivity: 1,
  invertY: false,
  subtitles: true,
  subtitleSize: 1,
  locale: "ar",
  uiScale: 1,
  reduceMotion: false,
  quality: "full",
  crosshair: true,
  compass: true,
  highContrast: false,
};

const STORAGE_KEY = "echo.ui.settings.v1";

export interface UiRuntimeOptions {
  readonly document?: Document;
  readonly build: string;
  readonly onStart: () => void;
  readonly onResume: () => void;
  readonly onPauseChange: (paused: boolean) => void;
  readonly onSettingsChange: (settings: UiSettings) => void;
  readonly onSelectClip: (index: number) => void;
}

export interface UiRuntime {
  readonly state: () => ReturnType<typeof initialUiState>;
  setScreen(screen: UiScreen): void;
  setLoading(step: string, progress: number | null): void;
  readonly hud: HudScreen;
  setLocale(locale: "ar" | "en"): void;
  /** Whether there is a save to continue, asked of the save runtime. */
  setHasSave(hasSave: boolean): void;
  /**
   * Which quality preset the player asked for. The renderer owns what a preset
   * resolves to; the interface only owns the choice, and publishes it rather
   * than reaching into a module it does not own.
   */
  quality(): "full" | "reduced" | "off";
  /**
   * The screen a failed boot lands on, in the player's language. `kind` picks
   * the string; the detail lines are kept as they came, because they are the
   * report and translating a stack trace helps nobody.
   */
  showError(kind: "runtime" | "validation", lines: readonly string[]): void;
  /**
   * The HUD readings, from the runtime's own state. Nothing here is invented:
   * a value the runtime does not have is an empty reading, and an empty reading
   * is not on screen.
   */
  setHud(readings: {
    readonly recorder: string | null;
    readonly bearingDegrees: number | null;
    readonly clipsHeld: number | null;
    readonly clipsCapacity: number | null;
    readonly echoMs: number | null;
    /** Something interactive is within reach, aimed at or not. */
    readonly nearby: boolean;
    /** The reticle is on it. */
    readonly targeting: boolean;
    /** Landmarks for the bearing strip, in bearing degrees. */
    readonly marks: readonly { readonly id: "camp" | "dig"; readonly bearing: number }[];
  }): void;
  settings(): UiSettings;
  dispose(): void;
}

const loadSettings = (doc: Document): UiSettings => {
  try {
    const raw = doc.defaultView?.localStorage.getItem(STORAGE_KEY);
    if (raw === null || raw === undefined) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<UiSettings>;
    // Stored settings are data, and data can be stale or corrupt: a uiScale of
    // 99 scales the interface to nothing readable and a locale of "fr" makes the
    // string table undefined and throws on the next lookup. Every field is
    // checked against the same bounds the controls offer, and anything else
    // falls back to the default.
    const merged = { ...DEFAULT_SETTINGS, ...parsed } as UiSettings;
    const unit = (value: unknown, fallback: number): number =>
      typeof value === "number" && Number.isFinite(value) ? Math.min(1.6, Math.max(0, value)) : fallback;
    const flag = (value: unknown, fallback: boolean): boolean =>
      typeof value === "boolean" ? value : fallback;
    return {
      master: unit(merged.master, DEFAULT_SETTINGS.master),
      footsteps: unit(merged.footsteps, DEFAULT_SETTINGS.footsteps),
      music: unit(merged.music, DEFAULT_SETTINGS.music),
      sensitivity: Math.min(2.5, Math.max(0.2, unit(merged.sensitivity, DEFAULT_SETTINGS.sensitivity))),
      invertY: flag(merged.invertY, DEFAULT_SETTINGS.invertY),
      subtitles: flag(merged.subtitles, DEFAULT_SETTINGS.subtitles),
      subtitleSize: Math.min(1.6, Math.max(0.8, unit(merged.subtitleSize, DEFAULT_SETTINGS.subtitleSize))),
      locale: merged.locale === "en" || merged.locale === "ar" ? merged.locale : DEFAULT_SETTINGS.locale,
      uiScale: Math.min(1.6, Math.max(0.8, unit(merged.uiScale, DEFAULT_SETTINGS.uiScale))),
      reduceMotion: flag(merged.reduceMotion, DEFAULT_SETTINGS.reduceMotion),
      highContrast: flag(merged.highContrast, DEFAULT_SETTINGS.highContrast),
      quality:
        merged.quality === "full" || merged.quality === "reduced" || merged.quality === "off"
          ? merged.quality
          : DEFAULT_SETTINGS.quality,
      crosshair: flag(merged.crosshair, DEFAULT_SETTINGS.crosshair),
      compass: flag(merged.compass, DEFAULT_SETTINGS.compass),
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
};

export const createUiRuntime = (options: UiRuntimeOptions): UiRuntime => {
  const doc = options.document ?? document;
  installStyles(doc);

  let settings = loadSettings(doc);
  let state = initialUiState();
  state = reduceUiState(state, { type: "setLocale", locale: settings.locale });

  const root = doc.createElement("div");
  root.className = "e-root";
  root.id = "echo-ui";
  root.dir = directionOf(settings.locale);
  root.lang = settings.locale;
  doc.body.append(root);

  const applyScale = (): void => {
    root.style.fontSize = `calc(clamp(14px, 0.62vw + 8px, 20px) * ${settings.uiScale})`;
    root.toggleAttribute("data-reduce-motion", settings.reduceMotion);
    root.toggleAttribute("data-contrast", settings.highContrast);
  };
  applyScale();

  const persist = (): void => {
    try {
      doc.defaultView?.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // A browser with storage disabled still gets a working interface.
    }
    options.onSettingsChange(settings);
  };

  let hasSave = false;
  // A screen that is rebuilt rather than updated has to remember everything the
  // user told it. The settings panel is rebuilt from this runtime on every
  // change, so the open section lives here; forgetting it sent the player back
  // to audio every time they touched a control on another tab.
  let settingsTab = "audio";
  let errorState: { readonly kind: "runtime" | "validation"; readonly lines: readonly string[] } | null = null;
  let loading: LoadingScreen | null = null;
  let current: Screen | null = null;
  const t = (): UiStrings => strings[settings.locale];

  const hud = createHudScreen(doc, t());

  /** Eight points, named in the interface's own language. */
  const cardinal = (degrees: number): string => {
    const names = [t().cardinalN, t().cardinalNE, t().cardinalE, t().cardinalSE, t().cardinalS, t().cardinalSW, t().cardinalW, t().cardinalNW];
    const index = Math.round((((degrees % 360) + 360) % 360) / 45) % 8;
    return names[index] ?? "";
  };

  /** The recorder's own state names, so the HUD cannot drift from the panel. */
  const recorderLabel = (state: string | null): string => {
    const map: Record<string, string> = {
      idle: t().recorderReady,
      ready: t().recorderReady,
      arming: t().recorderArming,
      recording: t().recorderRecording,
      captured: t().recorderCaptured,
      playing: t().recorderPlaying,
    };
    return state === null ? "" : (map[state] ?? "");
  };

  const setHud = (readings: {
    readonly recorder: string | null;
    readonly bearingDegrees: number;
    readonly clipsHeld: number | null;
    readonly clipsCapacity: number | null;
    readonly echoMs: number | null;
    readonly nearby: boolean;
    readonly targeting: boolean;
    readonly marks: readonly { readonly id: "camp" | "dig"; readonly bearing: number }[];
  }): void => {
    hud.recorder.setLabel(t().hudRecorder);
    hud.recorder.setValue(recorderLabel(readings.recorder));
    // The two things the mechanic runs on, at a glance: clips held against
    // capacity, and the echo the recorder is hearing. Both are blank until they
    // carry something: an empty "0/4" and an "—" for an echo the recorder is not
    // hearing are two rows of plate that say nothing, and the resting HUD is not
    // the place to spend a fifth of its height on nothing.
    hud.clips.setLabel(t().hudClips);
    hud.clips.setValue(
      readings.clipsHeld === null || readings.clipsCapacity === null || readings.clipsHeld === 0
        ? ""
        : `${String(readings.clipsHeld)}/${String(readings.clipsCapacity)}`,
    );
    // The crosshair and the compass are the two things a first-person player
    // reads without looking away from the world, and both can be turned off.
    hud.crosshair.setState(!settings.crosshair ? "hidden" : readings.targeting ? "target" : readings.nearby ? "near" : "hidden");
    hud.compass.element.hidden = !settings.compass;
    if (settings.compass) {
      hud.compass.setHeading(
        readings.bearingDegrees ?? 0,
        readings.marks.map((mark) => ({ id: mark.id, bearing: mark.bearing, label: mark.id === "camp" ? t().markerCamp : t().markerDig })),
      );
    }
    hud.echo.setLabel(t().hudEcho);
    hud.echo.setValue(readings.echoMs === null ? "" : `${String(Math.round(readings.echoMs))} ${t().millis}`);
    hud.bearing.setLabel(t().hudBearing);
    // Rounded, then wrapped: 359.6 is 000, never 360.
    const degrees = bearingDigits(readings.bearingDegrees ?? 0);
    hud.bearing.setValue(
      readings.bearingDegrees === null ? "—" : `${String(degrees).padStart(3, "0")}° ${cardinal(degrees)}`,
    );
  };

  /**
   * Everything render() put on the root, so clear() can take it off again.
   *
   * A screen is disposed through `current`, but a scrim is not a screen: it was
   * appended straight to the root and assigned to nothing, so `clear()` could
   * not see it and every visit to a paused screen left one behind. Returning to
   * the game then drew the HUD over a dark layer nobody owned - a black canvas
   * with correct readings on top, which is exactly how it was reported.
   */
  const layers: HTMLElement[] = [];
  const ownLayer = (element: HTMLElement): HTMLElement => {
    layers.push(element);
    return element;
  };
  const clear = (): void => {
    current?.dispose();
    current = null;
    for (const layer of layers.splice(0)) layer.remove();
  };

  const render = (): void => {
    clear();
    // The recorder panel belongs to the world, not to the menus: it is on screen
    // only while the player is in the game.
    const recorder = doc.getElementById("echo-recorder");
    // Out of the game the instrument is hidden; inside it, whether it is open is
    // the recorder's own business, because it opens and closes on its key.
    if (recorder !== null && state.screen !== "playing") recorder.hidden = true;
    // The HUD lives on the root for the whole session; every other screen has
    // to take it off screen or it shows through the title and the menus.
    hud.element.remove();
    const screen = state.screen;
    // One scrim behind anything modal, inserted before the screen so the panel
    // composites over it. The title keeps its own treatment: it is the first
    // thing anyone sees and it is not covering a game that has stopped.
    if (screenHasScrim(screen)) root.append(ownLayer(createScrim(doc)));
    if (screen === "loading") {
      loading ??= createLoadingScreen(doc, { strings: t(), locale: settings.locale, build: options.build });
      current = loading;
      root.append(loading.element);
      return;
    }
    if (screen === "title") {
      const title = createTitleScreen(doc, {
        strings: t(),
        onBegin: () => options.onStart(),
        onContinue: () => options.onStart(),
        onMenu: () => dispatch({ type: "openMenu" }),
        onSettings: () => dispatch({ type: "openSettings" }),
      });
      current = title;
      root.append(title.element);
      title.setHasSave(hasSave);
      return;
    }
    if (screen === "menu") {
      const menu = createMenuScreen(doc, {
        strings: t(),
        hasSave,
        onSelect: (id) => {
          if (id === "settings") dispatch({ type: "openSettings" });
          else if (id === "back") dispatch({ type: "closeMenu" });
          else options.onStart();
        },
        onBack: () => dispatch({ type: "closeMenu" }),
      });
      current = menu;
      root.append(menu.element);
      menu.focus();
      return;
    }
    if (screen === "paused") {
      const pause = createPauseScreen(doc, {
        strings: t(),
        onResume: () => dispatch({ type: "resume" }),
        onSettings: () => dispatch({ type: "openSettings" }),
        onRestart: () => options.onStart(),
        onTitle: () => dispatch({ type: "toTitle" }),
      });
      current = pause;
      root.append(pause.element);
      pause.focus();
      return;
    }
    if (screen === "error") {
      const detail = errorState;
      const errorScreen = createErrorScreen(doc, {
        strings: t(),
        title: t()[detail?.kind === "validation" ? "errorValidation" : "errorRuntime"],
        lines: detail?.lines ?? [],
        onRetry: () => {
          doc.defaultView?.location.reload();
        },
      });
      current = errorScreen;
      root.append(errorScreen.element);
      return;
    }
    if (screen === "settings") {
      const panel: SettingsScreen = createSettingsScreen(doc, {
        strings: t(),
        values: settings,
        activeTab: settingsTab,
        onTabChange: (id: string) => {
          settingsTab = id;
        },
        onChange: (next) => {
          settings = { ...settings, ...next };
          persist();
          applyScale();
          if (next.locale !== undefined) {
            root.dir = directionOf(next.locale);
            root.lang = next.locale;
          }
          // Rebuild so every control shows the value it just wrote.
          render();
        },
        onClose: () => dispatch({ type: "closeSettings" }),
      });
      current = panel;
      root.append(panel.element);
      panel.focus();
      return;
    }
    if (screen === "playing") {
      root.append(hud.element);
      return;
    }
  };

  const dispatch = (event: Parameters<typeof reduceUiState>[1]): void => {
    const before = state;
    state = reduceUiState(state, event);
    if (state === before) return;
    if (before.screen !== "playing" && state.screen === "playing") options.onResume();
    options.onPauseChange(state.screen === "paused" || state.screen === "settings");
    render();
  };

  const onKey = (event: KeyboardEvent): void => {
    if (event.code !== "Escape") return;
    if (state.screen === "playing") dispatch({ type: "pause" });
    else if (state.screen === "paused") dispatch({ type: "resume" });
    else if (state.screen === "settings") dispatch({ type: "closeSettings" });
  };
  doc.addEventListener("keydown", onKey);

  render();

  // The capture harness drives the interface through this handle: a screenshot of
  // a screen must be the same screen the player gets, not a mock-up of it.
  const handle = {
    state: () => ({ ...state }),
    setScreen: (screen: UiScreen) => {
      state = { ...state, screen };
      // The same notification a dispatched transition sends. A screen set
      // directly - which is what the capture handle does - used to skip it, so a
      // frame of the pause screen was a pause menu over a world that was still
      // running, and the manifest's own paused field said false.
      options.onPauseChange(state.screen === "paused" || state.screen === "settings");
      render();
    },
    setLoading: (step: string, progress: number | null) => loading?.setStep(step, progress),
    setHud,
    quality: () => settings.quality,
    showError: (kind: "runtime" | "validation", lines: readonly string[]) => {
      errorState = { kind, lines };
      dispatch({ type: "failed" });
      // The loading state is the only one that may fail, and a screen that has
      // already moved on must still be able to show this.
      if (state.screen !== "error") {
        state = { ...state, screen: "error" };
        render();
      }
    },
    setHasSave: (next: boolean) => {
      hasSave = next;
      // The title and the menu are built from it, so they are rebuilt when it
      // changes rather than being drawn once with a guess.
      if (state.screen === "title" || state.screen === "menu") render();
    },
    setLocale: (locale: "ar" | "en") => {
      settings = { ...settings, locale };
      persist();
      root.dir = directionOf(locale);
      root.lang = locale;
      render();
    },
  };
  (doc.defaultView as unknown as Record<string, unknown>)["__ECHO_UI__"] = handle;

  return {
    state: () => ({ ...state }),
    quality: () => settings.quality,
    setScreen: (screen: UiScreen) => {
      state = { ...state, screen };
      // The same notification a dispatched transition sends. A screen set
      // directly - which is what the capture handle does - used to skip it, so a
      // frame of the pause screen was a pause menu over a world that was still
      // running, and the manifest's own paused field said false.
      options.onPauseChange(state.screen === "paused" || state.screen === "settings");
      render();
    },
    setLoading: (step: string, progress: number | null) => loading?.setStep(step, progress),
    setHud,
    showError: (kind: "runtime" | "validation", lines: readonly string[]) => {
      errorState = { kind, lines };
      dispatch({ type: "failed" });
      if (state.screen !== "error") {
        state = { ...state, screen: "error" };
        render();
      }
    },
    setHasSave: (next: boolean) => {
      hasSave = next;
      if (state.screen === "title" || state.screen === "menu") render();
    },
    hud,
    setLocale: (locale: "ar" | "en") => {
      settings = { ...settings, locale };
      persist();
      root.dir = directionOf(locale);
      root.lang = locale;
      render();
    },
    settings: () => ({ ...settings }),
    dispose: () => {
      doc.removeEventListener("keydown", onKey);
      clear();
      root.remove();
    },
  };
};
