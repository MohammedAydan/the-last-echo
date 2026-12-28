/**
 * Runtime entry point shared by the browser dev build and the Tauri shell.
 * Boot order is fixed: data contract -> scene -> engine start. Nothing renders
 * before the level has passed validation.
 */
import { Application, FILLMODE_FILL_WINDOW, RESOLUTION_AUTO } from "playcanvas";
import type { ContractIssue } from "@echo/shared-contracts";
import type { ResolvedLevel } from "@echo/level-loader";
import { loadRuntimeData } from "./level-source.js";
import { createPhase0Interactions } from "@echo/gameplay";
import { buildScene, type SceneHandle } from "./scene.js";
import { installBenchApi, type BenchApi } from "./bench/harness.js";
import { captureEnvironment } from "./bench/collector.js";

export interface AppStatus {
  readonly state: "booting" | "ready" | "error";
  readonly levelId: string | null;
  readonly entityCount: number;
  readonly frameCount: number;
  readonly issues: readonly ContractIssue[];
  readonly warnings: readonly ContractIssue[];
  readonly glRenderer: string | null;
}

/** The live object behind window.__ECHO_APP__; one reference, mutated in place. */
interface MutableAppStatus {
  state: "booting" | "ready" | "error";
  levelId: string | null;
  entityCount: number;
  frameCount: number;
  issues: readonly ContractIssue[];
  warnings: readonly ContractIssue[];
  glRenderer: string | null;
}

export class GameBootError extends Error {
  constructor(
    message: string,
    readonly issues: readonly ContractIssue[],
  ) {
    super(message);
    this.name = "GameBootError";
  }
}

export interface BootOptions {
  readonly canvas: HTMLCanvasElement;
  /** Path inside data/levels/, default giza/GIZA_FIELD_BASE.level.json. */
  readonly levelFile?: string;
  /** Release builds set this so a pending asset fails the boot. */
  readonly requireReadyAssets?: boolean;
}

export interface GameHandle {
  readonly app: Application;
  readonly level: ResolvedLevel;
  readonly scene: SceneHandle;
  readonly bench: BenchApi;
  readonly status: AppStatus;
  dispose(): void;
}

const publishStatus = (status: MutableAppStatus): void => {
  window.__ECHO_APP__ = status;
};

export const mountGame = async (options: BootOptions): Promise<GameHandle> => {
  const status: MutableAppStatus = {
    state: "booting",
    levelId: null,
    entityCount: 0,
    frameCount: 0,
    issues: [],
    warnings: [],
    glRenderer: null,
  };
  publishStatus(status);

  const interactions = createPhase0Interactions();
  const data = await loadRuntimeData({
    levelFile: options.levelFile ?? "giza/GIZA_FIELD_BASE.level.json",
    interactions,
    ...(options.requireReadyAssets === undefined ? {} : { requireReadyAssets: options.requireReadyAssets }),
  });

  if (!data.ok) {
    status.state = "error";
    status.issues = data.error;
    throw new GameBootError(
      `level data failed validation: ${data.error.map((problem) => `${problem.path} ${problem.code}`).join("; ")}`,
      data.error,
    );
  }

  // Capture mode (?capture=1) keeps the drawing buffer so a screenshot tool can
  // read pixels after the frame. It is off for normal play.
  const captureMode = new URLSearchParams(window.location.search).has("capture");
  const app = new Application(options.canvas, {
    graphicsDeviceOptions: { preserveDrawingBuffer: captureMode },
  });
  app.setCanvasFillMode(FILLMODE_FILL_WINDOW);
  app.setCanvasResolution(RESOLUTION_AUTO);
  window.addEventListener("resize", () => app.resizeCanvas());

  const scene = buildScene(app, data.value.level);

  app.on("update", () => {
    status.frameCount += 1;
  });

  app.start();

  status.glRenderer = captureEnvironment(app, options.canvas).glRenderer;

  const bench = installBenchApi({
    app,
    canvas: options.canvas,
    levelId: data.value.level.manifest.levelId,
    entityCount: data.value.level.entities.length,
  });

  status.state = "ready";
  status.levelId = data.value.level.manifest.levelId;
  status.entityCount = data.value.level.entities.length;
  status.warnings = data.value.warnings;

  return {
    app,
    level: data.value.level,
    scene,
    bench,
    status,
    dispose: () => {
      app.destroy();
      scene.dispose();
    },
  };
};
