import { describe, expect, it } from "vitest";
import { FOUNDATION_KINDS } from "@echo/shared-contracts";
import { PLACEMENTS } from "./placements.js";
import {
  FACE_NAMES,
  FACE_TAGS,
  MESH_CHANNELS,
  SURFACES,
  TRIANGLE_CHANNELS,
  isCarved,
  surfaceFor,
} from "./channels.js";

const assets = [...new Set(PLACEMENTS.map((piece) => piece.asset))];

describe("the channels the checks read", () => {
  it("names three per-triangle channels and one per mesh", () => {
    expect(TRIANGLE_CHANNELS).toEqual(["faceGroup", "faceTag", "faceMaterial"]);
    expect(MESH_CHANNELS).toEqual(["amplitude"]);
    expect(FACE_TAGS).toEqual(["plain", "carved", "strip"]);
  });

  it("has a surface row for every asset a placement uses", () => {
    const missing = assets.filter((asset) => !SURFACES.some((surface) => surface.asset === asset));
    expect(missing).toEqual([]);
  });

  it("throws rather than drawing a piece with no row", () => {
    expect(() => surfaceFor("env.masonry.nonexistent")).toThrow(/no surface row/);
  });
});

describe("plain means flat", () => {
  it("lets no generated face be carved", () => {
    for (const surface of SURFACES.filter((row) => row.origin === "generated")) {
      expect(surface.carvedFaces, surface.asset).toEqual([]);
      for (const face of FACE_NAMES) expect(isCarved(surface, face)).toBe(false);
    }
  });

  it("gives every generated piece an amplitude to be flat within", () => {
    for (const surface of SURFACES.filter((row) => row.origin === "generated")) {
      expect(surface.amplitudeM, surface.asset).not.toBeNull();
      expect(surface.amplitudeM ?? 0).toBeGreaterThan(0);
    }
  });

  it("marks the sourced pieces' carved faces, since a scan is flat on no side", () => {
    for (const surface of SURFACES.filter((row) => row.origin === "sourced")) {
      expect(surface.carvedFaces.length, surface.asset).toBeGreaterThan(0);
      for (const face of surface.carvedFaces) expect(FACE_NAMES).toContain(face);
      // Unmeasured, so the check must not be told a number it would pass.
      expect(surface.amplitudeM, surface.asset).toBeNull();
    }
  });
});

describe("the UV tile", () => {
  it("is declared per piece and cited", () => {
    for (const surface of SURFACES) {
      expect(surface.uvTileM, surface.asset).toBeGreaterThan(0);
      expect(surface.tileSource.length, surface.asset).toBeGreaterThan(0);
    }
  });

  it("is not the normalised 1 for anything the kit generates from stone", () => {
    for (const surface of SURFACES.filter((row) => row.origin === "generated" && row.texture.startsWith("stone."))) {
      expect(surface.uvTileM, surface.asset).not.toBe(1);
    }
  });

  it("is the same for both kit stones, because they are one texture family at one size", () => {
    const stone = SURFACES.filter((row) => row.texture.startsWith("stone."));
    const tiles = [...new Set(stone.map((row) => row.uvTileM))];
    expect(tiles).toEqual([1.2]);
  });
});

describe("the foundation labels", () => {
  it("are all values of the schema's enum, so a sixth kind cannot go unlabelled here", () => {
    for (const piece of PLACEMENTS) {
      expect(FOUNDATION_KINDS as readonly string[]).toContain(piece.foundation);
    }
  });
});
