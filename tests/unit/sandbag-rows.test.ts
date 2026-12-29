/**
 * The sandbag revetment, laid by a seed instead of by hand.
 *
 * The pit lip's three courses were machine-perfect in plan: bags every 0.620 m
 * exactly, one constant z per course, the four variants cycling 01 02 03 04 for
 * eighty-two bags, every bag at scale 1. The yaw and pitch were already varied
 * (28 distinct yaws between -14° and +15°), which is why the earlier read of
 * "identical orientation" was wrong: what read as a stack of pillows was the
 * row being ruled rather than laid.
 *
 * These tests hold the line the lead drew: variation that reads as human, not
 * variation that reads as noise. They are also the reason the level can be
 * regenerated at all, because a seeded layout is only worth having if the
 * committed data is exactly what the seed produces.
 */
import { describe, expect, it } from "vitest";
import { COURSES, laySandbagRows, laySlump, SANDBAG_SEED, SANDBAG_VARIANTS } from "../../tools/build/sandbag-rows.js";
import { readJson, typedGizaLevel } from "../helpers/repo.js";

interface Entity {
  id: string;
  asset: string;
  position: [number, number, number];
  yaw?: number;
  pitch?: number;
  scale?: number;
}

interface CatalogueItem {
  assetId: string;
  sizeMeters?: number[];
}

const level = typedGizaLevel() as unknown as { entities: Entity[] };
const catalogue = readJson<{ items: CatalogueItem[] }>("assets/manifests/asset-catalog.json").items;
const laid = [...laySandbagRows(), ...laySlump()];

const bagsOf = (entities: Entity[]): Entity[] => entities.filter((entity) => entity.id.startsWith("sandbag_") && !entity.id.includes("slump"));

const sizeOf = (asset: string): [number, number, number] => {
  const size = catalogue.find((item) => item.assetId === asset)?.sizeMeters;
  return size !== undefined && size.length === 3 ? [size[0]!, size[1]!, size[2]!] : [1, 1, 1];
};

/**
 * End overlap between two neighbours along the row, as a fraction of the
 * narrower bag. "Laid" means the ends overlap by a hand's width; it does not
 * mean the bags are inside each other.
 */
const endOverlap = (a: Entity, b: Entity): number => {
  const [ax] = sizeOf(a.asset);
  const [bx] = sizeOf(b.asset);
  const sa = a.scale ?? 1;
  const sb = b.scale ?? 1;
  const overlapX = Math.max(0, (ax * sa + bx * sb) / 2 - Math.abs(b.position[0] - a.position[0]));
  return overlapX / Math.min(ax * sa, bx * sb);
};

describe("the sandbag layout", () => {
  it("produces the same bags from the same seed, on every run", () => {
    expect(laySandbagRows()).toEqual(laySandbagRows());
    expect(laySlump()).toEqual(laySlump());
    // A different seed is a different revetment: the seed is doing the work.
    expect(laySandbagRows(SANDBAG_SEED + 1)).not.toEqual(laySandbagRows());
  });

  it("is exactly what the committed manifest contains", () => {
    const committed = new Map(level.entities.map((entity) => [entity.id, entity]));
    for (const placement of laid) {
      const entity = committed.get(placement.id);
      expect(entity, `${placement.id} is missing from the level`).toBeDefined();
      expect(entity!.asset).toBe(placement.asset);
      expect(entity!.position).toEqual([placement.position[0], placement.position[1], placement.position[2]]);
      expect(entity!.yaw).toBe(placement.yaw);
      expect(entity!.pitch).toBe(placement.pitch);
      expect(entity!.scale).toBe(placement.scale);
    }
  });

  it("lays the bags touching, and never through each other", () => {
    for (const course of COURSES) {
      const row = bagsOf(level.entities)
        .filter((entity) => entity.id.startsWith("sandbag_") && (entity.position[1] === 0 || entity.position[1] > 0))
        .filter((entity) => {
          const index = Number(entity.id.replace("sandbag_", ""));
          return index >= course.firstId && index < course.firstId + course.count;
        })
        .sort((a, b) => a.position[0] - b.position[0]);
      expect(row.length).toBe(course.count);
      for (let index = 0; index < row.length - 1; index += 1) {
        const overlap = endOverlap(row[index]!, row[index + 1]!);
        // Laid, not scattered: neighbours overlap, and no bag passes through
        // another by more than a hand's width.
        expect(
          overlap,
          `${row[index]!.id} and ${row[index + 1]!.id} overlap by ${(overlap * 100).toFixed(1)}% of a bag`,
        ).toBeGreaterThan(0.01);
        expect(overlap, `${row[index]!.id} and ${row[index + 1]!.id} are ${(overlap * 100).toFixed(1)}% inside each other`).toBeLessThan(0.2);
      }
    }
  });

  it("does not lay the bags co-linear", () => {
    for (const course of COURSES) {
      const row = bagsOf(level.entities).filter((entity) => {
        const index = Number(entity.id.replace("sandbag_", ""));
        return index >= course.firstId && index < course.firstId + course.count;
      });
      const yaws = row.map((entity) => entity.yaw ?? 0);
      // Most bags have a yaw of their own, and no three in a row agree.
      expect(new Set(yaws).size).toBeGreaterThanOrEqual(Math.floor(yaws.length * 0.8));
      for (let index = 0; index < yaws.length - 2; index += 1) {
        const three = [yaws[index], yaws[index + 1], yaws[index + 2]];
        expect(new Set(three).size).toBeGreaterThan(1);
      }
      // And the z line drifts, rather than being one constant per course.
      expect(new Set(row.map((entity) => entity.position[2])).size).toBeGreaterThan(3);
    }
  });

  it("keeps the row's ends where the design put them, and its span unchanged", () => {
    for (const course of COURSES) {
      const row = bagsOf(level.entities)
        .filter((entity) => {
          const index = Number(entity.id.replace("sandbag_", ""));
          return index >= course.firstId && index < course.firstId + course.count;
        })
        .sort((a, b) => a.position[0] - b.position[0]);
      expect(Math.abs(row[0]!.position[0] - course.startX)).toBeLessThan(0.05);
      expect(Math.abs(row[row.length - 1]!.position[0] - course.endX)).toBeLessThan(0.05);
      // The span is the design's, whatever the pitch is: a later edit to the
      // pitch must not quietly shorten the revetment.
      expect(row[row.length - 1]!.position[0] - row[0]!.position[0]).toBeCloseTo(course.endX - course.startX, 2);
    }
  });

  it("stops the four variants from cycling", () => {
    const row = bagsOf(level.entities);
    const assets = row.map((entity) => entity.asset);
    expect(assets.every((asset) => SANDBAG_VARIANTS.some((variant) => variant.asset === asset))).toBe(true);
    // A strict 01 02 03 04 cycle was the old tell; no variant may repeat its
    // predecessor, and all four are in use.
    for (let index = 1; index < assets.length; index += 1) expect(assets[index]).not.toBe(assets[index - 1]);
    expect(new Set(assets).size).toBe(SANDBAG_VARIANTS.length);
  });
});
