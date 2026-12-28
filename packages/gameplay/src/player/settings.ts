/**
 * Player settings (plan section 6.2): sensitivity, FOV, invert Y and head bob
 * are player-facing, so every value is clamped to a range the game can honour
 * rather than trusted from a settings file.
 */
export interface PlayerSettings {
  /** Multiplier on mouse look, 0.2 (slow) to 3.0 (fast). */
  readonly mouseSensitivity: number;
  /** Vertical field of view in degrees, 70 to 100. The story bible asks for 85-90. */
  readonly fov: number;
  readonly invertY: boolean;
  readonly headBob: boolean;
}

export const DEFAULT_PLAYER_SETTINGS: PlayerSettings = {
  mouseSensitivity: 1,
  fov: 87,
  invertY: false,
  headBob: true,
};

export const SENSITIVITY_RANGE = { min: 0.2, max: 3 } as const;
export const FOV_RANGE = { min: 70, max: 100 } as const;

const clamp = (value: number, min: number, max: number): number =>
  Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min;

/** Returns a settings object every consumer can rely on; never throws on bad input. */
export const sanitizePlayerSettings = (input: Partial<PlayerSettings> | undefined): PlayerSettings => {
  const merged = { ...DEFAULT_PLAYER_SETTINGS, ...(input ?? {}) };
  return {
    mouseSensitivity: clamp(merged.mouseSensitivity, SENSITIVITY_RANGE.min, SENSITIVITY_RANGE.max),
    fov: clamp(merged.fov, FOV_RANGE.min, FOV_RANGE.max),
    invertY: merged.invertY === true,
    headBob: merged.headBob !== false,
  };
};
