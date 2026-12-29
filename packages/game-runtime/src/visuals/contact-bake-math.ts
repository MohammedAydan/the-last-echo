/**
 * The arithmetic behind the sandbag contact bake, kept apart from the engine so
 * a unit test can reach it without a browser.
 */

/** Smooth 1 at the contact, 0 at the band's outer edge. */
export const contactFalloff = (distance: number, band: number): number => {
  if (band <= 0) return 0;
  if (distance <= 0) return 1;
  if (distance >= band) return 0;
  const t = 1 - distance / band;
  return t * t * (3 - 2 * t);
};

/**
 * Deterministic per-bag tint. The same bag keeps the same colour between runs,
 * which is what makes a measured frame comparable to the next one.
 */
export const tintFor = (id: string, spread: number): readonly [number, number, number] => {
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < id.length; i += 1) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  const brightness = ((hash & 0xffff) / 0xffff) * 2 - 1;
  const warmth = (((hash >>> 16) & 0xffff) / 0xffff) * 2 - 1;
  const scale = 1 + brightness * spread;
  // A little hue drift, not just brightness: hessian ages toward grey and
  // damp toward green, so the warm and blue channels move in opposite ways.
  return [
    scale * (1 + warmth * spread * 0.30),
    scale,
    scale * (1 - warmth * spread * 0.45),
  ];
};
