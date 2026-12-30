/**
 * How much of the frame the renderer is allowed to do.
 *
 * The scene used to have one switch: a `CameraFrame` or no `CameraFrame`. That is
 * not a quality setting, it is two different renderers - with the frame there is
 * SSAO, bloom, TAA, a depth map and the frame's own ACES pass; without it there is
 * a plain camera render and nothing else. Every capture in this project runs on a
 * software rasteriser and so took the plain path, which means the full chain has
 * only ever run on a player's GPU and has never been timed.
 *
 * So: named presets that resolve to a SET of stages, each stage independently
 * overridable underneath, and a rule that a software renderer always resolves to
 * `off` - the captures keep measuring what they have always measured.
 */

export type QualityPreset = "full" | "reduced" | "off";

/** The stages a frame can have, in the order auto drops them when it is over budget. */
export const QUALITY_STAGE_ORDER = ["ssao", "bloom", "taa"] as const;

export type QualityStage = (typeof QUALITY_STAGE_ORDER)[number];

export interface QualityStages {
  /** Whether a CameraFrame exists at all. Without it, the rest cannot be on. */
  readonly frame: boolean;
  readonly ssao: boolean;
  readonly bloom: boolean;
  readonly taa: boolean;
  /** The frame's tonemap pass. `none` leaves the camera's own mapping in charge. */
  readonly tonemap: "aces" | "none";
}

export const QUALITY_PRESETS: Readonly<Record<QualityPreset, QualityStages>> = {
  full: { frame: true, ssao: true, bloom: true, taa: true, tonemap: "aces" },
  reduced: { frame: true, ssao: false, bloom: false, taa: false, tonemap: "aces" },
  off: { frame: false, ssao: false, bloom: false, taa: false, tonemap: "none" },
};

export const isQualityPreset = (value: string | null | undefined): value is QualityPreset =>
  value === "full" || value === "reduced" || value === "off";

export interface QualityRequest {
  /** What the URL or the settings asked for. Unknown values fall back to the default. */
  readonly requested?: string | null;
  /** Whether the renderer is a software rasteriser, which always resolves to `off`. */
  readonly software: boolean;
  /** Per-stage overrides, applied after the preset. */
  readonly overrides?: Partial<Record<QualityStage, boolean>>;
}

/**
 * Resolve a request into the stages to run.
 *
 * The order matters and is the whole design: the renderer's ceiling first, because
 * a software rasteriser cannot be argued with and the captures depend on it; then
 * the preset, so a preset is a choice rather than a hardcoded bundle; then the
 * per-stage overrides, so a stage can be switched off under any preset without
 * inventing a fourth one.
 */
export const resolveQuality = (request: QualityRequest): QualityStages => {
  if (request.software) return QUALITY_PRESETS.off;
  const preset = isQualityPreset(request.requested) ? request.requested : "full";
  const stages = QUALITY_PRESETS[preset];
  if (!stages.frame) return stages;
  const overrides = request.overrides ?? {};
  return {
    frame: true,
    ssao: overrides.ssao ?? stages.ssao,
    bloom: overrides.bloom ?? stages.bloom,
    taa: overrides.taa ?? stages.taa,
    tonemap: stages.tonemap,
  };
};

/**
 * Drop one stage, in order, for an auto downgrade.
 *
 * Returns null when there is nothing left to drop: the frame's ACES pass is the
 * floor, because without it the scene is gamma-encoded linear HDR and the sky
 * clips - that is not a quality setting, it is a correctness one.
 */
export const dropStage = (stages: QualityStages): { stages: QualityStages; dropped: QualityStage | null } => {
  for (const stage of QUALITY_STAGE_ORDER) {
    if (stages[stage]) {
      return { stages: { ...stages, [stage]: false }, dropped: stage };
    }
  }
  return { stages, dropped: null };
};
