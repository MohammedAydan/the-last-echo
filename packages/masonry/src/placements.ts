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

/** Rim height at the stair head, measured: the stairs land on it, not on 0. */
export const STAIR_RIM = 0.019;

/** Drop the stairs have to make, and the riser that divides it into twelve. */
export const STAIR_DROP = 2.589;
export const STAIR_RISER = STAIR_DROP / 12;

export const PLACEMENTS: readonly MasonryPlacement[] = [
  {
    id: "masonry_casing_lower",
    asset: "env.masonry.casing_block",
    position: [12, -2.619, 3.44],
    yaw: 0,
    footprint: [5, 2.74, 19, 4.14],
    foundation: "cut-floor",
    surface: { lowest: -2.619, highest: -2.41 },
    note: "In the pit's -z wall face at z 2.74, 0.10 m clear of the floor rectangle's edge at 2.64: the 1.32 m between the cut edge and the wall is a ledge at plateau height. Depth 1.40 m, not 0.93, so the block can be battered at the seked and still keep a 0.25 m back; it runs z 2.74-4.14 and the pit floor carries it the whole way (floor rectangle z 2.64-11.36: 8.72 m of room against the 1.40 m needed). Base re-sampled on a 1 m perimeter: -2.619, not -2.604.",
  },
  {
    id: "masonry_casing_upper",
    asset: "env.masonry.casing_block",
    position: [12, -1.159, 2.29],
    yaw: 0,
    footprint: [5, 1.59, 19, 2.99],
    foundation: "stacked",
    surface: { lowest: -2.619, highest: -2.41 },
    note: "Base is the lower course's base plus one course height: -2.619 + 1.46 = -1.159, not -1.144. Set back by the batter's run, 1.147 m, so its face continues the lower course's face at 51.84 degrees instead of overhanging it: the front edge of its bed lands on the front edge of the course below. Its back, z 1.59-2.64, is inside the cut wall, which is where a battered face against a vertical cut has to be.",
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
    position: [3.2, -2.57, 4.6],
    yaw: 0,
    footprint: [1.4, 3.9, 5, 5.3],
    foundation: "cut-floor",
    surface: { lowest: -2.566, highest: 0.045 },
    note: "Through the west wall's ACCESS_GAP (z 3.75-5.45). Twelve risers of 0.216 for a measured 2.589 m drop, not 0.22 for an assumed 2.64.",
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
