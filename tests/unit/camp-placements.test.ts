import { describe, expect, it } from "vitest";
import type { LevelManifest } from "@echo/shared-contracts";
import { readJson, typedGizaLevel } from "../helpers/repo.js";

/**
 * `levels/giza/camp-placements.json` is the camp's dressing plan: every prop the
 * set needs, by the library's name and by the registry id it will get. The
 * placement script only places ids that resolve, so a typo in this file is
 * invisible in the frame and waits forever. These tests fail loudly instead.
 */
interface Placement {
  readonly id: string;
  readonly library: string;
  readonly asset: string;
  readonly position: readonly [number, number, number];
  readonly yaw: number;
  readonly scale?: number;
}

interface Plan {
  readonly level: string;
  readonly placements: readonly Placement[];
}

const plan = (): Plan => readJson<Plan>("levels/giza/camp-placements.json");
const level = (): LevelManifest => typedGizaLevel();

const ASSET_ID = /^(?:prop|env|char|mat|audio|ui|vfx|anim|sky)(?:\.[a-z][a-z0-9_]*){2,4}$/;

describe("camp placement plan", () => {
  it("names the level the plan dresses", () => {
    expect(plan().level).toBe("giza/GIZA_FIELD_BASE.level.json");
  });

  it("uses a registry id shape for every asset", () => {
    const bad = plan().placements.filter((placement) => !ASSET_ID.test(placement.asset));
    expect(bad.map((placement) => `${placement.id}:${placement.asset}`)).toEqual([]);
  });

  it("names the library asset behind every placement", () => {
    const unnamed = plan().placements.filter((placement) => placement.library.trim().length === 0);
    expect(unnamed.map((placement) => placement.id)).toEqual([]);
  });

  it("keeps every id unique", () => {
    const ids = plan().placements.map((placement) => placement.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("never contradicts the level about a placed prop", () => {
    // A placement that has already been applied is in both files by design. What
    // must never happen is the two disagreeing about which asset stands there.
    const byId = new Map(level().entities.map((entity) => [entity.id, entity]));
    const wrong = plan().placements
      .filter((placement) => byId.has(placement.id))
      .filter((placement) => byId.get(placement.id)?.asset !== placement.asset)
      .map((placement) => placement.id);
    expect(wrong).toEqual([]);
  });

  it("places every prop inside the world", () => {
    const bounds = level().worldBounds;
    const outside = plan().placements.filter((placement) => {
      const [x, , z] = placement.position;
      return Math.abs(x) > bounds.x / 2 || Math.abs(z) > bounds.z / 2;
    });
    expect(outside.map((placement) => placement.id)).toEqual([]);
  });

  it("gives every prop a yaw and a positive scale", () => {
    const bad = plan().placements.filter(
      (placement) => !Number.isFinite(placement.yaw) || (placement.scale !== undefined && placement.scale <= 0),
    );
    expect(bad.map((placement) => placement.id)).toEqual([]);
  });
});
