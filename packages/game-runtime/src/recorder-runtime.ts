/**
 * The recorder in the world: DOM panel, input, the mic path and the puzzles.
 *
 * It drives the pure Recorder state machine from @echo/gameplay and the Web
 * Audio graph from audio-runtime. What the "microphone" hears is what the world
 * is actually playing right now: the recorder reads the audio runtime's own
 * event log, so a recorded pulse is the pulse the player heard, not a value a
 * test could type in.
 */
import type { Application } from "playcanvas";
import {
  ECHO_PUZZLES,
  PuzzleSession,
  Recorder,
  setRecorderInteractionHost,
  type CaptureSample,
  type RecorderClip,
  type RecorderNoise,
  type RecorderSnapshot,
  type RecorderState,
} from "@echo/gameplay";
import { INTERACTION_RAN_EVENT, type InteractionId, type StoryEvent, type Vec3, type RecordingId } from "@echo/shared-contracts";
import type { AudioRuntime } from "./audio-runtime.js";
import type { PlayerRuntime } from "./player-runtime.js";
import type { ResolvedLevel } from "@echo/level-loader";
import type { InteractionResult } from "@echo/gameplay";
import { soundsForInteraction } from "@echo/gameplay";

export interface RecorderRuntimeSnapshot {
  readonly recorder: RecorderSnapshot;
  readonly activePuzzle: string;
  readonly solved: readonly string[];
  readonly noises: readonly RecorderNoise[];
  readonly lastFeedback: string;
  readonly panelText: string;
}

export interface RecorderRuntime {
  snapshot(): RecorderRuntimeSnapshot;
  press(): void;
  release(): void;
  cycleFilter(): void;
  playAtCrosshair(): void;
  selectClip(index: number): void;
  answer(puzzleId: string, value: string): boolean;
  /** Clips and selection for the save contract. */
  clips(): { clips: readonly RecorderClip[]; selected: RecordingId | null };
  /** Puts saved clips back. */
  restore(clips: readonly RecorderClip[], selected: string | null): void;
  dispose(): void;
}

export interface RecorderRuntimeOptions {
  readonly app: Application;
  readonly level: ResolvedLevel;
  readonly audio: AudioRuntime;
  readonly player: PlayerRuntime;
  readonly document?: Document;
}

const PANEL_ID = "echo-recorder";
/** How long a sound stays "recent" for the microphone path, in ms. */
const MIC_WINDOW_MS = 450;

const el = <K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className?: string): HTMLElementTagNameMap[K] => {
  const node = doc.createElement(tag);
  if (className !== undefined) node.className = className;
  return node;
};

export const createRecorderRuntime = (options: RecorderRuntimeOptions): RecorderRuntime => {
  const doc = options.document ?? document;
  const { audio, player, level } = options;

  const puzzleSession = new PuzzleSession();
  const noises: RecorderNoise[] = [];
  const storyEvents: StoryEvent[] = [];
  let lastFeedback = "";
  let activePuzzle = ECHO_PUZZLES[0]?.id ?? "";
  const strikeOrder: string[] = [];

  const storySink = (events: readonly StoryEvent[]): void => {
    storyEvents.push(...events);
    const hook = window.__ECHO_STORY__;
    if (hook !== undefined) hook.applyAll(events);
  };

  const recorder = new Recorder({
    clock: () => performance.now() / 1000,
    position: () => {
      const snapshot = player.snapshot();
      return [snapshot.position[0], snapshot.position[1], snapshot.position[2]] as Vec3;
    },
    hooks: {
      onNoise: (noise) => {
        noises.push(noise);
        window.__ECHO_THREAT__?.hearNoise(noise.kind, noise.intensity, noise.position, noise.decoy);
      },
      onCue: (cue) => {
        audio.playEvent(cue.event);
      },
      onStoryEvents: storySink,
      onClip: () => {
        render();
      },
      onState: (state) => {
        if (state === "recording") lastFeedback = "بيسجّل…";
        render();
      },
    },
  });

  // ---- the microphone path ----
  const nearestReflection = (position: Vec3): number | null => {
    let best: { distance: number; reflection: number } | null = null;
    for (const puzzle of ECHO_PUZZLES) {
      if (puzzle.reflectionMs === undefined) continue;
      const entity = level.entities.find((candidate) => candidate.id === puzzle.stationId);
      if (entity === undefined) continue;
      const distance = Math.hypot(
        entity.position[0] - position[0],
        entity.position[1] - position[1],
        entity.position[2] - position[2],
      );
      if (distance > 8) continue;
      if (best === null || distance < best.distance) best = { distance, reflection: puzzle.reflectionMs };
    }
    return best?.reflection ?? null;
  };

  const captureSample = (): CaptureSample => {
    const snapshot = audio.snapshot();
    const listener = snapshot.listener;
    const now = snapshot.nowMs;
    let level = 0;
    let cutoff = 20000;
    for (const event of snapshot.lastEvents) {
      if (now - event.atMs > MIC_WINDOW_MS) continue;
      const proximity = Math.max(0, 1 - event.distance / 25);
      const contribution = Math.min(1, event.gain * 6) * (0.4 + proximity * 0.6);
      if (contribution > level) {
        level = contribution;
        cutoff = event.cutoffHz;
      }
    }
    const brightness = Math.min(1, cutoff / 20000);
    return {
      level: Math.min(1, level),
      low: Math.min(1, level * (1.15 - brightness * 0.5)),
      mid: Math.min(1, level * 0.8),
      high: Math.min(1, level * brightness),
      echoDelayMs: level > 0.02 ? nearestReflection([listener[0], listener[1], listener[2]]) : null,
    };
  };

  // ---- panel ----
  const panel = el(doc, "div", "recorder-panel");
  panel.id = PANEL_ID;
  const header = el(doc, "div", "recorder-header");
  const stateLine = el(doc, "span", "recorder-state");
  const meter = el(doc, "div", "recorder-meter");
  const meterFill = el(doc, "div", "recorder-meter-fill");
  meter.append(meterFill);
  header.append(stateLine, meter);
  const wave = el(doc, "canvas", "recorder-wave");
  wave.width = 240;
  wave.height = 48;
  const analysis = el(doc, "div", "recorder-analysis");
  const clipList = el(doc, "div", "recorder-clips");
  const puzzleBox = el(doc, "div", "recorder-puzzle");
  const feedbackLine = el(doc, "div", "recorder-feedback");
  const helpLine = el(doc, "div", "recorder-help");
  helpLine.textContent = "R تسجيل · P تشغيل عند المؤشر · F مرشح · ١-٤ اختيار مقطع · E تفاعل";
  panel.append(header, wave, analysis, clipList, puzzleBox, feedbackLine, helpLine);
  doc.body.append(panel);

  const waveContext = wave.getContext("2d");

  const stateLabel = (state: RecorderState): string => {
    switch (state) {
      case "arming":
        return "بيستعد…";
      case "recording":
        return "بيسجّل…";
      case "captured":
        return "مسجّل";
      case "playing":
        return "بيشغّل";
      default:
        return "جاهز";
    }
  };

  const drawWave = (clips: readonly RecorderClip[], progress: number): void => {
    if (waveContext === null) return;
    waveContext.clearRect(0, 0, wave.width, wave.height);
    waveContext.fillStyle = "rgba(201, 182, 143, 0.12)";
    waveContext.fillRect(0, 0, wave.width, wave.height);
    const latest = clips.at(-1);
    waveContext.strokeStyle = "#c9b68f";
    waveContext.lineWidth = 1.5;
    waveContext.beginPath();
    const bars = 60;
    for (let index = 0; index < bars; index += 1) {
      const seed = Math.sin((index + 1) * (latest?.peak ?? 0.4) * 12.9898) * 43758.5453;
      const magnitude = Math.abs(seed - Math.floor(seed)) * (latest?.peak ?? 0.4) * (0.4 + progress * 0.6);
      const x = (index / bars) * wave.width;
      const height = Math.max(1, magnitude * wave.height);
      waveContext.moveTo(x, wave.height / 2 - height / 2);
      waveContext.lineTo(x, wave.height / 2 + height / 2);
    }
    waveContext.stroke();
    if (progress > 0) {
      waveContext.fillStyle = "rgba(224, 122, 95, 0.7)";
      waveContext.fillRect(0, wave.height - 3, wave.width * progress, 3);
    }
  };

  const renderPuzzle = (): void => {
    puzzleBox.innerHTML = "";
    const puzzle = ECHO_PUZZLES.find((candidate) => candidate.id === activePuzzle);
    if (puzzle === undefined) return;
    const tabs = el(doc, "div", "recorder-tabs");
    for (const candidate of ECHO_PUZZLES) {
      const tab = el(doc, "button", `recorder-tab${candidate.id === puzzle.id ? " is-active" : ""}`);
      tab.textContent = `${candidate.titleAr}${puzzleSession.isSolved(candidate.id) ? " ✓" : ""}`;
      tab.addEventListener("click", () => {
        activePuzzle = candidate.id;
        render();
      });
      tabs.append(tab);
    }
    puzzleBox.append(tabs);

    const title = el(doc, "div", "recorder-puzzle-title");
    const solved = puzzleSession.isSolved(puzzle.id);
    title.textContent = `${puzzle.titleAr}${solved ? " ✓" : ""}`;
    puzzleBox.append(title);

    const clue = el(doc, "div", "recorder-clue");
    clue.textContent = puzzle.alternatives.map((alternative) => `${alternative.channel === "text" ? "نص" : "مشهد"}: ${alternative.clue}`).join(" · ");
    puzzleBox.append(clue);

    for (const choice of puzzle.choices) {
      const button = el(doc, "button", "recorder-choice");
      button.textContent = choice.labelAr;
      button.addEventListener("click", () => {
        answer(puzzle.id, choice.value);
      });
      puzzleBox.append(button);
    }
  };

  const render = (): void => {
    const snapshot = recorder.snapshot();
    stateLine.textContent = `${stateLabel(snapshot.state)} · ${snapshot.filter === "low" ? "منخفض" : snapshot.filter === "high" ? "مرتفع" : "متوسط"}`;
    meterFill.style.width = `${Math.round(snapshot.level * 100)}%`;
    drawWave(snapshot.clips, snapshot.recordingProgress);

    const lines = [
      `المقاطع: ${snapshot.clips.length}/${snapshot.capacity}`,
      `الاتجاه: ${snapshot.state === "captured" ? "—" : "—"}`,
      `زمن الارتداد: ${snapshot.echoDelayMs === null ? "—" : `${snapshot.echoDelayMs} مللي`}`,
    ];
    analysis.textContent = lines.join(" · ");

    clipList.innerHTML = "";
    snapshot.clips.forEach((clip, index) => {
      const row = el(doc, "button", `recorder-clip${snapshot.selected === clip.id ? " is-selected" : ""}`);
      row.textContent = `${clip.id} · ${clip.durationSeconds.toFixed(1)}ث · ${(clip.rms * 100).toFixed(0)}%`;
      row.addEventListener("click", () => {
        recorder.select(index);
        render();
      });
      clipList.append(row);
    });

    renderPuzzle();
    feedbackLine.textContent = lastFeedback;
  };

  // ---- actions ----
  const answer = (puzzleId: string, value: string): boolean => {
    const result = puzzleSession.attempt(puzzleId, value);
    lastFeedback = result.feedbackAr;
    if (result.solved) {
      const puzzle = ECHO_PUZZLES.find((candidate) => candidate.id === puzzleId);
      if (puzzle !== undefined) {
        audio.playEvent("audio.ui.tick");
        storySink([{ type: "echo.responded" }]);
      }
    } else {
      audio.playEvent("audio.recorder.filter");
    }
    render();
    return result.solved;
  };

  const playAtCrosshair = (): void => {
    const snapshot = player.snapshot();
    const forward: Vec3 = [-Math.sin(snapshot.yaw) * Math.cos(snapshot.pitch), Math.sin(snapshot.pitch), -Math.cos(snapshot.yaw) * Math.cos(snapshot.pitch)];
    const position: Vec3 = [
      snapshot.position[0] + forward[0] * 2.5,
      snapshot.position[1] + 1.2,
      snapshot.position[2] + forward[2] * 2.5,
    ];
    const request = recorder.play(position);
    if (request === null) {
      lastFeedback = "مفيش مقطع متسجل — اضغط R الأول.";
      render();
      return;
    }
    audio.playRecording({ assetId: "audio.recorder.play", position, gainDb: 0 });
    // Play back what was captured: the nearest station's own sound, so the
    // decoy is the sound the player recorded and the threat hears a voice.
    const clip = recorder.selected();
    if (clip !== null) {
      for (const puzzle of ECHO_PUZZLES) {
        const entity = level.entities.find((candidate) => candidate.id === puzzle.stationId);
        if (entity === undefined) continue;
        const distance = Math.hypot(
          entity.position[0] - clip.position[0],
          entity.position[2] - clip.position[2],
        );
        if (distance > 6) continue;
        audio.playEvent("audio.puzzle.pulse", { position, gainDb: -2 });
        break;
      }
    }
    lastFeedback = `التسجيل اشتغل عند ${position[0].toFixed(1)}، ${position[2].toFixed(1)} — المُنصِت سمع صوت بشري هناك.`;
    render();
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.repeat) return;
    switch (event.code) {
      case "KeyR":
        recorder.press();
        break;
      case "KeyF":
        recorder.cycleFilter();
        render();
        break;
      case "KeyP":
        playAtCrosshair();
        break;
      case "Digit1":
      case "Digit2":
      case "Digit3":
      case "Digit4": {
        const index = Number(event.code.slice(-1)) - 1;
        if (recorder.select(index) !== null) render();
        break;
      }
      default:
        break;
    }
  };
  const onKeyUp = (): void => {
    // R toggles: the take ends on the next press, not on key release, so a tap
    // does not cancel the recording the player just started.
  };
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);

  // E on a station: pulse it, strike it, or inspect the gate.
  const nearestStation = (wanted?: InteractionId): { id: InteractionId; entityId: string } | null => {
    const snapshot = player.snapshot();
    const eye: Vec3 = [snapshot.position[0], snapshot.position[1] + 1.6, snapshot.position[2]];
    let best: { distance: number; id: InteractionId; entityId: string } | null = null;
    for (const entity of level.entities) {
      if (!entity.interactive || entity.interactionId === undefined) continue;
      if (wanted !== undefined && entity.interactionId !== wanted) continue;
      const distance = Math.hypot(entity.position[0] - eye[0], entity.position[1] - eye[1], entity.position[2] - eye[2]);
      if (distance > 4.5) continue;
      if (best === null || distance < best.distance) {
        best = { distance, id: entity.interactionId as InteractionId, entityId: entity.id };
      }
    }
    return best === null ? null : { id: best.id, entityId: best.entityId };
  };

  const interactWith = (entityId: string): void => {
    const entity = level.entities.find((candidate) => candidate.id === entityId);
    if (entity === undefined) return;
    const position: Vec3 = [entity.position[0], entity.position[1] + 1, entity.position[2]];
    if (entityId.startsWith("calibration_wall")) {
      // A pulse and its delayed reflection: the two copies are what the player
      // (or the number on the panel) compares.
      audio.playEvent("audio.puzzle.pulse", { position });
      const puzzle = ECHO_PUZZLES.find((candidate) => candidate.id === "wall_calibration");
      const delay = (puzzle?.reflectionMs ?? 140) / 1000;
      window.setTimeout(() => audio.playEvent("audio.puzzle.pulse", { position, gainDb: -9 }), delay * 1000);
      const label = entityId.endsWith("_a") ? "الجدار أ" : entityId.endsWith("_b") ? "الجدار ب" : "الجدار ج";
      lastFeedback = `${label}: نبضة + ارتداد بعد ${puzzle?.reflectionMs ?? 140} مللي`;
    } else if (entityId.startsWith("vessel_")) {
      const material = entityId.replace("vessel_", "");
      const event = `audio.puzzle.strike.${material}`;
      audio.playEvent(event, { position });
      strikeOrder.push(material);
      const labels: Record<string, string> = { metal: "معدن", clay: "فخار", stone: "حجر" };
      lastFeedback = `ضربت ${labels[material] ?? material}. الترتيب: ${strikeOrder.map((id) => labels[id] ?? id).join(" ← ")}`;
      if (strikeOrder.length >= 3) {
        const order = strikeOrder.slice(-3).join(",");
        const solved = answer("three_vessels", order);
        if (!solved) lastFeedback = `الترتيب: ${strikeOrder.slice(-3).map((id) => labels[id] ?? id).join(" ← ")} — مش هو. قارن مع وصف سلمى على الشاشة.`;
        strikeOrder.length = 0;
      }
    } else if (entityId === "decoy_gate") {
      audio.playEvent("audio.puzzle.gate", { position });
      lastFeedback = "البوابة بتزيق. سجّل صوت وحطه بعيد، أو اتسلل من الجدار الغربي.";
    }
    render();
  };

  setRecorderInteractionHost({
    handle: async (id: InteractionId): Promise<InteractionResult> => {
      // The interaction runtime owns the E key; this only decides what the
      // station that was looked at actually does.
      const station = nearestStation(id);
      if (station !== null) interactWith(station.entityId);
      return { kind: "handled", events: [] };
    },
  });


  // One hook gives every interaction its sound, wherever the handler lives.
  const onInteraction = (payload: { interactionId?: string }): void => {
    const sound = soundsForInteraction(payload.interactionId ?? "");
    if (sound === undefined) return;
    const snapshot = player.snapshot();
    const position: Vec3 = [snapshot.position[0], snapshot.position[1] + 1.2, snapshot.position[2]];
    audio.playEvent(sound.enter, { position });
    if (sound.exit !== undefined) {
      window.setTimeout(() => audio.playEvent(sound.exit as string, { position }), 450);
    }
  };
  options.app.on(INTERACTION_RAN_EVENT, onInteraction);

  const tick = (dt: number): void => {
    recorder.tick(dt, captureSample());
  };
  options.app.on("update", tick);

  render();

  const api: RecorderRuntime = {
    snapshot: () => ({
      recorder: recorder.snapshot(),
      activePuzzle,
      solved: puzzleSession.solved(),
      noises: [...noises],
      lastFeedback,
      panelText: panel.textContent ?? "",
    }),
    press: () => recorder.press(),
    release: () => recorder.release(),
    cycleFilter: () => {
      recorder.cycleFilter();
      render();
    },
    playAtCrosshair,
    selectClip: (index: number) => {
      recorder.select(index);
      render();
    },
    answer,
    clips: () => {
      const snapshot = recorder.snapshot();
      return { clips: snapshot.clips, selected: snapshot.selected as RecordingId | null };
    },
    restore: (clips, selected) => {
      recorder.restore(clips, selected);
      render();
    },
    dispose: () => {
      options.app.off("update", tick);
      options.app.off(INTERACTION_RAN_EVENT, onInteraction);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      setRecorderInteractionHost(null);
      panel.remove();
    },
  };

  window.__ECHO_RECORDER__ = api;
  void activePuzzle;
  return api;
};
