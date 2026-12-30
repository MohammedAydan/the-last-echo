/**
 * Downsampling that knows a ground tile wraps.
 *
 * A tiled material is sampled with `ADDRESS_REPEAT`, so the texel to the left of
 * column 0 is column `width - 1`. A filter that clamps at the edge instead - which
 * is what `sharp().resize()` does, and what every library resize does - treats the
 * two edges as unrelated and averages each against a copy of itself. The result
 * tiles with a discontinuity, and on a 1.2 m ground tile that is a hard line every
 * 1.2 m in both directions: the seam the plateau's sand has carried, on an asset
 * that ships as a seamless tile.
 *
 * This is a box filter with wrapped indices: every output texel averages exactly
 * the input texels it covers, and the ones it covers across the wrap are the ones
 * that are actually there. It is not the sharpest kernel, but it is the one whose
 * result can be asserted: a periodic input comes out periodic, and a clamped
 * filter's does not.
 */
export interface RgbaImage {
  readonly width: number;
  readonly height: number;
  /** Four channels, row major, `width * height * 4` long. */
  readonly pixels: Uint8Array;
}

export const wrapResize = (image: RgbaImage, size: number): RgbaImage => {
  const { width, height, pixels } = image;
  const out = new Uint8Array(size * size * 4);
  const scaleX = width / size;
  const scaleY = height / size;
  for (let y = 0; y < size; y += 1) {
    const y0 = Math.floor(y * scaleY);
    const y1 = Math.max(y0 + 1, Math.floor((y + 1) * scaleY));
    for (let x = 0; x < size; x += 1) {
      const x0 = Math.floor(x * scaleX);
      const x1 = Math.max(x0 + 1, Math.floor((x + 1) * scaleX));
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let count = 0;
      for (let sy = y0; sy < y1; sy += 1) {
        const row = ((sy % height) + height) % height;
        for (let sx = x0; sx < x1; sx += 1) {
          const column = ((sx % width) + width) % width;
          const at = (row * width + column) * 4;
          r += pixels[at] ?? 0;
          g += pixels[at + 1] ?? 0;
          b += pixels[at + 2] ?? 0;
          a += pixels[at + 3] ?? 0;
          count += 1;
        }
      }
      const target = (y * size + x) * 4;
      out[target] = Math.round(r / count);
      out[target + 1] = Math.round(g / count);
      out[target + 2] = Math.round(b / count);
      out[target + 3] = Math.round(a / count);
    }
  }
  return { width: size, height: size, pixels: out };
};

/**
 * How far the wrap edge jumps, as a multiple of the image's own interior steps.
 *
 * One is seamless. The sand's 512 tile measures 2.6 to 3.1 before this pass, and
 * the point of the number is that it can be quoted before and after rather than
 * judged by eye.
 */
export const wrapDiscontinuity = (image: RgbaImage): number => {
  const { width, height, pixels } = image;
  const at = (x: number, y: number): number => pixels[(y * width + x) * 4] ?? 0;
  let edge = 0;
  let interior = 0;
  let edgeCount = 0;
  let interiorCount = 0;
  for (let y = 0; y < height; y += 1) {
    edge += Math.abs(at(0, y) - at(width - 1, y));
    edgeCount += 1;
    for (let x = 1; x < width; x += 1) {
      interior += Math.abs(at(x, y) - at(x - 1, y));
      interiorCount += 1;
    }
  }
  for (let x = 0; x < width; x += 1) {
    edge += Math.abs(at(x, 0) - at(x, height - 1));
    edgeCount += 1;
    for (let y = 1; y < height; y += 1) {
      interior += Math.abs(at(x, y) - at(x, y - 1));
      interiorCount += 1;
    }
  }
  const meanEdge = edge / edgeCount;
  const meanInterior = interior / interiorCount;
  return meanInterior <= 1e-9 ? 1 : meanEdge / meanInterior;
};
