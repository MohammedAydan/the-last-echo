/**
 * The recorder's own panel: the mechanic's interface, on the same components.
 *
 * It was a developer tool in the corner of every frame — a grid of controls with
 * no hierarchy. It is now a panel from the library: a status row, a level meter,
 * the waveform, the clip shelf, the puzzle tabs and the keybinds, all on the same
 * tokens as the menus. The element ids and the `recorder-*` class names stay,
 * because the deaf-playthrough check drives this panel by clicking it and that
 * check is the proof a puzzle does not need hearing.
 */
import { createKeycap, createMeter, createTabs, el, ticks } from "./components.js";

export interface RecorderClipView {
  readonly id: string;
  readonly label: string;
  readonly selected: boolean;
}

export interface RecorderPanelView {
  readonly state: string;
  readonly filter: string;
  readonly level: number;
  readonly progress: number;
  readonly clips: readonly RecorderClipView[];
  readonly capacity: number;
  readonly echo: string;
  readonly feedback: string;
  readonly puzzles: readonly { readonly id: string; readonly title: string; readonly solved: boolean }[];
  readonly activePuzzle: string;
  readonly clue: string;
  readonly choices: readonly { readonly label: string; readonly value: string }[];
  readonly help: readonly { readonly key: string; readonly label: string }[];
}

export interface RecorderPanel {
  readonly element: HTMLElement;
  render(view: RecorderPanelView): void;
  /**
   * The panel is the calibration surface, and calibration is something a player
   * does deliberately: it opens on the recorder key and closes again. The
   * resting HUD carries the two things the mechanic runs on, so the panel is
   * closed by default rather than permanently over a third of the world.
   */
  setOpen(open: boolean): void;
  isOpen(): boolean;
}

export const createRecorderPanel = (
  doc: Document,
  options: {
    onSelectPuzzle: (id: string) => void;
    onSelectClip: (index: number) => void;
    onChoose: (puzzleId: string, value: string) => void;
  },
): RecorderPanel => {
  const panel = el(doc, "div", "e-panel e-recorder");
  panel.id = "echo-recorder";
  let open = false;
  panel.hidden = true;
  panel.append(...ticks(doc));

  const head = el(doc, "div", "e-strip__head");
  const stateLine = el(doc, "span", "e-strip__state");
  const meter = createMeter(doc, "oxide");
  meter.element.style.flex = "1";
  head.append(stateLine, meter.element);

  const wave = el(doc, "canvas", "e-strip__wave");
  wave.width = 272;
  wave.height = 44;
  const context = wave.getContext("2d");

  const analysis = el(doc, "div", "e-hud__line e-num");
  const clips = el(doc, "div", "e-strip__clips");
  const tabsBox = el(doc, "div");
  const title = el(doc, "div", "e-strip__state");
  const clue = el(doc, "div", "e-hud__line");
  const choices = el(doc, "div", "e-strip__clips");
  const feedback = el(doc, "div", "e-prompt__verb");
  feedback.style.minHeight = "1.2em";
  const help = el(doc, "div", "e-strip__help");

  panel.append(head, wave, analysis, clips, tabsBox, title, clue, choices, feedback, help);

  const draw = (level: number, progress: number): void => {
    if (context === null) return;
    context.clearRect(0, 0, wave.width, wave.height);
    context.strokeStyle = "rgba(232, 223, 202, 0.55)";
    context.lineWidth = 1;
    context.beginPath();
    const bars = 68;
    for (let index = 0; index < bars; index += 1) {
      const seed = Math.sin((index + 1) * 12.9898) * 43758.5453;
      const noise = Math.abs(seed - Math.floor(seed));
      const height = Math.max(1, noise * Math.max(0.06, level) * wave.height * 0.9);
      const x = (index / bars) * wave.width;
      context.moveTo(x, wave.height / 2 - height / 2);
      context.lineTo(x, wave.height / 2 + height / 2);
    }
    context.stroke();
    if (progress > 0) {
      context.fillStyle = "rgba(194, 86, 60, 0.8)";
      context.fillRect(0, wave.height - 2, wave.width * Math.min(1, progress), 2);
    }
  };

  return {
    element: panel,
    setOpen: (next: boolean) => {
      open = next;
      panel.hidden = !next;
    },
    isOpen: () => open,
    render: (view) => {
      stateLine.textContent = `${view.state} · ${view.filter}`;
      meter.set(view.level);
      draw(view.level, view.progress);
      analysis.textContent = `المقاطع ${view.clips.length}/${view.capacity} · الارتداد ${view.echo}`;

      clips.replaceChildren(
        ...view.clips.map((clip, index) => {
          const row = el(doc, "button", "e-strip__clip recorder-clip", clip.label);
          row.type = "button";
          row.setAttribute("data-selected", String(clip.selected));
          if (clip.selected) row.classList.add("is-selected");
          row.addEventListener("click", () => options.onSelectClip(index));
          return row;
        }),
      );

      const tabs = createTabs(doc, {
        items: view.puzzles.map((puzzle) => ({
          id: puzzle.id,
          label: `${puzzle.title}${puzzle.solved ? " ✓" : ""}`,
        })),
        activeId: view.activePuzzle,
        onSelect: options.onSelectPuzzle,
      });
      for (const button of Array.from(tabs.element.querySelectorAll("button"))) button.classList.add("recorder-tab");
      tabsBox.replaceChildren(tabs.element);

      const puzzle = view.puzzles.find((candidate) => candidate.id === view.activePuzzle);
      title.textContent = `${puzzle?.title ?? ""}${puzzle?.solved === true ? " ✓" : ""}`;
      clue.textContent = view.clue;
      choices.replaceChildren(
        ...view.choices.map((choice) => {
          const button = el(doc, "button", "e-strip__clip recorder-choice", choice.label);
          button.type = "button";
          button.addEventListener("click", () => options.onChoose(view.activePuzzle, choice.value));
          return button;
        }),
      );
      feedback.textContent = view.feedback;
      help.replaceChildren(
        ...view.help.map((item) => {
          const line = el(doc, "span");
          line.append(createKeycap(doc, item.key), el(doc, "span", undefined, item.label));
          return line;
        }),
      );
    },
  };
};
