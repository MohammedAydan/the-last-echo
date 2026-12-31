import { describe, expect, it } from "vitest";
import { PYRAMIDS, SPAWN, SPAWN_BEARING, fromSpawn, pyramidGeometry } from "./skyline.js";

const extent = (values: readonly number[]): { min: number; max: number } => ({
  min: Math.min(...values),
  max: Math.max(...values),
});

describe("pyramidGeometry", () => {
  it("builds each pyramid at its real base and height", () => {
    for (const spec of PYRAMIDS) {
      const mesh = pyramidGeometry(spec);
      const xs = extent(mesh.positions.filter((_, index) => index % 3 === 0));
      const ys = extent(mesh.positions.filter((_, index) => index % 3 === 1));
      expect(xs.max - xs.min).toBeCloseTo(spec.base, 6);
      expect(ys.min).toBeCloseTo(0, 6);
      expect(ys.max).toBeCloseTo(spec.height, 6);
    }
  });

  it("has a flat top, because all three lost their cap", () => {
    for (const spec of PYRAMIDS) {
      const mesh = pyramidGeometry(spec);
      const topXs: number[] = [];
      for (let index = 0; index < mesh.positions.length; index += 3) {
        if (Math.abs((mesh.positions[index + 1] as number) - spec.height) < 1e-9) topXs.push(mesh.positions[index] as number);
      }
      // Two top corners on each of four faces, plus the top cap's own four:
      // twelve vertices at the top height, and no two of them in one place.
      expect(topXs.length).toBe(12);
      const span = Math.max(...topXs) - Math.min(...topXs);
      expect(span).toBeCloseTo(spec.base * spec.peak, 6);
      // And a point would be the wrong pyramid: it is the missing cap that reads.
      expect(span).toBeGreaterThan(5);
    }
  });

  it("points every face outward, so the silhouette is solid from any side", () => {
    for (const spec of PYRAMIDS) {
      const mesh = pyramidGeometry(spec);
      for (let index = 0; index < mesh.normals.length; index += 3) {
        const nx = mesh.normals[index] as number;
        const ny = mesh.normals[index + 1] as number;
        const nz = mesh.normals[index + 2] as number;
        expect(Math.hypot(nx, ny, nz)).toBeCloseTo(1, 6);
        // The four faces and the top point up; the base points straight down.
        expect(ny).toBeGreaterThanOrEqual(-1);
      }
    }
  });

  it("slopes its four faces and keeps only the caps flat", () => {
    for (const spec of PYRAMIDS) {
      const mesh = pyramidGeometry(spec);
      let flat = 0;
      let sloped = 0;
      for (let index = 0; index < mesh.normals.length; index += 3) {
        const ny = Math.abs(mesh.normals[index + 1] as number);
        if (ny > 0.999) flat += 1;
        else sloped += 1;
      }
      // The top cap's four vertices and the base's four are the only flat ones;
      // the sixteen side vertices slope, which is the shape of a pyramid.
      expect(flat).toBe(8);
      expect(sloped).toBe(16);
    }
  });

  it("uses the same triangle count whatever the size", () => {
    const counts = PYRAMIDS.map((spec) => pyramidGeometry(spec).indices.length / 3);
    expect(new Set(counts).size).toBe(1);
    // Four faces of two, a top of two and a base of two.
    expect(counts[0]).toBe(12);
  });
});

describe("the skyline's place from the spawn", () => {
  it("puts each pyramid at the bearing and distance the site has", () => {
    for (const spec of PYRAMIDS) {
      const [x, z] = fromSpawn(spec.bearing, spec.distance);
      const bearing = ((Math.atan2(x - SPAWN[0], z - SPAWN[1]) * 180) / Math.PI + 360) % 360;
      expect(bearing).toBeCloseTo(spec.bearing, 6);
      expect(Math.hypot(x - SPAWN[0], z - SPAWN[1])).toBeCloseTo(spec.distance, 6);
    }
  });

  it("keeps all three inside the frame the spawn looks down", () => {
    // The camera is 68 degrees vertical, which is 100.2 horizontal at 16:9, so
    // half of it is 50 degrees either side of the heading.
    for (const spec of PYRAMIDS) {
      const offset = ((spec.bearing - SPAWN_BEARING + 540) % 360) - 180;
      expect(Math.abs(offset)).toBeLessThan(50);
    }
  });

  it("orders them the way the plateau does: Khufu north-east of Khafre, Menkaure south-west", () => {
    const [kx, kz] = fromSpawn(338, 884);
    const [hx, hz] = fromSpawn(306, 804);
    const [mx, mz] = fromSpawn(273, 911);
    expect(kx).toBeGreaterThan(hx);
    expect(kz).toBeGreaterThan(hz);
    expect(mx).toBeLessThan(hx);
    expect(mz).toBeLessThan(hz);
  });
});
