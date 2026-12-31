/**
 * Every camera the capture tool can stand at, in one place.
 *
 * It lives here rather than inside a tool because two tools pose a camera now:
 * the viewpoint capture and the interface capture, which needs the game behind a
 * menu to be the game and not a diagnostic close-up. A viewpoint states a ground
 * plan position and a height above the surface under it; the eye is derived at
 * pose time from the runtime's own ground function.
 */
export interface Viewpoint {
  readonly name: string;
  /** Ground plan position: x and z only. The height is not authored here. */
  readonly at: readonly [number, number];
  /** Metres above the surface under `at`. A person standing on it is 1.7. */
  readonly eyeAbove: number;
  readonly lookAt: readonly [number, number, number];
  /** Optional fixed pitch in degrees; otherwise the camera is aimed at `lookAt`. */
  readonly pitch?: number;
}

/**
 * Every viewpoint states a ground plan position and a height above the surface
 * under it, and the eye is derived at pose time from the runtime's own ground
 * function. Nothing in this file adds eye height and nothing states an absolute
 * y. The previous `position` field mixed two conventions: some entries held a
 * ground height and some held an eye height, and a single +1.7 was applied to
 * both, so every entry authored as an eye height was captured 1.7 m too high
 * and the pit entries were off by a different amount. One field, one unit, and
 * the unit is in the name.
 */
export const VIEWPOINTS: readonly Viewpoint[] = [
  // The pose the app opens on: the level's own spawn, camera at the spawn's
  // rotation, which is pitch 0 looking along +z. It exists so a frame can be
  // compared against one taken at another width: on flat ground a fixed screen
  // row and a fixed forward distance are the same number when the pitch is zero,
  // so a defect that keeps its row is screen-fixed and one that keeps its world
  // length is not. The menu is not up here - capture mode does not draw it - and
  // that is better for this question than a frame with panels over the ground.
  // The spawn faces 306 degrees, which is the manifest's own rotationY. This pose
  // used to look due north, which stopped being the spawn when the skyline gave
  // the level a compass: a frame named "spawn" that is not the spawn is worse
  // than no frame.
  { name: "00-spawn", at: [-2.5, -7], eyeAbove: 1.8, lookAt: [-85.9, 1.8, 44.8] },
  // The spawn pose turned around: same ground point, same eye height, the same
  // zero pitch, facing the other way. It is in the standard set because it cost
  // nothing and it found a defect six hours of spawn frames could not - the
  // skybox's cube face boundary shows as a dead-straight vertical edge in an
  // empty sky, and at spawn the sun is in the frame and the eye goes to it.
  { name: "37-spawn-reverse", at: [-2.5, -7], eyeAbove: 1.8, lookAt: [-2.5, 1.8, -21] },
  { name: "01-arrival", at: [-2.5, -7], eyeAbove: 1.7, lookAt: [8, 0.6, 6] },
  // The pose that shows what a player sees when they look at their own feet.
  // It exists for the first-person arms: at level gaze the hands sit 41 degrees
  // outside a 68 degree vertical field, so a level frame can only ever prove
  // they are absent. Only a real downward pitch puts them in the picture, and a
  // pitched camera is not the same thing as a player looking down, so the pitch
  // goes through the same setEye the runtime uses.
  { name: "25-look-down", at: [-2.5, -7], eyeAbove: 1.7, lookAt: [-2.5, 0.1, 3], pitch: -60 },
  { name: "02-dig-overview", at: [1, -3], eyeAbove: 1.7, lookAt: [13, -1.2, 7] },
  { name: "03-pit-edge", at: [11.5, 0.0], eyeAbove: 1.7, lookAt: [12, -2.2, 7], pitch: -19 },
  { name: "04-pit-floor", at: [15, 9.5], eyeAbove: 1.7, lookAt: [7, -1.6, 3.5], pitch: -4 },
  { name: "05-scaffold", at: [4.5, 6.5], eyeAbove: 1.7, lookAt: [10, 2.6, 2.6] },
  { name: "06-camp-wide", at: [-2.5, 4.5], eyeAbove: 1.7, lookAt: [-6, 1.0, 11] },
  // The old point stood inside the tent volume, which is why every frame of 07
  // was a flat canvas weave and why three capture runs timed out on it. This is
  // the cloth agent's pose: in the camp between the tents and the canopy, six or
  // seven metres from both.
  { name: "07-tents", at: [-6.5, 11.5], eyeAbove: 1.7, lookAt: [-12.5, 1.3, 10] },
  { name: "08-survey-table", at: [0.2, 9.2], eyeAbove: 1.7, lookAt: [-1.8, 0.9, 12], pitch: -12 },
  { name: "09-spoil-and-horizon", at: [16, 19], eyeAbove: 1.7, lookAt: [30, 2.5, 10] },
  { name: "10-pit-low-angle", at: [5, 11], eyeAbove: 1.7, lookAt: [14, 2.2, 3], pitch: 5 },
  { name: "11-trench", at: [1, 5.5], eyeAbove: 1.7, lookAt: [-6, -1.2, 8.5] },
  { name: "12-camp-lamp", at: [-4.5, 6.0], eyeAbove: 1.7, lookAt: [-1.2, 1.6, 8.6] },
  { name: "13-trench-interior", at: [-6.4, 8.5], eyeAbove: 1.7, lookAt: [-1.6, -2.3, 8.4] },
  { name: "14-doorway", at: [-5.2, 8.5], eyeAbove: 1.7, lookAt: [-8.2, -0.6, 8.5] },
  { name: "15-trench-from-rim", at: [-3.0, 4.6], eyeAbove: 1.7, lookAt: [-6.0, -1.8, 8.5] },
  // The far ground. These three exist to check the rings, the ground materials
  // and the scatter: the rim camera the lead asked for, the same camera turned
  // away from the pit onto the terrain, and an eye at 1.7 m on the ground.
  { name: "16-rim-camera", at: [-120, 42], eyeAbove: 11, lookAt: [40, 0, -20] },
  { name: "17-far-ground", at: [-120, 42], eyeAbove: 11, lookAt: [-420, 6, 42] },
  { name: "18-ground-detail", at: [-150, 30], eyeAbove: 1.7, lookAt: [-156, -0.4, 24], pitch: -22 },
  // The join between the plateau and the far ground: once square on, once at a
  // grazing angle, which is where a clipmap's outer level shows itself.
  //
  // Aimed from the geometry, not guessed. `edge-probe.mts` builds the clipmap
  // for this level's bounds and prints what it actually covers: x -400 to 400,
  // z -60 to 60, 580 vertices on the boundary, every one of them at height
  // exactly 0. The north edge is therefore the line z = 60, and both cameras
  // are placed against that line: 20 m south of it at 8 m for the square-on
  // frame, and 6 m inside it at 1.7 m looking along it for the grazing one.
  { name: "22-seam-normal", at: [0, 40], eyeAbove: 8, lookAt: [0, 0, 60] },
  { name: "23-seam-grazing", at: [-60, 54], eyeAbove: 1.7, lookAt: [160, 1.2, 60] },
  // Three metres off the north face, at the height of a person standing on the
  // floor: close enough to judge the relief rather than the composition.
  { name: "19-wall-close", at: [4.6, -1.6], eyeAbove: 1.7, lookAt: [7.6, 0.1, 0.9] },
  // The same face seen from outside the pit, at the rim: this is where a person
  // actually stands to look at a cut, and the eye height is the rim's, not a
  // guessed pit-floor height.
  { name: "20-wall-from-rim", at: [9.6, -0.2], eyeAbove: 1.7, lookAt: [11.8, -1.7, 3.0], pitch: -24 },
  // The tent from the side its shadow falls on. The sun sits at 22 degrees of
  // elevation on an azimuth of 14, so a 2.6 m tent throws about 6.5 m of shadow
  // toward 194 degrees: to the south and slightly west of it. This is the frame
  // a GPU run compares against the software renderer.
  { name: "21-tent-shadow", at: [-13.5, 1.0], eyeAbove: 1.7, lookAt: [-10.2, 0.6, 14.6], pitch: -8 },
  // The rim, standing at the edge of the excavation and close to the cut face.
  // This pose exists because the pit and the trench are 14.6 percent of the
  // spawn frame and 122,000 triangles, and both reductions available for them -
  // coarser face cells and fewer sphere bands - are invisible from spawn and
  // only judgeable from here. At this distance a 10 cm lump is about 33 px and
  // the face cells are 3 to 7 px, which is the size at which those two decisions
  // can be made from a frame rather than from a triangle count.
  { name: "26-rim-face", at: [10.6, 1.2], eyeAbove: 1.7, lookAt: [12.2, -1.8, 2.6], pitch: -22 },
  // The broom on the pit floor. It is here because this asset was visibly wrong
  // once - a 0.42 m stool stood at a 1.45 m broom's id - and a render is the
  // only check that would have caught it. The manifest y of a prop is an offset
  // above the surface (scene.ts places every prop with restingY), so the broom
  // rests on the pit floor near -2.5, not on the plateau: the camera stands on
  // that floor and looks slightly down at it.
  { name: "22-broom", at: [6.6, 6.4], eyeAbove: 1.7, lookAt: [9.7, -1.9, 8.9] },
  // The same entity from the plateau, looking down into the pit. If the broom
  // shows here and not in 22 the placement is wrong; if it shows in neither it
  // is not drawing at all, which is a loader fault and not a level one.
  { name: "23-broom-from-rim", at: [6.0, 4.6], eyeAbove: 1.7, lookAt: [9.7, -2.0, 8.9] },
  // The sandbag row on the north lip, at the distance a person stands to judge a
  // bag rather than a row of pixels. Until this existed the bags only ever
  // appeared at the edge of frame 03, where nothing can be judged.
  { name: "24-sandbag-row", at: [7.0, -2.2], eyeAbove: 1.7, lookAt: [7.6, 0.12, 0.85] },
];
