/**
 * The six screens, each assembled only from the component set.
 *
 * A screen owns its layout and its labels; it does not own state. Everything it
 * shows arrives as props and everything it changes leaves through a callback, so
 * the runtime (or a capture tool) can put any screen on screen without booting a
 * game behind it.
 */
import { createButton, createKeycap, createMenu, createMeter, createPanel, createPrompt, createRail, createSlider, createSubtitleView, createSwitch, createTabs, el, type MenuItem } from "./components.js";
import type { UiStrings } from "./i18n.js";
import type { Locale } from "./i18n.js";

export interface Screen {
  readonly element: HTMLElement;
  dispose(): void;
}

const scrim = (doc: Document): HTMLElement => el(doc, "div", "e-scrim");

/* ---- loading ----------------------------------------------------------- */

export interface LoadingScreen extends Screen {
  setStep(step: string, progress: number | null): void;
}

export const createLoadingScreen = (
  doc: Document,
  options: { strings: UiStrings; locale: Locale; build: string },
): LoadingScreen => {
  const root = el(doc, "div", "e-layer");
  root.append(scrim(doc));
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
  rail.element.style.width = "min(28rem, 60vw)";
  const step = el(doc, "div", "e-loading__step");
  step.style.cssText = "display:flex; justify-content:space-between; width:min(28rem,60vw); gap:1rem;";
  const stepLabel = el(doc, "span", "e-label", options.strings.loading);
  const stepValue = el(doc, "span", "e-label e-num", "");
  step.append(stepLabel, stepValue);
  const foot = el(doc, "div", "e-label", `${options.strings.version} ${options.build}`);
  foot.style.cssText = "position:absolute; inset-block-end:2rem; inset-inline-start:2rem; opacity:.5;";
  wrap.append(mark, rail.element, step, foot);
  root.append(wrap);

  return {
    element: root,
    setStep: (label: string, progress: number | null) => {
      stepLabel.textContent = label;
      stepValue.textContent = progress === null ? "" : `${Math.round(progress * 100)}%`;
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
  root.append(scrim(doc));
  const wrap = el(doc, "div", "e-title-screen");
  wrap.style.cssText =
    "position:absolute; inset:0; display:grid; grid-template-rows:1fr auto; padding:clamp(2rem,6vh,5rem); align-items:end;";
  const mark = el(doc, "div", "e-title");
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
  bottom.style.cssText = "display:grid; gap:1rem; max-width:34rem;";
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
  root.append(scrim(doc));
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
  const back = createButton(doc, { label: options.strings.back, variant: "quiet", onClick: options.onBack });
  back.style.marginBlockStart = "0.5rem";
  panel.body.append(menu.element, back);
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
  root.append(scrim(doc));
  const panel = createPanel(doc, { title: options.strings.paused, ticks: true });
  panel.element.style.cssText =
    "position:absolute; inset-block-start:50%; inset-inline-start:50%; transform:translate(-50%,-50%); width:min(24rem,80vw);";
  const items: MenuItem[] = [
    { id: "resume", label: options.strings.resume },
    { id: "settings", label: options.strings.settings },
    { id: "restart", label: options.strings.restart },
    { id: "title", label: options.strings.mainMenu },
  ];
  const menu = createMenu(doc, { items, onSelect: (id) => {
    if (id === "resume") options.onResume();
    else if (id === "settings") options.onSettings();
    else if (id === "restart") options.onRestart();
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
  },
): SettingsScreen => {
  const { strings, values, onChange } = options;
  const root = el(doc, "div", "e-layer e-layer--interactive");
  root.append(scrim(doc));
  const panel = createPanel(doc, { title: strings.settings, ticks: true });
  panel.element.style.cssText =
    "position:absolute; inset:clamp(1.5rem,7vh,5rem) clamp(1.5rem,7vw,7rem); align-content:start; overflow:auto;";
  const tabs = createTabs(doc, {
    items: [
      { id: "video", label: strings.sectionVideo },
      { id: "audio", label: strings.sectionAudio },
      { id: "controls", label: strings.sectionControls },
      { id: "interface", label: strings.sectionInterface },
      { id: "access", label: strings.sectionAccessibility },
    ],
    activeId: "audio",
    onSelect: (id) => {
      for (const section of sections) section.element.hidden = section.id !== id;
    },
  });
  const body = el(doc, "div");
  body.style.cssText = "display:grid; gap:.1rem; margin-block-start:1rem;";

  const percent = (value: number): string => `${Math.round(value * 100)}%`;
  const audio = el(doc, "div");
  audio.append(
    createSlider(doc, { label: strings.masterVolume, min: 0, max: 1, step: 0.05, value: values.master, format: percent, onInput: (v) => onChange({ master: v }) }).element,
    createSlider(doc, { label: strings.footsteps, min: 0, max: 1, step: 0.05, value: values.footsteps, format: percent, onInput: (v) => onChange({ footsteps: v }) }).element,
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
    createSwitch(doc, { label: `${strings.language} — العربية`, checked: values.locale === "en", onChange: (v) => onChange({ locale: v ? "en" : "ar" }), onLabel: "English", offLabel: "العربية" }).element,
  );
  const access = el(doc, "div");
  access.append(
    createSwitch(doc, { label: strings.subtitles, checked: values.subtitles, onChange: (v) => onChange({ subtitles: v }), onLabel: strings.on, offLabel: strings.off }).element,
    createSlider(doc, { label: strings.subtitleSize, min: 0.8, max: 1.6, step: 0.05, value: values.subtitleSize, format: (v) => `${Math.round(v * 100)}%`, onInput: (v) => onChange({ subtitleSize: v }) }).element,
    createSwitch(doc, { label: strings.reduceMotion, checked: values.reduceMotion, onChange: (v) => onChange({ reduceMotion: v }), onLabel: strings.on, offLabel: strings.off }).element,
    createSwitch(doc, { label: strings.highContrast, checked: values.highContrast, onChange: (v) => onChange({ highContrast: v }), onLabel: strings.on, offLabel: strings.off }).element,
  );
  const video = el(doc, "div");
  video.append(el(doc, "p", "e-label", strings.sectionVideo));
  const sections = [
    { id: "video", element: video },
    { id: "audio", element: audio },
    { id: "controls", element: controls },
    { id: "interface", element: iface },
    { id: "access", element: access },
  ];
  for (const section of sections) {
    section.element.hidden = section.id !== "audio";
    body.append(section.element);
  }
  const footer = el(doc, "div");
  footer.style.cssText = "display:flex; justify-content:flex-end; gap:.5rem; margin-block-start:1.25rem;";
  footer.append(createButton(doc, { label: strings.close, variant: "primary", onClick: options.onClose }));
  panel.body.append(tabs.element, body, footer);
  root.append(panel.element);
  return {
    element: root,
    focus: () => tabs.element.querySelector("button")?.focus(),
    dispose: () => root.remove(),
  };
};

/* ---- HUD --------------------------------------------------------------- */

export interface HudScreen extends Screen {
  readonly prompt: ReturnType<typeof createPrompt>;
  readonly subtitles: ReturnType<typeof createSubtitleView>;
  setStatus(line: string): void;
  setRecorder(state: { label: string; level: number; clips: readonly string[]; selected: number; help: readonly { key: string; label: string }[] }): void;
}

export const createHudScreen = (
  doc: Document,
  options: { strings: UiStrings; onSelectClip: (index: number) => void },
): HudScreen => {
  const root = el(doc, "div", "e-hud");
  const corner = el(doc, "div", "e-hud__corner");
  const status = el(doc, "div", "e-hud__line");
  corner.append(status);
  const crosshair = el(doc, "div", "e-crosshair");
  const prompt = createPrompt(doc);
  const subtitles = createSubtitleView(doc);

  const strip = el(doc, "div", "e-strip");
  const head = el(doc, "div", "e-strip__head");
  const stateLabel = el(doc, "span", "e-strip__state", options.strings.recorderReady);
  const meter = createMeter(doc, "oxide");
  meter.element.style.flex = "1";
  head.append(stateLabel, meter.element);
  const wave = el(doc, "canvas", "e-strip__wave");
  wave.width = 272;
  wave.height = 42;
  const clips = el(doc, "div", "e-strip__clips");
  const help = el(doc, "div", "e-strip__help");
  strip.append(head, wave, clips, help);

  root.append(corner, crosshair, prompt.element, subtitles.element, strip);

  const context = wave.getContext("2d");
  const draw = (level: number): void => {
    if (context === null) return;
    context.clearRect(0, 0, wave.width, wave.height);
    context.strokeStyle = "rgba(232, 223, 202, 0.55)";
    context.lineWidth = 1;
    context.beginPath();
    const bars = 68;
    for (let index = 0; index < bars; index += 1) {
      const seed = Math.sin((index + 1) * 12.9898) * 43758.5453;
      const noise = Math.abs(seed - Math.floor(seed));
      const height = Math.max(1, noise * level * wave.height * 0.9);
      const x = (index / bars) * wave.width;
      context.moveTo(x, wave.height / 2 - height / 2);
      context.lineTo(x, wave.height / 2 + height / 2);
    }
    context.stroke();
  };
  draw(0.15);

  return {
    element: root,
    prompt,
    subtitles,
    setStatus: (line: string) => {
      status.textContent = line;
    },
    setRecorder: (state) => {
      stateLabel.textContent = state.label;
      meter.set(state.level);
      draw(Math.max(0.08, state.level));
      clips.replaceChildren(
        ...state.clips.map((label, index) => {
          const button = el(doc, "button", "e-strip__clip", label);
          button.type = "button";
          button.setAttribute("data-selected", String(index === state.selected));
          button.addEventListener("click", () => options.onSelectClip(index));
          return button;
        }),
      );
      help.replaceChildren(
        ...state.help.map((item) => {
          const line = el(doc, "span");
          line.append(createKeycap(doc, item.key), el(doc, "span", undefined, item.label));
          return line;
        }),
      );
    },
    dispose: () => root.remove(),
  };
};
