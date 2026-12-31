import { describe, expect, it } from "vitest";
import { SPHINX, sphinxGeometry } from "./sphinx.js";

const mesh = sphinxGeometry();

describe("the Sphinx", () => {
  it("is 73 m long and 20 m high, which is 3.65 to 1", () => {
    const xs = mesh.positions.filter((_, index) => index % 3 === 0);
    const ys = mesh.positions.filter((_, index) => index % 3 === 1);
    const length = Math.max(...xs) - Math.min(...xs);
    const height = Math.max(...ys) - Math.min(...ys);
    expect(length).toBeCloseTo(SPHINX.length, 6);
    expect(height).toBeCloseTo(SPHINX.height, 6);
    expect(length / height).toBeCloseTo(3.65, 2);
  });

  it("stands on the ground and keeps its feet under it", () => {
    const ys = mesh.positions.filter((_, index) => index % 3 === 1);
    const zs = mesh.positions.filter((_, index) => index % 3 === 2);
    expect(Math.min(...ys)).toBe(0);
    expect(Math.max(...zs)).toBeLessThanOrEqual(7.5);
    expect(Math.min(...zs)).toBeGreaterThanOrEqual(-7.5);
  });

  it("flares the nemes: widest at the shoulders, narrow at the crown", () => {
    // The headdress is the only geometry between the shoulders and the crown, so
    // its own vertices are the measurement: nine metres across the bottom, four
    // across the top.
    const at = (y: number): number => {
      let widest = 0;
      for (let index = 0; index < mesh.positions.length; index += 3) {
        const x = mesh.positions[index] as number;
        const py = mesh.positions[index + 1] as number;
        if (x < 50 || x > 62 || Math.abs(py - y) > 1e-6) continue;
        widest = Math.max(widest, Math.abs(mesh.positions[index + 2] as number));
      }
      return widest;
    };
    expect(at(12)).toBeCloseTo(4.5, 6);
    expect(at(20)).toBeCloseTo(2, 6);
    expect(at(12)).toBeGreaterThan(at(20) * 2);
  });

  it("puts the head at the east end and the rump at the west", () => {
    // The tallest points are the headdress, and they are in the eastern half.
    let tallest = { x: 0, y: -1 };
    for (let index = 0; index < mesh.positions.length; index += 3) {
      const y = mesh.positions[index + 1] as number;
      if (y > tallest.y) tallest = { x: mesh.positions[index] as number, y };
    }
    expect(tallest.x).toBeGreaterThan(SPHINX.length / 2);
  });

  it("is cheap enough to be scenery", () => {
    // Eight boxes and a taper: 53 quads.
    expect(mesh.indices.length / 3).toBe(106);
  });
});
