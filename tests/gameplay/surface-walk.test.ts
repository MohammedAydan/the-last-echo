/**
 * The surface a foot lands on, measured by walking the player across the level.
 *
 * This is the chain the audio agent measured as silent: the controller emits
 * `audio.step.<surface>`, the audio runtime plays the take and starts the bed for
 * that surface, and everything downstream is correct — but the surface arriving
 * at the bottom of the chain was "sand" for the whole world, because the
 * collision world's surface had no source and defaulted.
 *
 * So the check is not that a function returns the right string. It is that a
 * player who walks from the plateau to the camp to the gravel apron to the dug
 * floor hears four different footsteps, and that the surface in each step event
 * is the one the ground under the boot is drawn with.
 *
 * The numbers are printed, not only asserted: a table of position, ground kind
 * and surface is the evidence, and three identical rows would be the bug.
 */
import { describe, expect, it } from "vitest";
import { CollisionWorld, IDLE_INPUT, PlayerController, type PlayerInput } from "@echo/gameplay";
import { cutFor, supportAt, supportContext } from "@echo/support";
import type { SurfaceType } from "@echo/shared-contracts";
import { groundKindAt, groundSurfaceAt } from "../../packages/game-runtime/src/visuals/ground-surface.js";
import { typedGizaLevel } from "../helpers/repo.js";

const level = typedGizaLevel();
const structures = level.structures ?? [];
const cuts = structures.filter((spec) => spec.kind === "excavation" || spec.kind === "trench").map(cutFor);
const support = supportContext(structures, level.worldBounds);

const ground = (x: number, z: number): number => supportAt(x, z, support);
const colliders = (level.colliders ?? []).map((collider) => ({
  id: collider.id,
  min: collider.min,
  max: collider.max,
  surface: collider.surface,
}));

/** The world the player actually walks in, with the surface coming from the ground. */
const world = new CollisionWorld(colliders, ground, (x, z) => groundSurfaceAt(cuts, x, z));

interface Stop {
  readonly name: string;
  readonly at: readonly [number, number];
  readonly yaw: number;
}

const STOPS: readonly Stop[] = [
  { name: "plateau", at: [-2.5, -7], yaw: 0 },
  { name: "camp clearing", at: [-4, 12], yaw: Math.PI },
  { name: "gravel apron", at: [12, -1], yaw: Math.PI },
  { name: "dug floor", at: [12, 7], yaw: Math.PI },
];

const input = (overrides: Partial<PlayerInput> = {}): PlayerInput => ({ ...IDLE_INPUT, ...overrides });

/** Walks half a second and collects the surface of every step it took. */
const walk = (stop: Stop): readonly SurfaceType[] => {
  const [x, z] = stop.at;
  const controller = new PlayerController({ world, spawn: [x, ground(x, z), z], yaw: stop.yaw });
  const heard: SurfaceType[] = [];
  for (let frame = 0; frame < 40; frame += 1) {
    const step = controller.update(1 / 60, input({ forward: 1 }));
    if (step !== null) heard.push(step.surface);
  }
  return heard;
};

describe("walking across the level", () => {
  it("reports the surface of the ground under the boot, and it changes", () => {
    const rows = STOPS.map((stop) => {
      const heard = walk(stop);
      const [x, z] = stop.at;
      return {
        stop: stop.name,
        kind: groundKindAt(cuts, x, z),
        surface: groundSurfaceAt(cuts, x, z),
        heard: [...new Set(heard)],
      };
    });
    console.log(
      ["where".padEnd(16), "kind".padEnd(8), "surface".padEnd(8), "steps"].join(" ")
        + "\n"
        + rows.map((row) => `${row.stop.padEnd(16)} ${row.kind.padEnd(8)} ${row.surface.padEnd(8)} ${row.heard.join(",") || "(none)"}`).join("\n"),
    );

    // Every step the player took carried the surface of the ground it landed on.
    for (const row of rows) {
      expect(row.heard.length).toBeGreaterThan(0);
      for (const surface of row.heard) expect(surface).toBe(row.surface);
    }

    // The three the plateau, the apron and the dug floor report are three
    // different surfaces: this is the whole defect, in one assertion.
    const distinct = new Set(rows.map((row) => row.surface));
    expect(distinct.size).toBeGreaterThanOrEqual(3);
    // The camp's dusty soil is sand under a foot by design: same grain, dry and
    // walked over, and there is no separate soil take in the library.
    expect(rows.find((row) => row.stop === "camp clearing")?.surface).toBe("sand");
    // The dug floor is not the apron around it, which is what it used to say.
    expect(rows.find((row) => row.stop === "dug floor")?.surface).toBe("rubble");
    expect(rows.find((row) => row.stop === "gravel apron")?.surface).toBe("gravel");
  });

  it("changes the step event when the surface changes, not the step rate", () => {
    // The same walk over the apron and over the dug floor produces the same
    // number of steps and different event ids: the surface changes the sound,
    // and nothing else about the gait.
    const apron = walk(STOPS[2] as Stop);
    const floor = walk(STOPS[3] as Stop);
    expect(apron.length).toBe(floor.length);
    expect(new Set(apron)).toEqual(new Set(["gravel"]));
    expect(new Set(floor)).toEqual(new Set(["rubble"]));
  });
});
