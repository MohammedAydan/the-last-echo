/**
 * The six screens, each assembled only from the component set.
 *
 * A screen owns its layout and its labels; it does not own state. Everything it
 * shows arrives as props and everything it changes leaves through a callback, so
 * the runtime (or a capture tool) can put any screen on screen without booting a
 * game behind it.
 */
import { createButton, createCompass, createCrosshair, createMenu, createPanel, createPrompt, createRail, createReadout, createSegmented, createSlider, createSubtitleView, createSwitch, createTabs, el, type Compass, type Crosshair, type MenuItem, type Readout } from "./components.js";
import type { UiStrings } from "./i18n.js";
import type { Locale } from "./i18n.js";

export interface Screen {
  readonly element: HTMLElement;
  dispose(): void;
}

/* ---- loading ----------------------------------------------------------- */

export interface LoadingScreen extends Screen {
  setStep(step: string, progress: number | null): void;
}

export const createLoadingScreen = (
  doc: Document,
  options: { strings: UiStrings; locale: Locale; build: string },
): LoadingScreen => {
  const root = el(doc, "div", "e-layer");
  const wrap = el(doc, "div", "e-loading");
  wrap.style.cssText =
    "position:absolute; inset:0; display:grid; align-content:center; justify-items:center; gap:2rem; padding:4rem;";
  const mark = el(doc, "div", "e-title");
  mark.style.justifyItems = "center";
  mark.append(
    el(doc, "h1", "e-title__ar", options.strings.gameTitle),
    el(doc, "div", "e-title__latin", options.strings.gameTitleLatin),
  );
  const rail = createRail(doc, { indeterminate: true });
  rail.element.style.width = "min(34rem, 68vw)";
  // No percentage and no build id. The runtime reports no progress - setLoading
  // had no callers and a bar that never moves is worse than one that admits it
  // is indeterminate - and the build marker is the string "dev" in every build,
  // so it read as a version while being a placeholder.
  const step = el(doc, "div", "e-loading__step");
  step.style.cssText = "display:flex; justify-content:center; width:min(34rem,68vw);";
  const stepLabel = el(doc, "span", "e-label", options.strings.loading);
  step.append(stepLabel);
  wrap.append(mark, rail.element, step);
  root.append(wrap);

  return {
    element: root,
    setStep: (label: string, progress: number | null) => {
      stepLabel.textContent = label;
      rail.set(progress);
    },
    dispose: () => root.remove(),
  };
};

/* ---- title ------------------------------------------------------------- */

export interface TitleScreen extends Screen {
  setHasSave(hasSave: boolean): void;
  focus(): void;
}

export const createTitleScreen = (
  doc: Document,
  options: {
    strings: UiStrings;
    onBegin: () => void;
    onContinue: () => void;
    onMenu: () => void;
    onSettings: () => void;
  },
): TitleScreen => {
  const root = el(doc, "div", "e-layer e-layer--interactive");
  const wrap = el(doc, "div", "e-title-screen");
  wrap.style.cssText =
    "position:absolute; inset:0; display:grid; grid-template-rows:1fr auto; padding-block-start:clamp(2rem,7vh,5rem); padding-block-end:clamp(3rem,11vh,8rem); padding-inline:clamp(2rem,7vw,7rem); align-items:end; justify-items:start;";
  const mark = el(doc, "div", "e-title");
  mark.style.maxWidth = "100%";
  mark.append(
    el(doc, "h1", "e-title__ar", options.strings.gameTitle),
    el(doc, "div", "e-title__rule"),
    el(doc, "div", "e-title__latin", options.strings.gameTitleLatin),
  );
  const actions = el(doc, "div");
  actions.style.cssText = "display:flex; flex-wrap:wrap; gap:.5rem; align-items:center; margin-block-start:1.5rem;";
  const begin = createButton(doc, { label: options.strings.begin, variant: "primary", onClick: options.onBegin });
  const cont = createButton(doc, { label: options.strings.continueGame, onClick: options.onContinue });
  const settings = createButton(doc, { label: options.strings.settings, variant: "quiet", onClick: options.onSettings });
  const menu = createButton(doc, { label: options.strings.menu, variant: "quiet", onClick: options.onMenu });
  actions.append(begin, cont, settings, menu);
  const bottom = el(doc, "div");
  bottom.style.cssText = "display:grid; gap:1rem; max-width:min(34rem, 72vw);";
  bottom.append(mark, actions);
  wrap.append(bottom);
  root.append(wrap);
  return {
    element: root,
    setHasSave: (hasSave: boolean) => {
      cont.hidden = !hasSave;
    },
    focus: () => begin.focus(),
    dispose: () => root.remove(),
  };
};

/* ---- menu -------------------------------------------------------------- */

export interface MenuScreen extends Screen {
  focus(): void;
}

export const createMenuScreen = (
  doc: Document,
  options: {
    strings: UiStrings;
    hasSave: boolean;
    onSelect: (id: string) => void;
    onBack: () => void;
  },
): MenuScreen => {
  const root = el(doc, "div", "e-layer e-layer--interactive");
  const panel = createPanel(doc, { title: options.strings.mainMenu, ticks: true });
  panel.element.style.cssText =
    "position:absolute; inset-block-start:50%; inset-inline-start:clamp(2rem,8vw,8rem); transform:translateY(-50%); width:min(26rem,80vw);";
  const items: MenuItem[] = [
    ...(options.hasSave ? [{ id: "continue", label: options.strings.continueGame }] : []),
    { id: "new", label: options.strings.newGame },
    { id: "settings", label: options.strings.settings },
    { id: "back", label: options.strings.back },
  ];
  const menu = createMenu(doc, { items, onSelect: options.onSelect });
  panel.body.append(menu.element);
  root.append(panel.element);
  return {
    element: root,
    focus: () => menu.focus(0),
    dispose: () => root.remove(),
  };
};

/* ---- pause ------------------------------------------------------------- */

export const createPauseScreen = (
  doc: Document,
  options: {
    strings: UiStrings;
    onResume: () => void;
    onSettings: () => void;
    onRestart: () => void;
    onTitle: () => void;
  },
): MenuScreen => {
  const root = el(doc, "div", "e-layer e-layer--interactive");
  const panel = createPanel(doc, { title: options.strings.paused, ticks: true });
  panel.element.style.cssText =
    "position:absolute; inset:0; margin:auto; width:min(24rem,80vw); height:fit-content;";
  // No Restart: the level is mounted once at boot, so restarting is not a thing
  // the runtime can do, and a menu row that silently resumes is a row that lies.
  const items: MenuItem[] = [
    { id: "resume", label: options.strings.resume },
    { id: "settings", label: options.strings.settings },
    { id: "title", label: options.strings.mainMenu },
  ];
  const menu = createMenu(doc, { items, onSelect: (id) => {
    if (id === "resume") options.onResume();
    else if (id === "settings") options.onSettings();
    else options.onTitle();
  } });
  panel.body.append(menu.element);
  root.append(panel.element);
  return {
    element: root,
    focus: () => menu.focus(0),
    dispose: () => root.remove(),
  };
};

/* ---- settings ---------------------------------------------------------- */

export interface UiSettingsValues {
  readonly master: number;
  readonly footsteps: number;
  readonly music: number;
  readonly sensitivity: number;
  readonly invertY: boolean;
  readonly subtitles: boolean;
  readonly subtitleSize: number;
  readonly locale: Locale;
  readonly uiScale: number;
  readonly reduceMotion: boolean;
  readonly highContrast: boolean;
  /** Which quality preset the renderer should resolve. */
  readonly quality: "full" | "reduced" | "off";
  readonly crosshair: boolean;
  readonly compass: boolean;
}

export interface SettingsScreen extends Screen {
  focus(): void;
}

export const createSettingsScreen = (
  doc: Document,
  options: {
    strings: UiStrings;
    values: UiSettingsValues;
    onChange: (next: Partial<UiSettingsValues>) => void;
    onClose: () => void;
    /** Which section was open last time, so a change does not send you back. */
    activeTab?: string;
    onTabChange?: (id: string) => void;
  },
): SettingsScreen => {
  const { strings, values, onChange } = options;
  const root = el(doc, "div", "e-layer e-layer--interactive");
  const panel = createPanel(doc, { title: strings.settings, ticks: true });
  panel.element.style.cssText =
    "position:absolute; inset:0; margin:auto; width:min(40rem,92vw); height:fit-content; max-height:88vh; align-content:start; overflow:auto;";
  const tabs = createTabs(doc, {
    items: [
      { id: "video", label: strings.sectionVideo },
      { id: "audio", label: strings.sectionAudio },
      { id: "controls", label: strings.sectionControls },
      { id: "interface", label: strings.sectionInterface },
      { id: "access", label: strings.sectionAccessibility },
    ],
    activeId: options.activeTab ?? "audio",
    onSelect: (id) => {
      for (const section of sections) section.element.hidden = section.id !== id;
      // Every control change re-renders this screen from the runtime, which
      // rebuilds it from scratch: without remembering the section, changing a
      // value on the video tab jumped the panel back to audio.
      options.onTabChange?.(id);
    },
  });
  const body = el(doc, "div");
  body.style.cssText = "display:grid; gap:.1rem; margin-block-start:1rem;";

  const percent = (value: number): string => `${Math.round(value * 100)}%`;
  const audio = el(doc, "div");
  audio.append(
    createSlider(doc, { label: strings.masterVolume, min: 0, max: 1, step: 0.05, value: values.master, format: percent, onInput: (v) => onChange({ master: v }) }).element,
    createSlider(doc, { label: strings.music, min: 0, max: 1, step: 0.05, value: values.music, format: percent, onInput: (v) => onChange({ music: v }) }).element,
  );
  const controls = el(doc, "div");
  controls.append(
    createSlider(doc, { label: strings.sensitivity, min: 0.2, max: 2.5, step: 0.05, value: values.sensitivity, format: (v) => v.toFixed(2), onInput: (v) => onChange({ sensitivity: v }) }).element,
    createSwitch(doc, { label: strings.invertY, checked: values.invertY, onChange: (v) => onChange({ invertY: v }), onLabel: strings.on, offLabel: strings.off }).element,
  );
  const iface = el(doc, "div");
  iface.append(
    createSlider(doc, { label: strings.uiScale, min: 0.8, max: 1.6, step: 0.05, value: values.uiScale, format: (v) => `${Math.round(v * 100)}%`, onInput: (v) => onChange({ uiScale: v }) }).element,
    createSwitch(doc, { label: strings.language, checked: values.locale === "en", onChange: (v) => onChange({ locale: v ? "en" : "ar" }), onLabel: "English", offLabel: "العربية" }).element,
    createSwitch(doc, { label: strings.crosshair, checked: values.crosshair, onChange: (v) => onChange({ crosshair: v }), onLabel: strings.on, offLabel: strings.off }).element,
    createSwitch(doc, { label: strings.compass, checked: values.compass, onChange: (v) => onChange({ compass: v }), onLabel: strings.on, offLabel: strings.off }).element,
  );
  const access = el(doc, "div");
  access.append(
    createSwitch(doc, { label: strings.subtitles, checked: values.subtitles, onChange: (v) => onChange({ subtitles: v }), onLabel: strings.on, offLabel: strings.off }).element,
    createSlider(doc, { label: strings.subtitleSize, min: 0.8, max: 1.6, step: 0.05, value: values.subtitleSize, format: (v) => `${Math.round(v * 100)}%`, onInput: (v) => onChange({ subtitleSize: v }) }).element,
    createSwitch(doc, { label: strings.reduceMotion, checked: values.reduceMotion, onChange: (v) => onChange({ reduceMotion: v }), onLabel: strings.on, offLabel: strings.off }).element,
    createSwitch(doc, { label: strings.highContrast, checked: values.highContrast, onChange: (v) => onChange({ highContrast: v }), onLabel: strings.on, offLabel: strings.off }).element,
  );
  // The video tab was a paragraph repeating the section's own name. It now
  // carries the one thing the renderer asks the interface for: which quality
  // preset to resolve. Three named states rather than a slider, because the
  // renderer resolves a preset, not a number.
  const video = el(doc, "div");
  video.append(
    createSegmented(doc, {
      items: [
        { id: "full", label: strings.qualityFull },
        { id: "reduced", label: strings.qualityReduced },
        { id: "off", label: strings.qualityOff },
      ],
      activeId: values.quality,
      onSelect: (id) => onChange({ quality: id as "full" | "reduced" | "off" }),
    }).element,
  );
  const sections = [
    { id: "video", element: video },
    { id: "audio", element: audio },
    { id: "controls", element: controls },
    { id: "interface", element: iface },
    { id: "access", element: access },
  ];
  const openTab = options.activeTab ?? "audio";
  for (const section of sections) {
    section.element.hidden = section.id !== openTab;
    body.append(section.element);
  }
  const footer = el(doc, "div");
  footer.style.cssText = "display:flex; justify-content:flex-end; gap:.5rem; margin-block-start:1.25rem;";
  footer.append(createButton(doc, { label: strings.close, variant: "primary", onClick: options.onClose }));
  panel.body.append(tabs.element, body, footer);
  root.append(panel.element);
  return {
    element: root,
    // No autofocus: a focus ring parked on the first tab reads as "this tab is
    // selected" when the selected tab is a different one. Tab reaches every
    // control from here.
    focus: () => undefined,
    dispose: () => root.remove(),
  };
};

/* ---- error ------------------------------------------------------------- */

/**
 * The screen a failed boot lands on.
 *
 * It was a legacy div with raw 20px type and hard-coded English, outside the
 * design system and outside the string table, and the loading screen stayed
 * behind it because the interface never left the loading state. This is the
 * same panel as everything else, in the player's language, with the detail
 * lines kept as they came because they are the report.
 */
export const createErrorScreen = (
  doc: Document,
  options: {
    strings: UiStrings;
    title: string;
    lines: readonly string[];
    onRetry: () => void;
  },
): Screen => {
  const root = el(doc, "div", "e-layer e-layer--interactive");
  const panel = createPanel(doc, { title: options.strings.errorTitle, ticks: true });
  panel.element.style.cssText =
    "position:absolute; inset:0; margin:auto; width:min(38rem,92vw); height:fit-content; max-height:88vh; overflow:auto;";
  const heading = el(doc, "p", "e-label", options.title);
  const list = el(doc, "ul");
  list.style.cssText = "margin:.75rem 0 0; padding-inline-start:1.1rem; display:grid; gap:.35rem;";
  for (const line of options.lines) list.append(el(doc, "li", "e-hud__line", line));
  const footer = el(doc, "div");
  footer.style.cssText = "display:flex; justify-content:flex-end; margin-block-start:1.25rem;";
  footer.append(createButton(doc, { label: options.strings.errorRetry, variant: "primary", onClick: options.onRetry }));
  panel.body.append(heading, list, footer);
  root.append(panel.element);
  return { element: root, dispose: () => root.remove() };
};

/* ---- HUD --------------------------------------------------------------- */

export interface HudScreen extends Screen {
  readonly prompt: ReturnType<typeof createPrompt>;
  readonly subtitles: ReturnType<typeof createSubtitleView>;
  readonly compass: Compass;
  readonly crosshair: Crosshair;
  readonly recorder: Readout;
  readonly clips: Readout;
  readonly echo: Readout;
  readonly bearing: Readout;
  setStatus(line: string): void;
  setDebug(visible: boolean): void;
}

export const createHudScreen = (doc: Document, strings: UiStrings): HudScreen => {
  const root = el(doc, "div", "e-hud");
  const corner = el(doc, "div", "e-hud__corner");
  // The readings are the HUD. The status line below them is a development
  // instrument and is hidden unless the page asks for it with ?debug.
  const recorder = createReadout(doc, "");
  const clips = createReadout(doc, "");
  const echo = createReadout(doc, "");
  const bearing = createReadout(doc, "");
  const status = el(doc, "div", "e-hud__line");
  status.setAttribute("data-debug", "true");
  status.setAttribute("hidden", "true");
  corner.append(recorder.element, clips.element, echo.element, bearing.element, status);
  const crosshair = createCrosshair(doc);
  const compass = createCompass(doc, [strings.cardinalN, strings.cardinalE, strings.cardinalS, strings.cardinalW]);
  const prompt = createPrompt(doc);
  const subtitles = createSubtitleView(doc);

  root.append(compass.element, corner, crosshair.element, prompt.element, subtitles.element);

  return {
    element: root,
    prompt,
    subtitles,
    compass,
    crosshair,
    recorder,
    clips,
    echo,
    bearing,
    setStatus: (line: string) => {
      status.textContent = line;
    },
    setDebug: (visible: boolean) => {
      if (visible) status.removeAttribute("hidden");
      else status.setAttribute("hidden", "true");
    },
    dispose: () => root.remove(),
  };
};
