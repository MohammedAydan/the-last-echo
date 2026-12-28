/**
 * Builds a displaced wall mesh from a library material and its height map.
 *
 * The standard material in this engine has no displacement and no parallax, so
 * a cut-earth face can only read as cut if the relief is geometry. A trench wall
 * is 30-40 m long in the level, so the grid density is fixed per metre and the
 * height map tiles along the length: stretching one 4 m grid over 40 m would
 * smear the tool marks into streaks.
 *
 *   pnpm build:wall -- --material=assets/runtime/materials/rock_excavated_soil_wall.glb \
 *     --displacement=assets/source/polyhaven_tex_excavated_soil_wall/excavated_soil_wall_Displacement_2k.jpg \
 *     --out=assets/runtime/test/wall_30m.glb --length=30 --height=1.6 --tile=2 --depth=0.05
 */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { NodeIO } from "@gltf-transform/core";
import sharp from "sharp";

export interface WallOptions {
  /** Material GLB whose first material and textures are reused. */
  readonly materialPath: string;
  /** Height map image: white is the highest point. */
  readonly displacementPath: string;
  readonly outPath: string;
  readonly lengthMeters: number;
  readonly heightMeters: number;
  /** Metres covered by one texture repeat. Must match the material's published tile. */
  readonly tileMeters: number;
  /**
   * Target quad edge in metres. Omit it and the length picks the tier: walls of
   * 10 m or more get 5 cm (a 30 m wall is 600x32, 38,400 triangles), shorter
   * panels get 2.5 cm. A wall that sits away from the play area should pass
   * 0.10 explicitly, which is 9,600 triangles for the same 30 m.
   */
  readonly quadMeters?: number;
  /** Peak displacement in metres. */
  readonly depthMeters: number;
}

export interface WallResult {
  readonly outPath: string;
  readonly triangles: number;
  readonly columns: number;
  readonly rows: number;
  readonly quadMeters: number;
}

export const buildWall = async (options: WallOptions): Promise<WallResult> => {
  const io = new NodeIO();
  const document = await io.read(options.materialPath);
  for (const mesh of document.getRoot().listMeshes()) mesh.dispose();
  for (const node of document.getRoot().listNodes()) node.dispose();
  for (const scene of document.getRoot().listScenes()) scene.dispose();
  const material = document.getRoot().listMaterials()[0];
  if (!material) throw new Error(`${options.materialPath}: no material to apply`);

  const { data, info } = await sharp(options.displacementPath)
    .greyscale()
    .resize(1024, 1024, { fit: "fill" })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const height = (u: number, v: number): number => {
    const x = Math.min(info.width - 1, Math.max(0, Math.floor((((u % 1) + 1) % 1) * info.width)));
    const y = Math.min(info.height - 1, Math.max(0, Math.floor((((v % 1) + 1) % 1) * info.height)));
    return (data[y * info.width + x] ?? 0) / 255;
  };

  const quadMeters = options.quadMeters ?? (options.lengthMeters >= 10 ? 0.05 : 0.025);
  const columns = Math.max(1, Math.round(options.lengthMeters / quadMeters));
  const rows = Math.max(1, Math.round(options.heightMeters / quadMeters));
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let row = 0; row <= rows; row += 1) {
    for (let column = 0; column <= columns; column += 1) {
      const x = (column / columns - 0.5) * options.lengthMeters;
      const y = (row / rows) * options.heightMeters;
      const u = x / options.tileMeters;
      const v = y / options.tileMeters;
      positions.push(x, y, height(u, v) * options.depthMeters);
      normals.push(0, 0, 1);
      uvs.push(u, v);
    }
  }
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const a = row * (columns + 1) + column;
      const b = a + 1;
      const c = a + columns + 1;
      const d = c + 1;
      indices.push(a, b, d, a, d, c);
    }
  }

  const buffer = document.getRoot().listBuffers()[0] ?? document.createBuffer();
  const primitive = document.createPrimitive()
    .setAttribute("POSITION", document.createAccessor().setType("VEC3").setArray(new Float32Array(positions)).setBuffer(buffer))
    .setAttribute("NORMAL", document.createAccessor().setType("VEC3").setArray(new Float32Array(normals)).setBuffer(buffer))
    .setAttribute("TEXCOORD_0", document.createAccessor().setType("VEC2").setArray(new Float32Array(uvs)).setBuffer(buffer))
    .setIndices(document.createAccessor().setType("SCALAR").setArray(new Uint32Array(indices)).setBuffer(buffer))
    .setMaterial(material);
  document.createScene("scene").addChild(document.createNode("wall").setMesh(document.createMesh("wall").addPrimitive(primitive)));

  const destination = resolve(options.outPath);
  await io.write(destination, document);
  return { outPath: options.outPath, triangles: indices.length / 3, columns, rows, quadMeters };
};

const main = async (): Promise<void> => {
  const argument = (name: string, fallback?: string): string => {
    const found = process.argv.find((value) => value.startsWith(`--${name}=`));
    const result = found?.slice(name.length + 3) ?? fallback;
    if (result === undefined) throw new Error(`--${name}= is required`);
    return result;
  };
  const options: WallOptions = {
    materialPath: argument("material"),
    displacementPath: argument("displacement"),
    outPath: argument("out"),
    lengthMeters: Number(argument("length", "30")),
    heightMeters: Number(argument("height", "1.6")),
    tileMeters: Number(argument("tile", "2")),
    depthMeters: Number(argument("depth", "0.05")),
  };
  const quad = process.argv.find((value) => value.startsWith("--quad="));
  const result = await buildWall(quad ? { ...options, quadMeters: Number(argument("quad")) } : options);
  console.log(`${result.outPath}: ${result.triangles} triangles, ${result.columns}x${result.rows} quads at ${result.quadMeters} m`);
  writeFileSync(resolve("reports/wall-build.txt"), `${JSON.stringify(result, null, 2)}\n`);
};

if (process.argv[1]?.endsWith("build-wall.ts")) await main();
