/**
 * When the far ground's 12 m tile stops being information and starts being noise.
 *
 * The far ground is seen from 40 m out to the far mesh's edge at 2.4 km. One
 * pixel row covers this much ground, measured from the camp-wide camera (68
 * degree vertical fov, 810 rows, 1.7 m eye):
 *
 *     100 m   8.6 m      200 m   34.5 m
 *     300 m  77.6 m      400 m  137.9 m
 *
 * One pixel *column* covers 0.12 m at 100 m and 0.49 m at 400 m, so the ground
 * is minified 142 to 283 times more along the view than across it. The sampler
 * takes its mip from the axis it can serve, the textures ask for 16 times
 * anisotropy, and 16 of 142 is a residual of nine: the 12 m tile is still
 * sampled at a fraction of a texel along the view and comes back as a lattice
 * across the dunes. A finer mip cannot fix that and a larger anisotropy is not
 * available on the hardware.
 *
 * So the tile is faded out instead, and the tone - which tiles at 1280 m and is
 * 37 samples per pixel at 200 m - carries the distance. The fade runs from 90 m,
 * where one pixel row is 0.58 of a tile, to 120 m, where one pixel row is 12.4 m
 * and the tile is exactly one pixel wide. Past 120 m there is nothing left in it
 * that the screen can resolve.
 */
export const FAR_TILE_METRES = 12;

/** Distance at which the fade begins, in metres. */
export const FAR_TILE_FADE_START_M = 90;

/** Distance at which the tile has no weight left, in metres. */
export const FAR_TILE_FADE_END_M = 120;

/** The camp-wide camera: 68 degrees over 810 rows, at 1.7 m. */
export const CAMERA_FOV_DEGREES = 68;
export const CAMERA_ROWS = 810;
export const EYE_HEIGHT_M = 1.7;

/**
 * Ground covered by one pixel row at a given distance along the view, in metres.
 *
 * A pixel row subtends `fov / rows`; the ground it covers at distance D is the
 * height of that cone at D, and a camera `h` above the ground sees the cone
 * stretched by D/h.
 */
export const groundPerPixelRow = (distance: number, fovDegrees = CAMERA_FOV_DEGREES, rows = CAMERA_ROWS, eye = EYE_HEIGHT_M): number => {
  const angle = ((fovDegrees / rows) * Math.PI) / 180;
  return (distance * distance * Math.tan(angle)) / eye;
};

/** How much of the tile is left at a distance: 1 near, 0 past the fade. */
export const farTileWeight = (distance: number, start = FAR_TILE_FADE_START_M, end = FAR_TILE_FADE_END_M): number => {
  if (distance <= start) return 1;
  if (distance >= end) return 0;
  const t = (distance - start) / (end - start);
  return 1 - t * t * (3 - 2 * t);
};
