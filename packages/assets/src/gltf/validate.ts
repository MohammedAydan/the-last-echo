/**
 * The structural checks a runtime GLB has to pass before it is registered.
 *
 * Every rule here exists because the pipeline shipped the fault it catches at
 * least once:
 *  - a texture with a zero-length bufferView: a missing `await` on an image
 *    encode wrote an empty normal map and the surface rendered as bare leather;
 *  - a texture larger than the pipeline cap: a 4k map in a 2048 pipeline;
 *  - a material quad whose UV span does not match its declared tile: the weave
 *    or stone then renders at the wrong physical size, which is the same class
 *    of fault as a prop built to the wrong scale.
 *
 * Pure over bytes: no file system, no decoder, no engine.
 */
import { imageBytes, parseGlb, type GlbContainer } from "./container.js";
import { readImageSize } from "./texture.js";

export type IssueCode =
  | "glb.unreadable"
  | "image.empty"
  | "image.oversize"
  | "image.undecodable"
  | "texture.missing-source"
  | "mesh.no-position"
  | "mesh.empty-index"
  | "mesh.index-not-triangles"
  | "mesh.normal-count"
  | "mesh.position-not-finite"
  | "material.tile-mismatch";

export interface ValidationIssue {
  readonly code: IssueCode;
  readonly message: string;
}

export interface ValidateOptions {
  /** Longest edge a texture may have. The pipeline cap is 2048. */
  readonly maxTexturePixels?: number;
  /** For a library material: the metres one tile is declared to cover. */
  readonly tileMeters?: number;
}

export const DEFAULT_MAX_TEXTURE_PIXELS = 2048;

const finite = (value: number): boolean => Number.isFinite(value);

export const validateGlb = (bytes: Uint8Array, options: ValidateOptions = {}): readonly ValidationIssue[] => {
  const maxTexturePixels = options.maxTexturePixels ?? DEFAULT_MAX_TEXTURE_PIXELS;
  const issues: ValidationIssue[] = [];
  let container: GlbContainer;
  try {
    container = parseGlb(bytes);
  } catch (error) {
    return [{ code: "glb.unreadable", message: (error as Error).message }];
  }
  const { json } = container;

  (json.images ?? []).forEach((image, index) => {
    if (image.uri !== undefined) {
      issues.push({ code: "image.empty", message: `image ${index} points at an external uri (${image.uri}); runtime GLBs embed their maps` });
      return;
    }
    const data = imageBytes(container, index);
    if (data.byteLength === 0) {
      issues.push({ code: "image.empty", message: `image ${index} has an empty bufferView: the texture is 0 bytes` });
      return;
    }
    const size = readImageSize(data);
    if (size.format === "unknown") {
      issues.push({ code: "image.undecodable", message: `image ${index} is neither JPEG nor PNG` });
      return;
    }
    const longest = Math.max(size.width, size.height);
    if (longest > maxTexturePixels) {
      issues.push({
        code: "image.oversize",
        message: `image ${index} is ${size.width}x${size.height}, over the ${maxTexturePixels}px cap`,
      });
    }
  });

  (json.textures ?? []).forEach((texture, index) => {
    if (texture.source === undefined) {
      issues.push({ code: "texture.missing-source", message: `texture ${index} has no source image` });
    }
  });

  (json.meshes ?? []).forEach((mesh, meshIndex) => {
    (mesh.primitives ?? []).forEach((primitive, primitiveIndex) => {
      const where = `mesh ${meshIndex} primitive ${primitiveIndex}`;
      const positionAccessor = primitive.attributes?.["POSITION"];
      if (positionAccessor === undefined) {
        issues.push({ code: "mesh.no-position", message: `${where} has no POSITION attribute` });
        return;
      }
      const positions = json.accessors?.[positionAccessor];
      const normalAccessor = primitive.attributes?.["NORMAL"];
      const normals = normalAccessor === undefined ? undefined : json.accessors?.[normalAccessor];
      if (positions !== undefined && normals !== undefined && positions.count !== normals.count) {
        issues.push({
          code: "mesh.normal-count",
          message: `${where} has ${positions.count} positions and ${normals.count} normals`,
        });
      }
      if (positions?.min !== undefined && !positions.min.every(finite)) {
        issues.push({ code: "mesh.position-not-finite", message: `${where} has a non-finite POSITION bound` });
      }
      const indices = primitive.indices === undefined ? undefined : json.accessors?.[primitive.indices];
      if (indices !== undefined) {
        const count = indices.count ?? 0;
        if (count === 0) {
          issues.push({ code: "mesh.empty-index", message: `${where} has an index accessor with 0 indices` });
        } else if (count % 3 !== 0) {
          issues.push({ code: "mesh.index-not-triangles", message: `${where} has ${count} indices, not a multiple of 3` });
        }
      }
    });
  });

  if (options.tileMeters !== undefined) {
    const span = uvSpan(container);
    if (span !== undefined) {
      const expected = 1 / options.tileMeters;
      if (Math.abs(span - expected) > expected * 0.02) {
        issues.push({
          code: "material.tile-mismatch",
          message: `the quad's UV span is ${span.toFixed(3)}, so one tile covers ${(1 / span).toFixed(3)} m, not the declared ${options.tileMeters} m`,
        });
      }
    }
  }

  return issues;
};

/**
 * The UV range covered by a material library quad. The library builds each
 * material as a 1 m plane, so the span is 1 / tileMeters.
 */
const uvSpan = (container: GlbContainer): number | undefined => {
  const { json, bin } = container;
  const primitive = json.meshes?.[0]?.primitives?.[0];
  const accessorIndex = primitive?.attributes?.["TEXCOORD_0"];
  if (accessorIndex === undefined) return undefined;
  const accessor = json.accessors?.[accessorIndex];
  if (accessor?.bufferView === undefined) return undefined;
  const view = json.bufferViews?.[accessor.bufferView];
  if (view === undefined) return undefined;
  const offset = view.byteOffset ?? 0;
  const floats = new DataView(bin.buffer as ArrayBuffer, bin.byteOffset + offset, view.byteLength ?? 0);
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i + 4 <= (view.byteLength ?? 0); i += 4) {
    const value = floats.getFloat32(i, true);
    if (!finite(value)) continue;
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  return Number.isFinite(min) && Number.isFinite(max) ? max - min : undefined;
};
