/**
 * The GLB container, read as bytes. No decoder, no library: a GLB is a header,
 * a JSON chunk and a binary chunk, and every fault this package has to catch
 * lives in those two chunks.
 */
export interface GlbContainer {
  readonly json: GltfJson;
  readonly bin: Uint8Array;
}

export interface GltfJson {
  readonly asset?: { readonly version?: string; readonly generator?: string };
  readonly scenes?: readonly { readonly nodes?: readonly number[] }[];
  readonly nodes?: readonly { readonly mesh?: number; readonly children?: readonly number[] }[];
  readonly meshes?: readonly {
    readonly primitives?: readonly {
      readonly attributes?: Record<string, number>;
      readonly indices?: number;
      readonly material?: number;
    }[];
  }[];
  readonly accessors?: readonly {
    readonly bufferView?: number;
    readonly componentType?: number;
    readonly count?: number;
    readonly type?: string;
    readonly min?: readonly number[];
    readonly max?: readonly number[];
  }[];
  readonly bufferViews?: readonly { readonly buffer?: number; readonly byteOffset?: number; readonly byteLength?: number }[];
  readonly buffers?: readonly { readonly byteLength?: number }[];
  readonly images?: readonly { readonly bufferView?: number; readonly mimeType?: string; readonly uri?: string }[];
  readonly textures?: readonly { readonly source?: number }[];
  readonly materials?: readonly {
    readonly name?: string;
    readonly pbrMetallicRoughness?: { readonly baseColorTexture?: { readonly index?: number } };
    readonly normalTexture?: { readonly index?: number };
  }[];
}

const GLB_MAGIC = 0x46546c67; // "glTF"
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;

export const parseGlb = (bytes: Uint8Array): GlbContainer => {
  const view = new DataView(bytes.buffer as ArrayBuffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 20) throw new Error("not a GLB: shorter than a header");
  if (view.getUint32(0, true) !== GLB_MAGIC) throw new Error("not a GLB: bad magic");
  const version = view.getUint32(4, true);
  if (version !== 2) throw new Error(`not a GLB 2.0 file: version ${version}`);

  let offset = 12;
  let json: GltfJson | undefined;
  let bin: Uint8Array = new Uint8Array(0);
  while (offset + 8 <= bytes.byteLength) {
    const length = view.getUint32(offset, true);
    const type = view.getUint32(offset + 4, true);
    const start = offset + 8;
    if (start + length > bytes.byteLength) throw new Error("truncated GLB chunk");
    const chunk = bytes.subarray(start, start + length);
    if (type === CHUNK_JSON) json = JSON.parse(new TextDecoder().decode(chunk)) as GltfJson;
    else if (type === CHUNK_BIN) bin = new Uint8Array(chunk);
    offset = start + length + ((4 - (length % 4)) % 4);
  }
  if (json === undefined) throw new Error("GLB has no JSON chunk");
  return { json, bin };
};

/** The bytes an image occupies, or an empty array when the view is missing. */
export const imageBytes = (container: GlbContainer, imageIndex: number): Uint8Array => {
  const image = container.json.images?.[imageIndex];
  if (image?.bufferView === undefined) return new Uint8Array(0);
  const bufferView = container.json.bufferViews?.[image.bufferView];
  if (bufferView === undefined) return new Uint8Array(0);
  const offset = bufferView.byteOffset ?? 0;
  return container.bin.subarray(offset, offset + (bufferView.byteLength ?? 0));
};
