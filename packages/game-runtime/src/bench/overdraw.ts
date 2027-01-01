/**
 * Overdraw: how many triangles cover each cell of the frame.
 *
 * `docs/OVERDRAW_RANKING.md` records the method and the numbers it produced:
 * bounding boxes were tried and were wrong, so the count comes from
 * rasterising the real triangles of every visible mesh in the camera pass.
 * This is that rasteriser, in the page, published as `__ECHO_OVERDRAW__` when
 * the URL carries `?overdraw=1`.
 *
 * What it does not do: it does not count the shadow pass or the post stack, it
 * does not weigh a triangle by the material's shader cost, and it does not
 * resolve depth. Two triangles covering a cell count as two layers whether the
 * second one is behind the first. That is the same thing the published table
 * measures - the point is which geometry covers the frame, not what the GPU
 * keeps.
 */

interface Mat4Like {
  readonly data: Float32Array;
}

interface CameraLike {
  readonly projectionMatrix: Mat4Like;
  readonly viewMatrix: Mat4Like;
}

interface MeshLike {
  readonly vertexBuffer?: { readonly numVertices?: number };
  getPositions?: (target?: number[]) => number[];
  getIndices?: (target?: number[]) => number[];
  readonly primitive?: readonly { readonly base: number; readonly count: number }[];
}

interface MaterialLike {
  readonly cull?: number;
  readonly name?: string;
}

interface InstanceLike {
  readonly visible?: boolean;
  readonly mesh?: MeshLike;
  readonly material?: MaterialLike;
  readonly node?: { getWorldTransform?: () => Mat4Like; name?: string };
  readonly aabb?: unknown;
}

export interface OverdrawMeshRow {
  readonly name: string;
  readonly triangles: number;
  /** Cell-triangle pairs over the whole frame, so 1.0 is one screen's worth. */
  readonly screens: number;
  /** The same in the un-culled pass, so a culled face is visible as a difference. */
  readonly rawScreens: number;
}

export interface OverdrawResult {
  readonly columns: number;
  readonly rows: number;
  readonly cells: number;
  readonly covered: number;
  readonly triangles: number;
  readonly meshes: number;
  /** Mean layers per cell over every cell of the grid, cull modes applied. */
  readonly meanLayers: number;
  readonly maxLayers: number;
  /** The same without any cull test: the number the GPU does not pay. */
  readonly rawMeanLayers: number;
  readonly rawMaxLayers: number;
  readonly histogram: readonly { readonly layers: string; readonly cells: number }[];
  readonly byMesh: readonly OverdrawMeshRow[];
}

const COLUMNS = 160;
const ROWS = 81;
const CELLS = COLUMNS * ROWS;

// PlayCanvas CULLFACE_NONE = 0, FRONT = 1, BACK = 2. A face is dropped by the
// front-face test when the cull mode is BACK and the screen-space winding is
// clockwise (negative signed area with y down), and by FRONT when it is the
// other way round.
const CULL_NONE = 0;
const CULL_FRONT = 1;

const multiply = (a: Float32Array, b: Float32Array): Float64Array => {
  const out = new Float64Array(16);
  for (let column = 0; column < 4; column += 1) {
    for (let row = 0; row < 4; row += 1) {
      let sum = 0;
      for (let k = 0; k < 4; k += 1) sum += a[k * 4 + row]! * b[column * 4 + k]!;
      out[column * 4 + row] = sum;
    }
  }
  return out;
};

export const rasteriseOverdraw = (app: {
  root: { forEach(callback: (node: unknown) => void): void };
}): OverdrawResult | null => {
  let camera: CameraLike | undefined;
  app.root.forEach((node) => {
    const typed = node as { camera?: CameraLike };
    if (camera === undefined && typed.camera !== undefined) camera = typed.camera;
  });
  if (camera === undefined) return null;
  const viewProjection = multiply(camera.projectionMatrix.data, camera.viewMatrix.data);

  const layers = new Uint32Array(CELLS);
  const rawLayers = new Uint32Array(CELLS);
  const byMesh = new Map<string, { triangles: number; pairs: number; rawPairs: number }>();
  let triangles = 0;
  let meshes = 0;

  const project = (x: number, y: number, z: number): [number, number, number] => {
    const cx = viewProjection[0]! * x + viewProjection[4]! * y + viewProjection[8]! * z + viewProjection[12]!;
    const cy = viewProjection[1]! * x + viewProjection[5]! * y + viewProjection[9]! * z + viewProjection[13]!;
    const cw = viewProjection[3]! * x + viewProjection[7]! * y + viewProjection[11]! * z + viewProjection[15]!;
    if (cw <= 1e-6) return [0, 0, 0];
    return [cx / cw, cy / cw, cw];
  };

  app.root.forEach((node) => {
    const entity = node as {
      enabled?: boolean;
      render?: { meshInstances?: readonly InstanceLike[]; enabled?: boolean };
    };
    const instances = entity.render?.meshInstances;
    if (entity.enabled === false || entity.render?.enabled === false || instances === undefined) return;
    for (const instance of instances) {
      if (instance.visible === false) continue;
      const mesh = instance.mesh;
      if (mesh?.getPositions === undefined || mesh.vertexBuffer === undefined) continue;
      const world = instance.node?.getWorldTransform?.();
      if (world === undefined) continue;
      const positions = mesh.getPositions([]);
      const indices = mesh.getIndices?.([]) ?? [];
      const primitives = mesh.primitive ?? [{ base: 0, count: indices.length }];
      const name = instance.node?.name ?? mesh.vertexBuffer.numVertices?.toString() ?? "unnamed";
      const cull = instance.material?.cull ?? CULL_NONE;
      const row = byMesh.get(name) ?? { triangles: 0, pairs: 0, rawPairs: 0 };
      const m = world.data;

      const screen = (index: number): [number, number, number] => {
        const x = positions[index * 3]!;
        const y = positions[index * 3 + 1]!;
        const z = positions[index * 3 + 2]!;
        const wx = m[0]! * x + m[4]! * y + m[8]! * z + m[12]!;
        const wy = m[1]! * x + m[5]! * y + m[9]! * z + m[13]!;
        const wz = m[2]! * x + m[6]! * y + m[10]! * z + m[14]!;
        return project(wx, wy, wz);
      };

      for (const primitive of primitives) {
        const end = primitive.base + primitive.count;
        for (let at = primitive.base; at + 2 < end; at += 3) {
          const i0 = indices.length > 0 ? indices[at]! : at;
          const i1 = indices.length > 0 ? indices[at + 1]! : at + 1;
          const i2 = indices.length > 0 ? indices[at + 2]! : at + 2;
          const a = screen(i0);
          const b = screen(i1);
          const c = screen(i2);
          if (a[2] === 0 || b[2] === 0 || c[2] === 0) continue;
          // Screen space with y down: the signed area's sign is the winding.
          const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
          const culled = cull === CULL_FRONT ? area > 0 : cull === CULL_NONE ? false : area < 0;
          const minX = Math.max(0, Math.min(COLUMNS - 1, Math.floor(((Math.min(a[0], b[0], c[0]) + 1) / 2) * COLUMNS)));
          const maxX = Math.max(0, Math.min(COLUMNS - 1, Math.ceil(((Math.max(a[0], b[0], c[0]) + 1) / 2) * COLUMNS) - 1));
          const minY = Math.max(0, Math.min(ROWS - 1, Math.floor(((Math.min(a[1], b[1], c[1]) + 1) / 2) * ROWS)));
          const maxY = Math.max(0, Math.min(ROWS - 1, Math.ceil(((Math.max(a[1], b[1], c[1]) + 1) / 2) * ROWS) - 1));
          if (maxX < minX || maxY < minY) continue;
          triangles += 1;
          row.triangles += 1;
          for (let cy = minY; cy <= maxY; cy += 1) {
            const py = ((cy + 0.5) / ROWS) * 2 - 1;
            for (let cx = minX; cx <= maxX; cx += 1) {
              const px = ((cx + 0.5) / COLUMNS) * 2 - 1;
              const e0 = (b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0]);
              const e1 = (c[0] - b[0]) * (py - b[1]) - (c[1] - b[1]) * (px - b[0]);
              const e2 = (a[0] - c[0]) * (py - c[1]) - (a[1] - c[1]) * (px - c[0]);
              const inside = area > 0 ? e0 >= 0 && e1 >= 0 && e2 >= 0 : e0 <= 0 && e1 <= 0 && e2 <= 0;
              if (!inside) continue;
              const cell = cy * COLUMNS + cx;
              rawLayers[cell] = (rawLayers[cell] ?? 0) + 1;
              row.rawPairs += 1;
              if (!culled) {
                layers[cell] = (layers[cell] ?? 0) + 1;
                row.pairs += 1;
              }
            }
          }
        }
      }
      meshes += 1;
      byMesh.set(name, row);
    }
  });

  let total = 0;
  let rawTotal = 0;
  let max = 0;
  let rawMax = 0;
  let covered = 0;
  const bands = [0, 0, 0, 0, 0, 0];
  for (let cell = 0; cell < CELLS; cell += 1) {
    const count = layers[cell]!;
    total += count;
    rawTotal += rawLayers[cell]!;
    if (count > max) max = count;
    if (rawLayers[cell]! > rawMax) rawMax = rawLayers[cell]!;
    if (count > 0) covered += 1;
    if (count <= 1) bands[0]! += 1;
    else if (count === 2) bands[1]! += 1;
    else if (count === 3) bands[2]! += 1;
    else if (count <= 7) bands[3]! += 1;
    else if (count <= 15) bands[4]! += 1;
    else bands[5]! += 1;
  }

  return {
    columns: COLUMNS,
    rows: ROWS,
    cells: CELLS,
    covered,
    triangles,
    meshes,
    meanLayers: total / CELLS,
    maxLayers: max,
    rawMeanLayers: rawTotal / CELLS,
    rawMaxLayers: rawMax,
    histogram: [
      { layers: "0-1", cells: bands[0]! },
      { layers: "2", cells: bands[1]! },
      { layers: "3", cells: bands[2]! },
      { layers: "4-7", cells: bands[3]! },
      { layers: "8-15", cells: bands[4]! },
      { layers: "16+", cells: bands[5]! },
    ],
    byMesh: [...byMesh.entries()]
      .map(([name, row]) => ({
        name,
        triangles: row.triangles,
        screens: row.pairs / CELLS,
        rawScreens: row.rawPairs / CELLS,
      }))
      .sort((left, right) => right.screens - left.screens),
  };
};

/**
 * Runs the rasteriser once the scene has drawn a frame, and publishes it.
 *
 * One frame, not an average: the camera does not move between them, so a second
 * pass over the same pose would produce the same number and a pass over a
 * different pose would produce a different question.
 */
export const attachOverdrawProbe = (app: {
  root: { forEach(callback: (node: unknown) => void): void };
  frameCount?: number;
  on?: (name: string, callback: () => void) => unknown;
}): void => {
  const scope = globalThis as unknown as { __ECHO_OVERDRAW__?: OverdrawResult | { error: string } };
  let done = false;
  const run = (): void => {
    if (done) return;
    done = true;
    try {
      const result = rasteriseOverdraw(app);
      scope.__ECHO_OVERDRAW__ = result ?? { error: "no camera component" };
    } catch (error) {
      scope.__ECHO_OVERDRAW__ = { error: String(error) };
    }
  };
  // Two frames: the first draws the scene, and the second is the one whose
  // matrices are settled.
  if (typeof app.on === "function") {
    let frames = 0;
    app.on("frameend", () => {
      frames += 1;
      if (frames >= 2) run();
    });
  }
  // A second entry point for a capture that wants to decide when: the scene
  // keeps loading props after the first frames, so "the frame I measured" has to
  // be a frame the caller chose, not the first one that existed.
  (globalThis as unknown as { __ECHO_OVERDRAW_RUN__?: () => void }).__ECHO_OVERDRAW_RUN__ = () => {
    done = false;
    run();
  };
  setTimeout(run, 20000);
};
