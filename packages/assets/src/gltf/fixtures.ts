/**
 * GLB fixtures, assembled byte by byte. They exist so the validator is tested
 * against the exact faults it is supposed to catch - an empty normal map, a 4k
 * map in a 2048 pipeline, a quad whose tile is the wrong physical size - rather
 * than against a healthy asset that proves nothing.
 */
export const jpegHeader = (width: number, height: number): Uint8Array => {
  const bytes = new Uint8Array(20);
  bytes[0] = 0xff;
  bytes[1] = 0xd8;
  bytes[2] = 0xff;
  bytes[3] = 0xc0;
  bytes[4] = 0x00;
  bytes[5] = 0x11;
  bytes[6] = 0x08;
  bytes[7] = (height >> 8) & 0xff;
  bytes[8] = height & 0xff;
  bytes[9] = (width >> 8) & 0xff;
  bytes[10] = width & 0xff;
  return bytes;
};

export const buildGlb = (json: unknown, bin: Uint8Array): Uint8Array => {
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonPad = (4 - (jsonBytes.length % 4)) % 4;
  const binPad = (4 - (bin.length % 4)) % 4;
  const jsonLen = jsonBytes.length + jsonPad;
  const binLen = bin.length + binPad;
  const total = 12 + 8 + jsonLen + (binLen > 0 ? 8 + binLen : 0);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonLen, true);
  view.setUint32(16, 0x4e4f534a, true);
  out.set(jsonBytes, 20);
  for (let i = 0; i < jsonPad; i += 1) out[20 + jsonBytes.length + i] = 0x20;
  if (binLen > 0) {
    const offset = 20 + jsonLen;
    view.setUint32(offset, binLen, true);
    view.setUint32(offset + 4, 0x004e4942, true);
    out.set(bin, offset + 8);
  }
  return out;
};

export interface QuadOptions {
  readonly image?: Uint8Array;
  readonly uvMax?: number;
  readonly indices?: number;
}

/** A one-quad GLB carrying one texture, in the shape the material library ships. */
export const quadGlb = ({ image = jpegHeader(512, 512), uvMax = 1, indices = 6 }: QuadOptions = {}): Uint8Array => {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1]);
  const uvs = new Float32Array([0, 0, uvMax, 0, uvMax, uvMax, 0, uvMax]);
  const indexData = new Uint16Array([0, 1, 2, 0, 2, 3].slice(0, indices));
  const bin = new Uint8Array(positions.byteLength + uvs.byteLength + indexData.byteLength);
  bin.set(new Uint8Array(positions.buffer), 0);
  bin.set(new Uint8Array(uvs.buffer), positions.byteLength);
  bin.set(new Uint8Array(indexData.buffer), positions.byteLength + uvs.byteLength);
  const imageOffset = positions.byteLength + uvs.byteLength + indexData.byteLength;
  const full = new Uint8Array(imageOffset + image.byteLength);
  full.set(bin, 0);
  full.set(image, imageOffset);
  const json = {
    asset: { version: "2.0" },
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 2, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    textures: [{ source: 0 }],
    images: [{ bufferView: 3, mimeType: "image/jpeg" }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 4, type: "VEC3", min: [0, 0, 0], max: [1, 0, 1] },
      { bufferView: 1, componentType: 5126, count: 4, type: "VEC2" },
      { bufferView: 2, componentType: 5123, count: indexData.length, type: "SCALAR" },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: positions.byteLength },
      { buffer: 0, byteOffset: positions.byteLength, byteLength: uvs.byteLength },
      { buffer: 0, byteOffset: positions.byteLength + uvs.byteLength, byteLength: indexData.byteLength },
      { buffer: 0, byteOffset: imageOffset, byteLength: image.byteLength },
    ],
    buffers: [{ byteLength: full.byteLength }],
  };
  return buildGlb(json, full);
};
