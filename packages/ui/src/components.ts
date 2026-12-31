/**
 * The component set. Every screen is assembled from these and nothing else.
 *
 * Each factory returns an element plus the smallest API that screen needs
 * (set, show, focus). No component reads global state, so a screen can be
 * rendered into any document — the game, the capture harness, a gallery page.
 */

export type Variant = "primary" | "default" | "quiet" | "danger";

export const el = <K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] => {
  const node = doc.createElement(tag);
  if (className !== undefined) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

export const ticks = (doc: Document): HTMLElement[] =>
  ["tl", "tr", "bl", "br"].map((corner) => el(doc, "span", `e-tick e-tick--${corner}`));

export interface Panel {
  readonly element: HTMLElement;
  readonly body: HTMLElement;
}

export const createPanel = (
  doc: Document,
  options: { title?: string; sub?: string; ticks?: boolean; className?: string } = {},
): Panel => {
  const panel = el(doc, "div", `e-panel${options.className === undefined ? "" : ` ${options.className}`}`);
  if (options.title !== undefined || options.sub !== undefined) {
    const head = el(doc, "div", "e-panel__head");
    if (options.title !== undefined) head.append(el(doc, "h2", "e-panel__title", options.title));
    if (options.sub !== undefined) head.append(el(doc, "p", "e-panel__sub", options.sub));
    head.append(el(doc, "hr", "e-rule"));
    panel.append(head);
  }
  if (options.ticks === true) panel.append(...ticks(doc));
  const body = el(doc, "div", "e-panel__body");
  panel.append(body);
  return { element: panel, body };
};

export interface ButtonOptions {
  readonly label: string;
  readonly variant?: Variant;
  readonly onClick: () => void;
  readonly title?: string;
}

export const createButton = (doc: Document, options: ButtonOptions): HTMLButtonElement => {
  const variant = options.variant ?? "default";
  const button = el(doc, "button", `e-btn${variant === "default" ? "" : ` e-btn--${variant}`}`, options.label);
  button.type = "button";
  if (options.title !== undefined) button.title = options.title;
  button.addEventListener("click", options.onClick);
  return button;
};

export const createKeycap = (doc: Document, key: string): HTMLElement => el(doc, "kbd", "e-keycap", key);

/* ---- menu -------------------------------------------------------------- */

export interface MenuItem {
  readonly id: string;
  readonly label: string;
  readonly hint?: string;
}

export interface Menu {
  readonly element: HTMLElement;
  focus(index?: number): void;
  readonly focusedId: () => string | null;
}

/**
 * A vertical menu with a roving focus.
 *
 * Arrow keys move, Enter activates. The focus rule is drawn by the stylesheet
 * from `data-focused`, so a mouse hover and a keyboard move look the same — a
 * menu where only one of them is visible is the bug that makes a game feel
 * unplayable on a controller.
 */
export const createMenu = (
  doc: Document,
  options: { items: readonly MenuItem[]; onSelect: (id: string) => void; onFocus?: (id: string) => void },
): Menu => {
  const menu = el(doc, "div", "e-menu");
  menu.setAttribute("role", "menu");
  let focused = 0;
  const rows = options.items.map((item, index) => {
    const row = el(doc, "button", "e-menu__item");
    row.type = "button";
    row.setAttribute("role", "menuitem");
    row.append(
      el(doc, "span", "e-menu__index e-num", String(index + 1).padStart(2, "0")),
      el(doc, "span", "e-menu__label", item.label),
      el(doc, "span", "e-menu__hint", item.hint ?? ""),
    );
    row.addEventListener("click", () => options.onSelect(item.id));
    row.addEventListener("pointerenter", () => {
      focused = index;
      paint();
      options.onFocus?.(item.id);
    });
    menu.append(row);
    return row;
  });

  const paint = (): void => {
    rows.forEach((row, index) => row.setAttribute("data-focused", String(index === focused)));
  };

  const move = (delta: number): void => {
    if (rows.length === 0) return;
    focused = (focused + delta + rows.length) % rows.length;
    paint();
    const id = options.items[focused]?.id;
    if (id !== undefined) options.onFocus?.(id);
  };

  const onKey = (event: KeyboardEvent): void => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      move(1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      move(-1);
    } else if (event.key === "Enter" || event.key === " ") {
      const id = options.items[focused]?.id;
      if (id !== undefined) {
        event.preventDefault();
        options.onSelect(id);
      }
    }
  };
  menu.addEventListener("keydown", onKey);
  paint();

  return {
    element: menu,
    focus: (index?: number) => {
      if (index !== undefined) focused = Math.max(0, Math.min(index, rows.length - 1));
      paint();
      rows[focused]?.focus();
    },
    focusedId: () => options.items[focused]?.id ?? null,
  };
};

/* ---- tabs -------------------------------------------------------------- */

export interface Tabs {
  readonly element: HTMLElement;
  setActive(id: string): void;
}

export const createTabs = (
  doc: Document,
  options: { items: readonly MenuItem[]; activeId: string; onSelect: (id: string) => void },
): Tabs => {
  const bar = el(doc, "div", "e-tabs");
  bar.setAttribute("role", "tablist");
  let active = options.activeId;
  const buttons = options.items.map((item) => {
    const button = el(doc, "button", "e-tab", item.label);
    button.type = "button";
    button.setAttribute("role", "tab");
    button.dataset["tabId"] = item.id;
    button.addEventListener("click", () => {
      active = item.id;
      paint();
      options.onSelect(item.id);
    });
    bar.append(button);
    return button;
  });
  const paint = (): void => {
    for (const button of buttons) button.setAttribute("aria-selected", String(button.dataset["tabId"] === active));
  };
  paint();
  return {
    element: bar,
    setActive: (id: string) => {
      active = id;
      paint();
    },
  };
};

/* ---- slider and switch ------------------------------------------------- */

export interface Slider {
  readonly element: HTMLElement;
  set(value: number): void;
}

export const createSlider = (
  doc: Document,
  options: {
    label: string;
    min: number;
    max: number;
    step?: number;
    value: number;
    format: (value: number) => string;
    onInput: (value: number) => void;
  },
): Slider => {
  const row = el(doc, "div", "e-row");
  const label = el(doc, "span", "e-row__label", options.label);
  const input = el(doc, "input", "e-slider");
  input.type = "range";
  input.min = String(options.min);
  input.max = String(options.max);
  input.step = String(options.step ?? 1);
  input.value = String(options.value);
  input.setAttribute("aria-label", options.label);
  const value = el(doc, "span", "e-row__value e-num", options.format(options.value));
  const paint = (raw: number): void => {
    const ratio = (raw - options.min) / Math.max(1e-6, options.max - options.min);
    input.style.setProperty("--e-fill", `${Math.round(ratio * 100)}%`);
    value.textContent = options.format(raw);
  };
  paint(options.value);
  input.addEventListener("input", () => {
    const raw = Number(input.value);
    paint(raw);
    options.onInput(raw);
  });
  row.append(label, input, value);
  return {
    element: row,
    set: (next: number) => {
      input.value = String(next);
      paint(next);
    },
  };
};

export interface Switch {
  readonly element: HTMLElement;
  set(checked: boolean): void;
}

export const createSwitch = (
  doc: Document,
  options: { label: string; checked: boolean; onChange: (checked: boolean) => void; onLabel?: string; offLabel?: string },
): Switch => {
  const row = el(doc, "div", "e-row");
  const label = el(doc, "span", "e-row__label", options.label);
  const button = el(doc, "button", "e-switch");
  button.type = "button";
  button.setAttribute("role", "switch");
  button.setAttribute("aria-label", options.label);
  const value = el(doc, "span", "e-row__value");
  const paint = (checked: boolean): void => {
    button.setAttribute("aria-checked", String(checked));
    value.textContent = checked ? (options.onLabel ?? "on") : (options.offLabel ?? "off");
  };
  paint(options.checked);
  button.addEventListener("click", () => {
    const next = button.getAttribute("aria-checked") !== "true";
    paint(next);
    options.onChange(next);
  });
  row.append(label, button, value);
  return { element: row, set: paint };
};

/* ---- readouts ---------------------------------------------------------- */

export const createMeter = (doc: Document, tone: "amber" | "oxide" = "amber"): { element: HTMLElement; set(value: number): void } => {
  const meter = el(doc, "div", `e-meter${tone === "oxide" ? " e-meter--oxide" : ""}`);
  const fill = el(doc, "div", "e-meter__fill");
  meter.append(fill);
  return {
    element: meter,
    set: (value: number) => {
      fill.style.width = `${Math.max(0, Math.min(1, value)) * 100}%`;
    },
  };
};

export const createRail = (
  doc: Document,
  options: { indeterminate: boolean },
): { element: HTMLElement; set(value: number | null): void } => {
  const rail = el(doc, "div", `e-rail${options.indeterminate ? " e-rail--indeterminate" : ""}`);
  const fill = el(doc, "div", "e-rail__fill");
  rail.append(fill);
  return {
    element: rail,
    set: (value: number | null) => {
      if (value === null) {
        rail.classList.add("e-rail--indeterminate");
        fill.style.width = "";
        return;
      }
      rail.classList.remove("e-rail--indeterminate");
      fill.style.width = `${Math.max(0, Math.min(1, value)) * 100}%`;
    },
  };
};

/* ---- crosshair ---------------------------------------------------------- */

/**
 * The reticle, and what it says.
 *
 * Three states rather than two: nothing in reach, something in reach, and the
 * reticle actually on it. A reticle that only lights up when aimed is a reticle
 * the player has to hunt with, and one that always shows the same dot says
 * nothing about whether pressing the key will do anything.
 */
export type CrosshairState = "hidden" | "near" | "target";

export interface Crosshair {
  readonly element: HTMLElement;
  setState(state: CrosshairState): void;
}

export const createCrosshair = (doc: Document): Crosshair => {
  const element = el(doc, "div", "e-crosshair");
  element.setAttribute("data-state", "hidden");
  return {
    element,
    setState: (state: CrosshairState) => {
      if (element.getAttribute("data-state") !== state) element.setAttribute("data-state", state);
    },
  };
};

/* ---- compass ------------------------------------------------------------ */

/**
 * A bearing strip: the heading under the middle tick, cardinal marks either
 * side, and a mark for each named landmark.
 *
 * It is a strip rather than a dial because a dial costs a corner of the screen
 * and this costs a band twelve pixels high across the top, which is the space a
 * first-person game can actually spare.
 */
export interface CompassMark {
  readonly id: string;
  /** Where the landmark is, in bearing degrees. */
  readonly bearing: number;
  readonly label: string;
}

export interface Compass {
  readonly element: HTMLElement;
  setHeading(bearingDegrees: number, marks: readonly CompassMark[]): void;
}

const COMPASS_SPAN = 120;

export const createCompass = (doc: Document, cardinals: readonly [string, string, string, string]): Compass => {
  const element = el(doc, "div", "e-compass");
  const strip = el(doc, "div", "e-compass__strip");
  element.append(strip);
  // The ticks are made once and moved. Rebuilding the strip four times a second
  // threw away and recreated every node on the HUD's own update, which is the
  // kind of churn that shows up as flicker on a slow machine.
  const ticks: HTMLElement[] = [];
  const tickOffsets: number[] = [];
  for (let offset = -COMPASS_SPAN / 2; offset <= COMPASS_SPAN / 2; offset += 15) {
    const tick = el(doc, "span", "e-compass__tick");
    tick.style.insetInlineStart = `${String(((offset + COMPASS_SPAN / 2) / COMPASS_SPAN) * 100)}%`;
    strip.append(tick);
    ticks.push(tick);
    tickOffsets.push(offset);
  }
  const marksById = new Map<string, HTMLElement>();
  return {
    element,
    setHeading: (bearingDegrees: number, marks: readonly CompassMark[]) => {
      const heading = ((bearingDegrees % 360) + 360) % 360;
      // One tick every fifteen degrees across the visible span, with a cardinal
      // letter where the heading falls on one.
      for (const [index, offset] of tickOffsets.entries()) {
        const tick = ticks[index];
        if (tick === undefined) continue;
        const bearing = (((heading + offset) % 360) + 360) % 360;
        const cardinalIndex = Math.round(bearing / 90) % 4;
        const isCardinal = Math.abs(bearing - cardinalIndex * 90) < 0.5;
        tick.textContent = isCardinal ? (cardinals[cardinalIndex] ?? "") : "";
        tick.classList.toggle("e-compass__tick--cardinal", isCardinal);
      }
      const live = new Set<string>();
      for (const mark of marks) {
        const delta = ((mark.bearing - heading + 540) % 360) - 180;
        const visible = Math.abs(delta) <= COMPASS_SPAN / 2;
        let node = marksById.get(mark.id);
        if (!visible) {
          if (node !== undefined) node.hidden = true;
          continue;
        }
        if (node === undefined) {
          node = el(doc, "span", "e-compass__mark", mark.label);
          strip.append(node);
          marksById.set(mark.id, node);
        }
        if (node.textContent !== mark.label) node.textContent = mark.label;
        node.hidden = false;
        node.style.insetInlineStart = `${String(((delta + COMPASS_SPAN / 2) / COMPASS_SPAN) * 100)}%`;
        live.add(mark.id);
      }
      for (const [id, node] of marksById) if (!live.has(id)) node.hidden = true;
    },
  };
};

/* ---- segmented control -------------------------------------------------- */

/**
 * A row of choices where exactly one is taken.
 *
 * Distinct from tabs on purpose: tabs change what the panel shows, a segmented
 * control changes a value in it. Rendering a value choice as a second tab strip
 * inside a tabbed panel put two identical rows of underlined labels on top of
 * each other, and nothing in the picture said which row was which.
 */
export interface Segmented {
  readonly element: HTMLElement;
  setActive(id: string): void;
}

export const createSegmented = (
  doc: Document,
  options: {
    items: readonly { readonly id: string; readonly label: string }[];
    activeId: string;
    onSelect: (id: string) => void;
  },
): Segmented => {
  const element = el(doc, "div", "e-seg");
  element.setAttribute("role", "radiogroup");
  const buttons = new Map<string, HTMLButtonElement>();
  for (const item of options.items) {
    const button = el(doc, "button", "e-seg__option", item.label);
    button.type = "button";
    button.setAttribute("role", "radio");
    button.setAttribute("aria-checked", item.id === options.activeId ? "true" : "false");
    button.addEventListener("click", () => {
      options.onSelect(item.id);
    });
    buttons.set(item.id, button);
    element.append(button);
  }
  return {
    element,
    setActive: (id: string) => {
      for (const [key, button] of buttons) button.setAttribute("aria-checked", key === id ? "true" : "false");
    },
  };
};

/* ---- scrim -------------------------------------------------------------- */

/**
 * The world, dimmed, behind anything modal.
 *
 * A panel at 93% opacity over a scene with a pale sky in it is not opaque: 7%
 * of a sky 200 luminance units brighter than the ground arrives as a visible
 * rectangle whose edges are the panel's and the horizon's. Raising the panel's
 * alpha fixes that by making the panel a rectangle, which is the material
 * deleted rather than repaired.
 *
 * So the world is dimmed instead, once, by this: one quad behind whatever is
 * open. Then the 7% that comes through is 7% of something nearly uniform, the
 * panel reads the same wherever it sits, and the player can see that the game
 * has stopped taking input. It is one component rather than a property of each
 * panel, because a panel that has to remember to dim the world will forget.
 */
export const createScrim = (doc: Document): HTMLElement => {
  // The scrim is the one the layers already use: a radial and a linear gradient,
  // darkest at the bottom, animated in by the layer it sits in. Reusing it keeps
  // one dimming treatment in the interface instead of two that will drift.
  const layer = el(doc, "div", "e-layer e-layer--shown");
  const element = el(doc, "div", "e-scrim");
  element.setAttribute("aria-hidden", "true");
  layer.append(element);
  return layer;
};

/* ---- readout ------------------------------------------------------------ */

/**
 * One instrument reading: a hairline label and a value in tabular numerals.
 *
 * The HUD is built from these rather than from a bespoke block, because the
 * screen that carries the player's state should be the same instrument
 * language as the menus. An empty value hides the whole reading instead of
 * leaving a label pointing at nothing.
 */
export interface Readout {
  readonly element: HTMLElement;
  setValue(value: string): void;
  setLabel(label: string): void;
}

export const createReadout = (doc: Document, label: string, value = ""): Readout => {
  const element = el(doc, "div", "e-readout");
  const labelEl = el(doc, "span", "e-readout__label", label);
  const valueEl = el(doc, "span", "e-readout__value e-num", value);
  element.append(labelEl, valueEl);
  const apply = (next: string): void => {
    valueEl.textContent = next;
    element.setAttribute("data-shown", next === "" ? "false" : "true");
  };
  apply(value);
  return {
    element,
    setValue: apply,
    setLabel: (next: string) => {
      labelEl.textContent = next;
    },
  };
};

/* ---- interaction prompt ------------------------------------------------ */

export interface Prompt {
  readonly element: HTMLElement;
  show(key: string, verb: string): void;
  hide(): void;
}

export const createPrompt = (doc: Document): Prompt => {
  const prompt = el(doc, "div", "e-prompt");
  prompt.setAttribute("data-shown", "false");
  const keycap = createKeycap(doc, "E");
  const verb = el(doc, "span", "e-prompt__verb");
  prompt.append(keycap, verb);
  return {
    element: prompt,
    show: (key: string, text: string) => {
      keycap.textContent = key;
      verb.textContent = text;
      prompt.setAttribute("data-shown", "true");
    },
    hide: () => prompt.setAttribute("data-shown", "false"),
  };
};

/* ---- subtitles --------------------------------------------------------- */

export interface SubtitleView {
  readonly element: HTMLElement;
  show(cue: { speaker: string; text: string; direction: "rtl" | "ltr" }): void;
  hide(): void;
  setScale(scale: number): void;
}

export const createSubtitleView = (doc: Document): SubtitleView => {
  const box = el(doc, "div", "e-sub");
  box.setAttribute("data-shown", "false");
  const speaker = el(doc, "span", "e-sub__speaker");
  const text = el(doc, "span", "e-sub__text");
  box.append(speaker, text);
  return {
    element: box,
    show: (cue) => {
      speaker.textContent = cue.speaker;
      text.textContent = cue.text;
      text.dir = cue.direction;
      box.setAttribute("data-shown", "true");
    },
    hide: () => box.setAttribute("data-shown", "false"),
    setScale: (scale: number) => box.style.setProperty("--e-sub-scale", String(scale)),
  };
};
