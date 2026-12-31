/**
 * The assets the capture audio check measures.
 *
 * The list lives here, apart from the check, so a unit test can read it without
 * a browser. On the two nights of 29 and 30 December the check failed on two
 * ids that the runtime does not have: `audio.footstep.sand_v1` has no file in
 * the repository at all, and `audio.ambience.wind_open_v1` was taken out of the
 * ambience pool on purpose. Both were reported as "rendered silence", because a
 * probe whose id does not resolve measures nothing and returns rms 0 with zero
 * frames - and the report printed rms and peak but not frames, so "there is no
 * file" and "the file is silent" were the same line.
 *
 * Every id here must be in assets/manifests/asset-registry.json, which is what
 * the runtime resolver reads, and its runtimePath must exist on disk.
 * tests/unit/audio-probe-assets.test.ts enforces both, so a probe cannot name a
 * fiction again.
 *
 * Note that assets/manifests/asset-index.json is a separate, committed snapshot
 * and is not the runtime's source of truth. It still lists eight ids the
 * registry has since dropped, which is how the two above got into this list.
 */

export interface ProbeSpec {
  readonly assetId: string;
  /** Metres in front of the listener. Omitted means non-positional. */
  readonly distanceMetres?: number;
  readonly occlusion?: number;
  readonly gainDb?: number;
  readonly reverb?: "tunnel";
}

/**
 * One render each. The three beds the `audio.ambience.wind_open` event actually
 * plays are all here - `wind_calm_pd`, `wind_desert_cc0` and
 * `wind_desert_ccby` - because the dominant bed of the level is the last place
 * a silent variant can hide.
 */
export const SINGLE_PROBES: readonly ProbeSpec[] = [
  { assetId: "audio.footstep.sand_cc0_v1" },
  { assetId: "audio.footstep.stone_v1" },
  { assetId: "audio.footstep.metal_v1" },
  { assetId: "audio.puzzle.pulse_v1" },
  { assetId: "audio.ambience.wind_calm_pd", gainDb: -6 },
  { assetId: "audio.ambience.wind_desert_cc0", gainDb: -6 },
  { assetId: "audio.ambience.wind_desert_ccby", gainDb: -6 },
  { assetId: "audio.ambience.tunnel_drip_cc0", gainDb: -6 },
  { assetId: "audio.ambience.street_night_v1", gainDb: -6 },
  { assetId: "audio.ambience.city_hum_cc0", gainDb: -6 },
  { assetId: "audio.ambience.birds_dawn_cc0", gainDb: -6 },
  { assetId: "audio.cloth.move_cc0_v1", gainDb: -6 },
  { assetId: "audio.music.sting_desert_mystic_cc0", gainDb: -6 },
  { assetId: "audio.sfx.door.wood_open_cc0", gainDb: -6 },
  { assetId: "audio.sfx.hatch.metal_close_cc0", gainDb: -6 },
  { assetId: "audio.sfx.pick.stone_ccby_v1", gainDb: -6 },
  { assetId: "audio.sfx.canvas.rustle_ccby_v1", gainDb: -6 },
  { assetId: "audio.footstep.wood_cc0_v1", gainDb: -6 },
  { assetId: "audio.footstep.gravel_cc0_v1", gainDb: -6 },
  { assetId: "audio.footstep.mud_cc0_v1", gainDb: -6 },
  { assetId: "audio.sfx.tent.flap_open_ccby", gainDb: -6 },
  { assetId: "audio.sfx.sand.slide_cc0_v1", gainDb: -6 },
  { assetId: "audio.recorder.click_v1" },
];

export const DISTANCE_PROBES: readonly ProbeSpec[] = [
  { assetId: "audio.puzzle.pulse_v1", distanceMetres: 2, gainDb: -3 },
  { assetId: "audio.puzzle.pulse_v1", distanceMetres: 20, gainDb: -3 },
];

export const OCCLUSION_PROBES: readonly ProbeSpec[] = [
  { assetId: "audio.puzzle.pulse_v1", distanceMetres: 6, gainDb: -3, occlusion: 0 },
  { assetId: "audio.puzzle.pulse_v1", distanceMetres: 6, gainDb: -3, occlusion: 0.9 },
];

/** A short click, so anything after 0.35 s is the room answering. */
export const REVERB_PROBES: readonly ProbeSpec[] = [
  { assetId: "audio.recorder.click_v1", gainDb: 0 },
  { assetId: "audio.recorder.click_v1", gainDb: 0, reverb: "tunnel" },
];

/** Every distinct id the check measures, for the registry contract test. */
export const PROBED_ASSET_IDS: readonly string[] = [
  ...new Set([...SINGLE_PROBES, ...DISTANCE_PROBES, ...OCCLUSION_PROBES, ...REVERB_PROBES].map((spec) => spec.assetId)),
].sort();
