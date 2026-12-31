/**
 * The seam between the kit and the renderer.
 *
 * The kit owns every dimension, and this file owns none of them — which is
 * exactly why it can be tested without a device. What the hook adds is three
 * decisions, and each has been wrong before: which entities are the kit's, how
 * a typed-array buffer becomes the plain array the mesh takes, and whether the
 * material says it is reading three-component vertex colour. A frame cannot
 * tell you about the third one until the stones are translucent.
 *
 * The engine call itself (`meshEntity`) is not exercised here: it needs a
 * graphics device, and a test that stubs one would be testing the stub.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BATCH, entityPiece } from "@echo/masonry";
import type { ResolvedEntity } from "@echo/level-loader";
import { PIT_STAIR_NOTCH } from "@echo/terrain";
import { buildMasonry, kitPieces, pieceMeshData, stoneMaterial } from "../../packages/game-runtime/src/visuals/masonry.js";

const placed = (id: string): ResolvedEntity => ({
  id,
  asset: { id, kind: "generated", ready: true } as ResolvedEntity["asset"],
  position: [0, 0, 0],
  yaw: 0,
  scale: 1,
  interactive: false,
});

describe("which entities the kit draws", () => {
  it("draws every piece the kit has geometry for, in the level's order", () => {
    const entities = [...BATCH.map((piece) => placed(piece.id))].reverse();
    expect(kitPieces(entities).map((piece) => piece.id)).toEqual([...BATCH].map((piece) => piece.id).reverse());
  });

  it("leaves every other asset alone", () => {
    const entities = [placed("tent_a"), placed(BATCH[0]!.id), placed("crate_1")];
    expect(kitPieces(entities).map((piece) => piece.id)).toEqual([BATCH[0]!.id]);
  });

  it("draws nothing for a designed placement the kit has no geometry for yet", () => {
    // The placements list is longer than the batch on purpose: a placement can
    // carry its measurements before its geometry is written. Drawing one would
    // mean the hook inventing a shape the kit never measured.
    expect(entityPiece("masonry_gate")).toBeUndefined();
    expect(kitPieces([placed("masonry_gate")])).toEqual([]);
  });

  it("draws nothing, and touches no device, when the level places no kit piece", () => {
    const untouched = {} as Parameters<typeof buildMasonry>[0];
    expect(buildMasonry(untouched, {} as Parameters<typeof buildMasonry>[1], [placed("tent_a")])).toBe(0);
  });
});

describe("a piece's buffers at the seam", () => {
  const piece = BATCH.find((candidate) => candidate.id === "masonry_casing_lower");
  if (piece === undefined) throw new Error("the kit lost its lower casing");

  it("converts every typed array to the plain array MeshData declares", () => {
    const data = pieceMeshData(piece);
    expect(Array.isArray(data.positions)).toBe(true);
    expect(Array.isArray(data.normals)).toBe(true);
    expect(Array.isArray(data.uvs)).toBe(true);
    expect(Array.isArray(data.indices)).toBe(true);
    expect(data.positions).toHaveLength(piece.mesh.positions.length);
    expect(data.normals).toHaveLength(piece.mesh.normals.length);
    expect(data.uvs).toHaveLength(piece.mesh.uvs.length);
    expect(data.indices).toHaveLength(piece.mesh.indices.length);
  });

  it("carries the kit's baked tint as three components, not four", () => {
    const data = pieceMeshData(piece);
    expect(data.colorComponents).toBe(3);
    expect(data.colors).toHaveLength(piece.mesh.colours.length);
    expect(data.colors).toHaveLength((data.positions.length / 3) * 3);
  });
});

describe("the stair's numbers reach the colliders", () => {
  const stairs = BATCH.find((candidate) => candidate.id === "masonry_stairs_pit_w");
  if (stairs === undefined) throw new Error("the kit lost the pit stair");

  const xs = stairs.colliders.flatMap((box) => [box.min[0], box.max[0]]);
  const ys = stairs.colliders.flatMap((box) => [box.min[1], box.max[1]]);
  const meshY = Array.from(stairs.mesh.positions).filter((_, index) => index % 3 === 1);

  it("is one box per riser, and no two risers share a height", () => {
    const tops = new Set(stairs.colliders.map((box) => box.max[1].toFixed(4)));
    expect(tops.size).toBe(stairs.colliders.length);
  });

  it("climbs exactly the height the mesh climbs, from its foot to its head", () => {
    expect(Math.min(...ys)).toBeCloseTo(Math.min(...meshY), 2);
    expect(Math.max(...ys)).toBeCloseTo(Math.max(...meshY), 2);
  });
});

describe("the stone material", () => {
  it("reads vertex colour in three channels, on a clone rather than the library's own", () => {
    const library = { cloned: 0 };
    const base = { clone: () => ((library.cloned += 1), { update: () => {} }) };
    const material = stoneMaterial({ limestone: base } as unknown as Parameters<typeof stoneMaterial>[0]) as unknown as {
      diffuseVertexColor?: boolean;
      diffuseVertexColorChannel?: string;
    };
    expect(library.cloned).toBe(1);
    expect(material.diffuseVertexColor).toBe(true);
    expect(material.diffuseVertexColorChannel).toBe("rgb");
  });
});

describe("the field level's placements meet the kit", () => {
  const level = JSON.parse(readFileSync("levels/giza/GIZA_FIELD_BASE.level.json", "utf8")) as {
    entities: { id: string; asset: string }[];
  };
  const placedKit = level.entities.filter((entity) => entity.asset.startsWith("env.masonry."));

  it("names only ids the kit has geometry for, so nothing placed draws nothing", () => {
    expect(placedKit.length).toBeGreaterThan(0);
    expect(placedKit.filter((entity) => entityPiece(entity.id) === undefined)).toEqual([]);
  });

  it("draws one node per placed piece", () => {
    expect(kitPieces(placedKit.map((entity) => placed(entity.id)))).toHaveLength(placedKit.length);
  });
});

describe("the stair meets the pit floor and the notch", () => {
  const level = JSON.parse(readFileSync("levels/giza/GIZA_FIELD_BASE.level.json", "utf8")) as {
    structures: { id: string; position: number[]; size: number[] }[];
  };
  const pit = level.structures.find((structure) => structure.id === "pit_main");
  if (pit === undefined) throw new Error("the level lost its pit");
  /** The floor the level actually draws: the structure's y minus its depth. */
  const pitFloor = (pit.position[1] ?? 0) - (pit.size[1] ?? 0);
  const notchRim = -PIT_STAIR_NOTCH.drop;

  const stair = BATCH.find((piece) => piece.id === "masonry_stairs_pit_w");
  if (stair === undefined) throw new Error("the kit lost the pit stair");
  const positions = Array.from(stair.mesh.positions);
  const ys = positions.filter((_, index) => index % 3 === 1);
  const xs = positions.filter((_, index) => index % 3 === 0);

  it("stands on the pit floor, not above it", () => {
    // Within a centimetre of the floor the level draws. The old flight's foot was
    // 0.230 m up in the air, which is what a player sees as a stair that goes
    // nowhere.
    expect(Math.abs(Math.min(...ys) - pitFloor)).toBeLessThanOrEqual(0.01);
  });

  it("stops at the notch's head, not above it", () => {
    expect(Math.abs(Math.max(...ys) - notchRim)).toBeLessThanOrEqual(0.01);
  });

  it("begins at the notch's first riser and ends one tread short of its edge", () => {
    // The last tread is not a step: it is the pit floor a player walks onto, so
    // the masonry stops one tread before the notch does and the floor takes over.
    expect(Math.abs(Math.min(...xs) - PIT_STAIR_NOTCH.x0)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(Math.max(...xs) - (PIT_STAIR_NOTCH.x1 - PIT_STAIR_NOTCH.tread))).toBeLessThanOrEqual(0.01);
  });

  it("climbs in equal risers", () => {
    const tops = [...new Set(stair.colliders.map((box) => Number(box.max[1].toFixed(4))))].sort((a, b) => a - b);
    const rises = tops.slice(1).map((top, index) => top - (tops[index] ?? top));
    for (const rise of rises) expect(Math.abs(rise - PIT_STAIR_NOTCH.riser)).toBeLessThanOrEqual(0.005);
  });

  it("collides where it draws: the boxes reach the mesh's own extents", () => {
    const boxY = stair.colliders.flatMap((box) => [box.min[1], box.max[1]]);
    expect(Math.abs(Math.min(...boxY) - Math.min(...ys))).toBeLessThanOrEqual(0.01);
    expect(Math.abs(Math.max(...boxY) - Math.max(...ys))).toBeLessThanOrEqual(0.01);
  });
});
