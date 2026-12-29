/**
 * The plateau's distance tone, as a tile that wraps.
 *
 * The far ground multiplies its albedo by this, per pixel, because its first
 * ring of triangles has a mean edge of 107 m and a vertex colour across that is
 * a hundred metre ramp. A texture does not care how far apart the vertices are.
 *
 * The field itself is not periodic, and a tiled field that is not periodic
 * creases once per period — at four hundred metres a crease is a line. So the
 * tile is made periodic rather than trusted to be: every point in it blends the
 * field at its own position with the field one period back in each axis,
 * weighted by where it sits. At u = 1 the weights give exactly the field at
 * u = 0, so the wrap is arithmetic rather than hope, and the test asserts it
 * with exact equality rather than a tolerance.
 */
export const toneTileValue = (
  tone: (x: number, z: number) => number,
  metres: number,
): ((u: number, v: number) => number) => {
  return (u, v) => {
    const x = u * metres;
    const z = v * metres;
    return (
      tone(x, z) * (1 - u) * (1 - v) +
      tone(x - metres, z) * u * (1 - v) +
      tone(x, z - metres) * (1 - u) * v +
      tone(x - metres, z - metres) * u * v
    );
  };
};
