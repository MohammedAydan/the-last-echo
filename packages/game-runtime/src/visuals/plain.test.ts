import { describe, expect, it } from "vitest";
import { FIELDS, GROVES, crownGeometry, fieldGeometry, palmCrowns, trackGeometry, trackPoints } from "./plain.js";

const flat = (): number => 0;

describe("the valley floor", () => {
  it("puts the groves where the band is, and every palm on the ground", () => {
    const crowns = palmCrowns(flat);
    expect(crowns.length).toBe(GROVES.reduce((total, grove) => total + grove.palms, 0));
    for (const [x, , z] of crowns) {
      const distance = Math.hypot(x, z);
      expect(distance).toBeGreaterThan(250);
      expect(distance).toBeLessThan(700);
    }
    // The crown's centre is the lift plus a third of its own height above ground.
    const lifted = palmCrowns((x, z) => x + z);
    for (const [index, [x, y, z]] of lifted.entries()) {
      expect(y - (x + z)).toBeGreaterThan(8);
      expect(y - (x + z)).toBeLessThan(14);
      void index;
    }
  });

  it("draws each crown as eight triangles and nothing more", () => {
    const crowns = palmCrowns(flat);
    const mesh = crownGeometry(crowns, 3.6);
    expect(mesh.indices.length / 3).toBe(crowns.length * 8);
    expect(mesh.positions.length / 3).toBe(crowns.length * 6);
    for (let index = 0; index < mesh.normals.length; index += 3) {
      expect(Math.hypot(mesh.normals[index] as number, mesh.normals[index + 1] as number, mesh.normals[index + 2] as number)).toBeCloseTo(1, 5);
    }
  });

  it("lays one flat quad per field, facing up", () => {
    const mesh = fieldGeometry(flat);
    expect(mesh.indices.length / 3).toBe(FIELDS.length * 2);
    for (let index = 0; index < mesh.normals.length; index += 3) {
      expect(mesh.normals[index + 1]).toBe(1);
    }
  });

  it("runs the track from the dig to the village, on the ground the whole way", () => {
    const ground = (x: number, z: number): number => -Math.hypot(x, z) * 0.08;
    const points = trackPoints(ground);
    const first = points[0] as readonly [number, number, number];
    const last = points[points.length - 1] as readonly [number, number, number];
    expect(Math.hypot(first[0] - 12, first[2] - 7)).toBeLessThan(0.001);
    expect(Math.hypot(last[0], last[2])).toBeCloseTo(470, 0);
    for (const [x, y, z] of points) {
      expect(y).toBeCloseTo(ground(x, z) + 0.06, 6);
    }
    // And it only ever goes down, because the valley only goes down.
    for (let index = 1; index < points.length; index += 1) {
      expect((points[index] as readonly [number, number, number])[1]).toBeLessThanOrEqual((points[index - 1] as readonly [number, number, number])[1] + 1e-9);
    }
  });

  it("gives the track a ribbon six metres wide", () => {
    const points = trackPoints(flat);
    const mesh = trackGeometry(points);
    expect(mesh.positions.length / 3).toBe(points.length * 2);
    expect(mesh.indices.length / 3).toBe((points.length - 1) * 2);
    const a = mesh.positions.slice(0, 3);
    const b = mesh.positions.slice(3, 6);
    expect(Math.hypot((a[0] as number) - (b[0] as number), (a[2] as number) - (b[2] as number))).toBeCloseTo(6, 6);
  });
});
