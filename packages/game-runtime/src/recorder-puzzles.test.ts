import { describe, expect, it } from "vitest";
import { puzzlesForLevel } from "./recorder-runtime.js";

/**
 * A puzzle is presented only where its station is.
 *
 * The panel listed all three test puzzles in every level because the list was a
 * constant. Giza has no calibration wall, no vessel table and no gate, so the
 * panel opened there on "معايرة الجدران" with a clue and an answer about a wall
 * that exists in a different level.
 */
describe("puzzlesForLevel", () => {
  it("keeps a puzzle whose station the level has", () => {
    const puzzles = puzzlesForLevel([{ id: "calibration_wall_c" }]);
    expect(puzzles.map((puzzle) => puzzle.id)).toEqual(["wall_calibration"]);
  });

  it("presents nothing in a level with none of the stations", () => {
    const giza = ["crate_01", "recorder_case_01", "ladder_pit", "chest_trench_01"];
    expect(puzzlesForLevel(giza.map((id) => ({ id })))).toEqual([]);
  });

  it("keeps the order the puzzle table declares", () => {
    const puzzles = puzzlesForLevel([{ id: "vessel_clay" }, { id: "calibration_wall_c" }]);
    expect(puzzles.map((puzzle) => puzzle.id)).toEqual(["wall_calibration", "three_vessels"]);
  });

  it("counts a puzzle whose station is a set of objects", () => {
    // The vessel puzzle's station is a table the level does not model as an
    // entity; its three vessels are the objects. Matching only on stationId
    // dropped the puzzle from the one level that has it.
    expect(puzzlesForLevel([{ id: "vessel_stone" }]).map((puzzle) => puzzle.id)).toEqual(["three_vessels"]);
  });
});
