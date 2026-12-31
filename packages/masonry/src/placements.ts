/**
 * Where the kit's pieces stand, measured against the merged ground.
 *
 * Every number here came from sampling `createGround` at `1c5721c` over the
 * piece's own footprint, not from a rectangle's nominal position. Three of them
 * moved when that was done properly, and the reasons are recorded beside them,
 * because a number without its reason gets tidied back to the wrong value.
 *
 * For orientation: the pit is x 3-21, z 1-13 with its floor at -2.50, inset
 * 1.32 m from each edge (the ledge); the trench is x -8-3, z 6.8-10.2 with its
 * slab at -2.155.
 */
import type { FoundationKind } from "@echo/shared-contracts";
import { PIT_STAIR_NOTCH } from "@echo/terrain";

export interface MasonryPlacement {
  readonly id: string;
  readonly asset: string;
  /** Centre of the footprint in world metres; y is the measured base. */
  readonly position: readonly [number, number, number];
  readonly yaw: number;
  readonly footprint: readonly [number, number, number, number];
  readonly foundation: FoundationKind;
  /** The surface measured under the footprint, for the record. */
  readonly surface: { readonly lowest: number; readonly highest: number };
  /** Why the piece is here, where the reason is not obvious. */
  readonly note?: string;
}

/** Pit floor and trench floor, from `floorFor` on the manifest's structures. */
export const PIT_FLOOR = -2.5;
export const TRENCH_FLOOR = -2.155;

/**
 * The head of the stair: where the notch in the plateau hands over.
 *
 * Every one of these numbers belongs to the terrain lane's `PIT_STAIR_NOTCH`,
 * which is the surface the player actually walks on, so they are read from it
 * rather than copied. The flight used to run the whole drop from the rim, twelve
 * risers from 0.019 to the floor; the plateau is cut now, so the notch does the
 * first 1.28 m of the descent and the stairs do the rest. A copy of these numbers
 * here would be a second author, and the two would drift the first time the notch
 * moved.
 *
 * The riser count is derived too: the drop divided by the notch's own riser is
 * six, and if the notch's riser ever changes the flight re-divides instead of
 * quietly stopping short of the floor.
 */
export const STAIR_RIM = -PIT_STAIR_NOTCH.drop;

/** Drop the stairs have to make, and the riser that divides it. */
export const STAIR_DROP = STAIR_RIM - PIT_STAIR_NOTCH.floor;
export const STAIR_STEPS = Math.round(STAIR_DROP / PIT_STAIR_NOTCH.riser);
export const STAIR_RISER = STAIR_DROP / STAIR_STEPS;

/**
 * Tread, from the notch's own numbers: seven of them span x 1.40 to 3.267, and
 * the last is the pit floor a player steps onto rather than a step.
 */
export const STAIR_TREAD = PIT_STAIR_NOTCH.tread;

/** Where the notch hands over to the flight, and where the flight ends. */
export const STAIR_START_X = PIT_STAIR_NOTCH.x0;
export const STAIR_END_X = PIT_STAIR_NOTCH.x1;

export const PLACEMENTS: readonly MasonryPlacement[] = [
  {
    id: "masonry_casing_lower",
    asset: "env.masonry.casing_block",
    position: [12, -2.636, 3.765],
    yaw: 0,
    footprint: [5, 2.64, 19, 4.89],
    foundation: "cut-floor",
    surface: { lowest: -2.636, highest: -2.41 },
    note: "Back at the cut wall's face, z 2.64, so the wall is the back of the wall. Depth 2.25 m: the seked's 1.147 m of run, plus the 1.10 m of bed the course above needs, which leaves its top 1.103 m deep. Front at z 4.89, leaving 6.47 m of the floor rectangle's 8.72 m. Base sampled 0.10 m inside the floor edge at z 2.74, because an edge exactly on the boundary samples as outside it: -2.636.",
  },
  {
    id: "masonry_casing_upper",
    asset: "env.masonry.casing_block",
    position: [12, -1.176, 3.043],
    yaw: 0,
    footprint: [5, 2.343, 19, 3.743],
    foundation: "stacked",
    surface: { lowest: -2.636, highest: -2.41 },
    note: "Stands on the lower course: base -1.176 is -2.636 plus the 1.46 m course. Its front bottom, z 3.743, is the lower course's front top, so the 51.84 degree face is continuous across both courses and 2.85 m of height. Depth 1.40 m, top 0.253 m. Its back, z 2.343, is 0.297 m inside the cut wall's face: the bed rests 1.10 m on the course below and the rest on the wall behind, where the monument's core would have been.",
  },
  {
    id: "masonry_relief_panel",
    asset: "env.masonry.relief_panel",
    position: [12.5, -1.105, 2.8],
    yaw: 0,
    footprint: [11.9, 2.74, 13.1, 2.86],
    foundation: "cut-floor",
    surface: { lowest: -2.505, highest: -2.489 },
    note: "Set 1.40 m above the floor it faces, so it reads from the rim.",
  },
  {
    id: "masonry_stairs_pit_w",
    asset: "env.masonry.stairs_stone",
    position: [2.3335, PIT_STAIR_NOTCH.floor, 4.6],
    yaw: 0,
    footprint: [PIT_STAIR_NOTCH.x0, 3.9, PIT_STAIR_NOTCH.x1, 5.3],
    foundation: "cut-floor",
    surface: { lowest: -2.8, highest: -1.28 },
    note: "The second half of the descent. The notch cut into the plateau brings a player down to -1.28 at x 1.40; from there six risers of 0.2533 on 0.2667 treads reach the pit floor at -2.80 by x 3.267, and past that the floor is the walking surface. It used to be twelve risers from the rim, which stood 1.06 m proud of the notch head and ran 1.26 m above the floor inside the pit, reading as a stair climbing out of the trench. Through the west wall's ACCESS_GAP (z 3.75-5.45).",
  },
  {
    id: "masonry_mudbrick_trench",
    asset: "env.masonry.mudbrick_wall",
    position: [-2.5, -2.155, 7.9],
    yaw: 0,
    footprint: [-7, 7.45, 2, 8.35],
    foundation: "cut-floor",
    surface: { lowest: -2.155, highest: -2.155 },
    note: "At z 7.45, 0.10 m inside the trench floor's edge at 7.35. At 7.80 it straddled, because an edge exactly on the boundary samples as outside it.",
  },
  {
    id: "masonry_false_door_chapel",
    asset: "env.masonry.chapel_wall",
    position: [7.5, -0.107, -2],
    yaw: 0,
    footprint: [5.7, -2.6, 9.3, -1.4],
    foundation: "sampled",
    surface: { lowest: -0.107, highest: 0.084 },
  },
  {
    id: "masonry_hathor_column",
    asset: "env.masonry.column_hathor",
    position: [9.8, 0.003, -1.6],
    yaw: 0,
    footprint: [9.1, -2.3, 10.5, -0.9],
    foundation: "sampled",
    surface: { lowest: 0.003, highest: 0.149 },
    note: "The drift is 3.5-14.9 cm proud here, so the 0.30 m base plinth is half-buried and reads as set into the ground.",
  },
  {
    id: "masonry_ashlar_a",
    asset: "env.masonry.ashlar_wall",
    position: [2.8, -0.053, -1.5],
    yaw: 0,
    footprint: [1, -1.95, 4.6, -1.05],
    foundation: "sampled",
    surface: { lowest: -0.053, highest: 0.109 },
  },
  {
    id: "masonry_ashlar_b",
    asset: "env.masonry.ashlar_wall",
    position: [13.5, -0.085, -1.5],
    yaw: 0,
    footprint: [10.5, -1.95, 16.5, -1.05],
    foundation: "sampled",
    surface: { lowest: -0.085, highest: 0.138 },
    note: "Chert block goes in this run: one in twelve of the casing, and putting it here keeps the merge groups at 22 draw calls rather than 27.",
  },
  {
    id: "masonry_ashlar_c",
    asset: "env.masonry.ashlar_wall",
    position: [19.5, -0.101, -1.5],
    yaw: 0,
    footprint: [17.5, -1.95, 21.5, -1.05],
    foundation: "sampled",
    surface: { lowest: -0.101, highest: 0.03 },
  },
  {
    id: "masonry_mastaba_corner",
    asset: "env.masonry.mastaba_corner",
    position: [-14, -0.165, -9],
    yaw: 0,
    footprint: [-16.5, -11.5, -11.5, -6.5],
    foundation: "sampled",
    surface: { lowest: -0.165, highest: 0.131 },
    note: "A 5 x 5 m footprint is where four corners stop being enough: they read +0.004 while a trough at -0.174 sits inside it.",
  },
  {
    id: "masonry_mudbrick_stakes",
    asset: "env.masonry.mudbrick_wall",
    position: [-4, 0.138, -4],
    yaw: 0,
    footprint: [-6, -4.45, -2, -3.55],
    foundation: "sampled",
    surface: { lowest: 0.138, highest: 0.29 },
    note: "Will be buried 14-29 cm by the drift. Left as is: a wall emerging from a drift reads correctly.",
  },
  {
    id: "masonry_gate",
    asset: "env.masonry.gate_dendur",
    position: [-4, 0.088, -4.5],
    yaw: 0,
    footprint: [-5.83, -6.17, -2.17, -2.83],
    foundation: "sampled",
    surface: { lowest: 0.088, highest: 0.304 },
    note: "Plinth 0.32 m clears the highest corner by 1.6 cm. Flattest of nine positions probed around the entrance: 0.186 m spread against 0.34 m at (-6, -3.5).",
  },
];

/** Pieces that stand in a cut and must keep clear of a floor rectangle's edge. */
export const CUT_PIECES = PLACEMENTS.filter((piece) => piece.foundation === "cut-floor");
