/**
 * Per-frame cost probe.
 *
 * The plan for LOD, streaming and effect tiers rests on numbers, so the numbers
 * come first: draw calls, primitives submitted, texture bytes resident on the
 * GPU, asset bytes fetched, and the frame time, recorded every frame and kept in
 * a ring the capture harness reads.
 *
 * This is measurement only. It changes nothing about how the frame is drawn.
 */

/** One frame of cost, as the harness records it. */
export interface FrameCost {
  /** Frames drawn since boot, so a gap in the log is visible. */
  readonly frame: number;
  /** Milliseconds between this frame and the previous one. */
  readonly frameTimeMs: number;
  /** Draw calls submitted in the previous frame, all passes. */
  readonly drawCalls: number;
  /** The share of those from the forward pass and from the shadow pass. */
  readonly drawCallsForward: number;
  readonly drawCallsShadow: number;
  /** Triangles, lines and points submitted in the previous frame. */
  readonly primitives: number;
  /**
   * Bytes of texture resident on the GPU. This is the number that decides
   * whether the scene is affordable: ten 2k material textures is 160 MB before
   * anything is drawn.
   */
  readonly textureBytes: number;
  /**
   * Bytes actually fetched from `assets/runtime/`, from the browser's own
   * resource timing. This is disk and network cost, not VRAM, and it is the
   * number zone streaming is meant to move.
   */
  readonly residentAssetBytes: number;
  /** How many drawn entities sit at each LOD tier. Tier 0 only until LOD lands. */
  readonly tiers: Readonly<Record<string, number>>;
}

/** How many frames the ring keeps. At 60 fps that is ten seconds. */
const RING_SIZE = 600;

interface CostGlobal {
  __ECHO_COST__?: FrameCost;
  __ECHO_COST_LOG__?: FrameCost[];
  /** Filled in by the LOD switch once it exists: entity id to tier. */
  __ECHO_TIER_OF__?: Record<string, number>;
  __ECHO_APP__?: { frameCount: number };
}

/** Bytes the browser fetched from the runtime asset tree. */
const fetchedAssetBytes = (): number => {
  if (typeof performance === "undefined" || typeof performance.getEntriesByType !== "function") return 0;
  let total = 0;
  for (const entry of performance.getEntriesByType("resource") as PerformanceResourceTiming[]) {
    if (!entry.name.includes("/assets/runtime/")) continue;
    total += entry.decodedBodySize || entry.transferSize || 0;
  }
  return total;
};

/** Bytes of texture currently on the GPU, summed across every registered texture. */
const textureBytes = (app: {
  graphicsDevice: { textures?: Iterable<{ gpuSize?: number }> };
}): number => {
  const textures = app.graphicsDevice.textures;
  if (textures === undefined || textures === null) return 0;
  let total = 0;
  for (const texture of textures) total += texture.gpuSize ?? 0;
  return total;
};

export interface CostProbe {
  /** The frames recorded so far, oldest first. */
  readonly frames: readonly FrameCost[];
  /** Stop recording. */
  stop(): void;
}

/**
 * Records one FrameCost per frame into `window.__ECHO_COST_LOG__` and leaves the
 * latest in `window.__ECHO_COST__`, so a capture tool reads a plain array out of
 * the page rather than scraping a HUD.
 */
export const attachCostProbe = (app: {
  stats: {
    drawCallCount: number;
    primitiveCount: number;
    drawCalls: { forward: number; shadow: number };
  };
  graphicsDevice: { textures?: Iterable<{ gpuSize?: number }> };
  on(event: string, callback: () => void): void;
  off(event: string, callback: () => void): void;
}): CostProbe => {
  const scope = globalThis as unknown as CostGlobal;
  const frames: FrameCost[] = [];
  scope.__ECHO_COST_LOG__ = frames;
  let last = performance.now();
  let frame = 0;

  const onFrameEnd = (): void => {
    const now = performance.now();
    const frameTimeMs = now - last;
    last = now;
    frame += 1;

    const tierOf = scope.__ECHO_TIER_OF__ ?? {};
    const tiers: Record<string, number> = {};
    const tierValues = Object.values(tierOf);
    if (tierValues.length === 0) {
      // No LOD yet: every drawn entity is tier 0, and saying so is better than
      // reporting an empty histogram that looks like nothing was drawn.
      tiers["0"] = scope.__ECHO_APP__?.frameCount ?? 0;
    } else {
      for (const tier of tierValues) tiers[String(tier)] = (tiers[String(tier)] ?? 0) + 1;
    }

    const cost: FrameCost = {
      frame,
      frameTimeMs: Math.round(frameTimeMs * 10) / 10,
      drawCalls: app.stats.drawCallCount,
      drawCallsForward: app.stats.drawCalls.forward,
      drawCallsShadow: app.stats.drawCalls.shadow,
      primitives: app.stats.primitiveCount,
      textureBytes: textureBytes(app),
      residentAssetBytes: fetchedAssetBytes(),
      tiers,
    };
    scope.__ECHO_COST__ = cost;
    frames.push(cost);
    if (frames.length > RING_SIZE) frames.shift();
  };

  app.on("frameend", onFrameEnd);
  return {
    frames,
    stop: () => app.off("frameend", onFrameEnd),
  };
};
