import { describe, expect, it } from "vitest";
import type { FootprintSample, GroundSample } from "@echo/terrain";
import { baseFor, keepsInset, labelFor, MIN_INSET, MissingFloorError, missingFloorsIn } from "./foundation.js";

const sample = (kinds: readonly ("plateau" | "cut")[], heights: readonly number[]): FootprintSample => {
  const samples: GroundSample[] = heights.map((height, index) =>
    kinds[index] === "cut"
      ? { kind: "cut", height, cut: { x0: 0, x1: 1, z0: 0, z1: 1 } }
      : { kind: "plateau", height },
  );
  const anyCut = kinds.includes("cut");
  const anyPlateau = kinds.includes("plateau");
  return {
    straddles: anyCut && anyPlateau,
    allCut: anyCut && !anyPlateau,
    allPlateau: anyPlateau && !anyCut,
    allLedge: false,
    kinds: [...new Set(kinds)],
    lowest: Math.min(...heights),
    highest: Math.max(...heights),
    // Every sample here has a height, so nothing stands in a void. The field is
    // required rather than optional for exactly that reason: a fixture that could
    // leave it out would let the void case go unstated.
    hasMissingFloor: false,
    samples,
  };
};

/** A footprint standing over a cut that declares no floor. */
const voidSample = (): FootprintSample => {
  const cut = { x0: 4.64, x1: 19.36, z0: 2.64, z1: 11.36 };
  return {
    straddles: false,
    allCut: true,
    allPlateau: false,
    allLedge: false,
    kinds: ["cut-no-floor"],
    lowest: null,
    highest: null,
    hasMissingFloor: true,
    // No height key at all: `cut-no-floor` has no measured height, and the union
    // says so. A `null` here would be a value, and there is no value.
    samples: [
      { kind: "cut-no-floor", cut },
      { kind: "cut-no-floor", cut },
    ],
  };
};

describe("labelFor", () => {
  it("calls open ground sampled", () => {
    expect(labelFor(sample(["plateau", "plateau"], [0.02, 0.14]), [-2.5, -2.155])).toBe("sampled");
  });

  it("calls a footprint on a dug floor cut-floor", () => {
    expect(labelFor(sample(["cut", "cut"], [-2.604, -2.437]), [-2.5, -2.155])).toBe("cut-floor");
  });

  it("holds a straddling piece on the floor it overhangs", () => {
    expect(labelFor(sample(["plateau", "cut"], [0.017, -2.155]), [-2.5, -2.155])).toBe("cut-floor");
  });

  it("calls the ledge band cut-edge, because it is cut and has no floor", () => {
    expect(labelFor(sample(["cut", "cut"], [0, 0.01]), [-2.5, -2.155])).toBe("cut-edge");
  });

  it("does not treat the ledge as a floor just because its height is near zero", () => {
    expect(labelFor(sample(["cut"], [0]), [-2.5])).toBe("cut-edge");
  });

  // The red proof. Before `cut-no-floor` existed this footprint came back as
  // `cut-edge` with a height of zero, which is how a piece ended up described by
  // a floor nobody measured. It must refuse, and it must say which void.
  it("refuses a footprint over a cut with no floor, and names the cut", () => {
    expect(() => labelFor(voidSample(), [-2.5, -2.155])).toThrow(MissingFloorError);
    expect(() => labelFor(voidSample(), [-2.5, -2.155])).toThrow(/x 4\.64-19\.36, z 2\.64-11\.36/);
    expect(() => labelFor(voidSample(), [-2.5, -2.155])).toThrow(/2 of its 2 samples stand in the void/);
  });

  it("reports the void it refused on, so a caller can name it too", () => {
    expect(missingFloorsIn(voidSample())).toHaveLength(1);
    expect(missingFloorsIn(sample(["cut"], [-2.5]))).toHaveLength(0);
  });
});

describe("baseFor", () => {
  it("stands a cut-floor piece on the lowest point of its floor", () => {
    expect(baseFor(sample(["cut", "cut"], [-2.604, -2.437]), "cut-floor")).toBeCloseTo(-2.604, 6);
  });

  it("gives a cut-edge piece zero, because the field is flat there", () => {
    expect(baseFor(sample(["cut"], [0]), "cut-edge")).toBe(0);
  });

  it("sinks a sampled piece to its lowest corner", () => {
    expect(baseFor(sample(["plateau", "plateau"], [-0.107, 0.084]), "sampled")).toBeCloseTo(-0.107, 6);
  });

  it("uses the stated fallback where nothing could be sampled", () => {
    expect(baseFor(sample(["plateau"], [0]), "fallback-0.44")).toBeCloseTo(-0.44, 6);
    expect(baseFor(sample(["plateau"], [0]), "fallback-0.44", 0.39)).toBeCloseTo(-0.39, 6);
  });
});

describe("keepsInset", () => {
  const rect = { x0: 0, x1: 10, z0: 0, z1: 10 };

  it("accepts a footprint exactly MIN_INSET inside", () => {
    expect(keepsInset(MIN_INSET, MIN_INSET, 10 - MIN_INSET, 10 - MIN_INSET, rect)).toBe(true);
  });

  it("rejects a footprint on the boundary", () => {
    expect(keepsInset(0, 0, 10, 10, rect)).toBe(false);
  });

  it("rejects a footprint 0.05 m inside", () => {
    expect(keepsInset(0.05, 0.05, 9.95, 9.95, rect)).toBe(false);
  });
});
