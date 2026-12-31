/**
 * Copying a source mesh's vertex colours into a merged one, with the alpha said
 * out loud.
 *
 * Nineteen of the runtime's GLBs carry vertex colours with alpha below one, two
 * of them at 0.008 and 0.012, because an export packed **ambient occlusion or
 * wear into that channel** rather than opacity. The engine ignores vertex colour
 * alpha today, so copying it has cost nothing and shown nothing; the day a
 * material asks for vertex colours, a copied 0.008 makes a boulder see-through.
 *
 * The packed alpha is a real signal and it is being discarded here. If it is ever
 * wanted, it belongs in its own attribute and its own shader term. It must never
 * be read back as opacity: that is how this bug would come back.
 */
export const tintedColours = (source: Float32Array, count: number): Float32Array => {
  const out = new Float32Array(count * 4);
  for (let vertex = 0; vertex < count; vertex += 1) {
    out[vertex * 4] = source[vertex * 4] as number;
    out[vertex * 4 + 1] = source[vertex * 4 + 1] as number;
    out[vertex * 4 + 2] = source[vertex * 4 + 2] as number;
    out[vertex * 4 + 3] = 1;
  }
  return out;
};
