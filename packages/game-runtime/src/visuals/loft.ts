/**
 * A surface of revolution through a list of rings: the one primitive this
 * project's figure is made of.
 *
 * Pure geometry, no engine: it returns arrays and a test can assert them without
 * a graphics device. That matters because the alternative — building meshes and
 * looking at a frame — is a check that needs a renderer, and the renderer is the
 * part that keeps failing.
 */
export interface Ring {
  /** Height along the part's own axis, in metres from the joint. */
  readonly y: number;
  /** Half-width (X) and half-depth (Z). A body is not round: it is oval. */
  readonly rx: number;
  readonly rz: number;
  /** Centre offset, for a part that leans or bulges to one side. */
  readonly cx?: number;
  readonly cz?: number;
}

export interface SurfaceMesh {
  readonly positions: number[];
  readonly normals: number[];
  readonly uvs: number[];
  readonly indices: number[];
}

/**
 * A surface of revolution through `rings`, with smooth normals.
 *
 * `segments` around, one ring per entry, and the ends capped, because an open
 * end on a limb is a hole you can see through when the figure crouches.
 *
 * `arc` lets a ring span less than a full turn: that is how the jacket is open
 * at the front without a second mesh or a texture with an alpha channel.
 */
export const loft = (
  rings: readonly Ring[],
  segments: number,
  options: { readonly arc?: readonly [number, number]; readonly capTop?: boolean; readonly capBottom?: boolean } = {},
): SurfaceMesh => {
  const [start, end] = options.arc ?? [0, Math.PI * 2];
  const closed = end - start >= Math.PI * 2 - 1e-6;
  const columns = closed ? segments : segments + 1;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const point = (ring: Ring, column: number): [number, number, number] => {
    const t = start + ((end - start) * column) / segments;
    return [(ring.cx ?? 0) + Math.cos(t) * ring.rx, ring.y, (ring.cz ?? 0) + Math.sin(t) * ring.rz];
  };

  for (let row = 0; row < rings.length; row += 1) {
    const ring = rings[row] as Ring;
    const above = rings[Math.min(rings.length - 1, row + 1)] as Ring;
    const below = rings[Math.max(0, row - 1)] as Ring;
    for (let column = 0; column < columns; column += 1) {
      const p = point(ring, column);
      positions.push(p[0], p[1], p[2]);
      // Tangent along the profile and tangent around it: the cross product is
      // the normal, and it is smooth because both tangents are.
      const up = point(above, column);
      const down = point(below, column);
      const aroundA = point(ring, (column + 1) % columns);
      const aroundB = point(ring, (column - 1 + columns) % columns);
      const vx = up[0] - down[0];
      const vy = up[1] - down[1];
      const vz = up[2] - down[2];
      const ux = aroundA[0] - aroundB[0];
      const uy = aroundA[1] - aroundB[1];
      const uz = aroundA[2] - aroundB[2];
      let nx = vy * uz - vz * uy;
      let ny = vz * ux - vx * uz;
      let nz = vx * uy - vy * ux;
      const length = Math.hypot(nx, ny, nz) || 1;
      nx /= length;
      ny /= length;
      nz /= length;
      // Outward, always: an inside-out limb is a black shape.
      const radialX = p[0] - (ring.cx ?? 0);
      const radialZ = p[2] - (ring.cz ?? 0);
      if (nx * radialX + nz * radialZ < 0) {
        nx = -nx;
        ny = -ny;
        nz = -nz;
      }
      normals.push(nx, ny, nz);
      uvs.push(column / segments, row / Math.max(1, rings.length - 1));
    }
  }

  for (let row = 0; row < rings.length - 1; row += 1) {
    for (let column = 0; column < columns - 1; column += 1) {
      const a = row * columns + column;
      const b = a + 1;
      const c = a + columns;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const cap = (ring: Ring, row: number, up: boolean): void => {
    const centre = positions.length / 3;
    positions.push(ring.cx ?? 0, ring.y, ring.cz ?? 0);
    normals.push(0, up ? 1 : -1, 0);
    uvs.push(0.5, 0.5);
    for (let column = 0; column < columns - 1; column += 1) {
      const a = row * columns + column;
      const b = a + 1;
      if (up) indices.push(centre, b, a);
      else indices.push(centre, a, b);
    }
  };
  if (options.capBottom !== false) cap(rings[0] as Ring, 0, false);
  if (options.capTop !== false) cap(rings[rings.length - 1] as Ring, rings.length - 1, true);

  return { positions, normals, uvs, indices };
};

/**
 * One surface out of several, so a shape made of parts still costs one draw call.
 *
 * A hand is a palm, four fingers and a thumb: five tubes. Built as five entities
 * it would be five draw calls per hand, ten for the pair, for a shape that is
 * 45 cm from the camera at the bottom of the frame. Merged, it is one mesh with
 * the same silhouette, and the only thing that changes is the index buffer.
 */
export const mergeSurfaces = (surfaces: readonly SurfaceMesh[]): SurfaceMesh => {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (const surface of surfaces) {
    const offset = positions.length / 3;
    for (const value of surface.positions) positions.push(value);
    for (const value of surface.normals) normals.push(value);
    for (const value of surface.uvs) uvs.push(value);
    for (const index of surface.indices) indices.push(index + offset);
  }
  return { positions, normals, uvs, indices };
};

/** Triangles in a surface, which is the number a geometry change is judged on. */
export const triangleCount = (surface: SurfaceMesh): number => surface.indices.length / 3;

/**
 * A hand: a wrist that narrows, a palm that widens, four fingers that curl, and
 * a thumb on the inner edge.
 *
 * It was one tapered tube, and in the first frame anyone saw it read as a
 * rolling pin with a dark cap on the end — a cylinder has no wrist, no thumb and
 * nothing that breaks its outline. The parts are merged into a single surface,
 * so the silhouette changed and the draw calls did not: 88 triangles before, 278
 * after, one mesh either way.
 *
 * `wristY` is where the forearm ends, in the arm's own space, and `outward` is
 * the side the thumb is built on: -1 for the left arm, +1 for the right. The
 * caller then turns the hand a quarter turn about Y, which brings the thumb
 * forward and the palm against the thigh. A palm facing forward is what made the
 * old raised pose read as a pair of hands held up.
 */
export const handSurface = (wristY: number, outward: 1 | -1): SurfaceMesh => {
  const palm = loft(
    [
      // Narrow at the wrist: the joint is the difference between a limb and a tube.
      { y: wristY, rx: 0.029, rz: 0.023 },
      { y: wristY - 0.02, rx: 0.038, rz: 0.026 },
      { y: wristY - 0.055, rx: 0.043, rz: 0.026 },
      { y: wristY - 0.075, rx: 0.042, rz: 0.024 },
    ],
    12,
  );
  const knuckle = wristY - 0.075;
  const spread = [-0.031, -0.0105, 0.0105, 0.031];
  const lengths = [0.052, 0.062, 0.058, 0.046];
  const fingers = spread.map((x, index) => {
    const length = lengths[index] as number;
    return loft(
      [
        { y: knuckle, rx: 0.0115, rz: 0.012, cx: x },
        { y: knuckle - length * 0.45, rx: 0.0108, rz: 0.0115, cx: x, cz: -0.004 },
        { y: knuckle - length * 0.8, rx: 0.0098, rz: 0.0105, cx: x, cz: -0.011 },
        { y: knuckle - length, rx: 0.008, rz: 0.009, cx: x, cz: -0.019 },
      ],
      6,
    );
  });
  const thumb = loft(
    [
      { y: wristY - 0.03, rx: 0.013, rz: 0.014, cx: outward * 0.036 },
      { y: wristY - 0.055, rx: 0.012, rz: 0.013, cx: outward * 0.05, cz: -0.006 },
      { y: wristY - 0.085, rx: 0.0105, rz: 0.011, cx: outward * 0.055, cz: -0.018 },
    ],
    6,
  );
  return mergeSurfaces([palm, ...fingers, thumb]);
};
