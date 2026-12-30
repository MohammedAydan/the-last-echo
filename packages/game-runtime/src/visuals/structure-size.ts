/**
 * A structure's declared size is the size it renders at.
 *
 * The level says `tent_a` is 3.0 x 2.6 x 3.0 m and the model it names is
 * 4.662 x 3.125 x 4.664 m, so the render disagreed with the data by 55 percent
 * across and 56 percent up. The tent's own collider is 3.098 x 2.6 x 3.07,
 * which already matches the declared size, so the level is not the outlier and
 * the model is not going to be re-authored for one camp: the size field wins and
 * the instance is scaled to it.
 *
 * Every other structure in this level is built procedurally from its size, so
 * scaling the modelled ones makes `size` mean one thing for all of them.
 */
export type Extent = readonly [number, number, number];

/**
 * The scale that makes a model of `extent` render at `size`, axis by axis.
 *
 * Axis by axis rather than uniformly because the mismatch is not uniform, and a
 * uniform scale would leave the tent either too tall or too wide.
 */
export const scaleForDeclaredSize = (extent: Extent, size: Extent): [number, number, number] => {
  const axis = (model: number, declared: number): number => {
    if (!(model > 1e-6) || !(declared > 1e-6)) return 1;
    return declared / model;
  };
  return [axis(extent[0], size[0]), axis(extent[1], size[1]), axis(extent[2], size[2])];
};
