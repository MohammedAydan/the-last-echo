/**
 * Image dimensions from the bytes, for the two formats this project ships:
 * JPEG and PNG. A 4k map in a 2048 pipeline is invisible in a viewer and
 * expensive on the card, so the size is read rather than trusted.
 */
export interface ImageSize {
  readonly width: number;
  readonly height: number;
  readonly format: "jpeg" | "png" | "unknown";
}

const pngSize = (bytes: Uint8Array): ImageSize | undefined => {
  if (bytes.byteLength < 24) return undefined;
  if (bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47) return undefined;
  const view = new DataView(bytes.buffer as ArrayBuffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16, false), height: view.getUint32(20, false), format: "png" };
};

const jpegSize = (bytes: Uint8Array): ImageSize | undefined => {
  if (bytes.byteLength < 4) return undefined;
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return undefined;
  const view = new DataView(bytes.buffer as ArrayBuffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2;
  while (offset + 4 <= bytes.byteLength) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = bytes[offset + 1] ?? 0;
    // SOF0..SOF15, excluding DHT (c4), JPG (c8) and DAC (cc)
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return {
        height: view.getUint16(offset + 5, false),
        width: view.getUint16(offset + 7, false),
        format: "jpeg",
      };
    }
    const length = view.getUint16(offset + 2, false);
    if (length <= 0) break;
    offset += 2 + length;
  }
  return undefined;
};

export const readImageSize = (bytes: Uint8Array): ImageSize =>
  pngSize(bytes) ?? jpegSize(bytes) ?? { width: 0, height: 0, format: "unknown" };
