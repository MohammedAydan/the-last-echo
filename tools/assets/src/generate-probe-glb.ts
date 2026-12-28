/**
 * Generates assets/runtime/test/prop_pipeline_probe.glb: a 12-triangle cube in
 * glTF 2.0 binary form, written byte by byte so the repository has a real,
 * validator-clean asset to test the pipeline against.
 *
 * Run: pnpm generate:probe
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const OUT_PATH = resolve(REPO_ROOT, "assets/runtime/test/prop_pipeline_probe.glb");

const HALF = 0.5;

interface Face {
  readonly normal: readonly [number, number, number];
  readonly corners: readonly (readonly [number, number, number])[];
}

const faces: readonly Face[] = [
  { normal: [0, 0, 1], corners: [[-HALF, -HALF, HALF], [HALF, -HALF, HALF], [HALF, HALF, HALF], [-HALF, HALF, HALF]] },
  { normal: [0, 0, -1], corners: [[HALF, -HALF, -HALF], [-HALF, -HALF, -HALF], [-HALF, HALF, -HALF], [HALF, HALF, -HALF]] },
  { normal: [1, 0, 0], corners: [[HALF, -HALF, HALF], [HALF, -HALF, -HALF], [HALF, HALF, -HALF], [HALF, HALF, HALF]] },
  { normal: [-1, 0, 0], corners: [[-HALF, -HALF, -HALF], [-HALF, -HALF, HALF], [-HALF, HALF, HALF], [-HALF, HALF, -HALF]] },
  { normal: [0, 1, 0], corners: [[-HALF, HALF, HALF], [HALF, HALF, HALF], [HALF, HALF, -HALF], [-HALF, HALF, -HALF]] },
  { normal: [0, -1, 0], corners: [[-HALF, -HALF, -HALF], [HALF, -HALF, -HALF], [HALF, -HALF, HALF], [-HALF, -HALF, HALF]] },
];

const positions: number[] = [];
const normals: number[] = [];
const indices: number[] = [];

faces.forEach((face, faceIndex) => {
  for (const corner of face.corners) {
    positions.push(corner[0], corner[1], corner[2]);
    normals.push(face.normal[0], face.normal[1], face.normal[2]);
  }
  const base = faceIndex * 4;
  indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
});

const positionBytes = Buffer.alloc(positions.length * 4);
positions.forEach((value, index) => positionBytes.writeFloatLE(value, index * 4));
const normalBytes = Buffer.alloc(normals.length * 4);
normals.forEach((value, index) => normalBytes.writeFloatLE(value, index * 4));
const indexBytes = Buffer.alloc(indices.length * 2);
indices.forEach((value, index) => indexBytes.writeUInt16LE(value, index * 2));

const binary = Buffer.concat([positionBytes, normalBytes, indexBytes]);
const positionOffset = 0;
const normalOffset = positionBytes.length;
const indexOffset = positionBytes.length + normalBytes.length;

const gltf = {
  asset: { version: "2.0", generator: "THE LAST ECHO tools/assets/generate-probe-glb.ts" },
  scene: 0,
  scenes: [{ nodes: [0] }],
  nodes: [{ mesh: 0, name: "PipelineProbe" }],
  meshes: [
    {
      name: "PipelineProbeMesh",
      primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, material: 0, mode: 4 }],
    },
  ],
  materials: [
    {
      name: "ProbeStone",
      pbrMetallicRoughness: { baseColorFactor: [0.72, 0.66, 0.52, 1], metallicFactor: 0, roughnessFactor: 0.92 },
      doubleSided: false,
    },
  ],
  accessors: [
    {
      bufferView: 0,
      componentType: 5126,
      count: positions.length / 3,
      type: "VEC3",
      min: [-HALF, -HALF, -HALF],
      max: [HALF, HALF, HALF],
    },
    { bufferView: 1, componentType: 5126, count: normals.length / 3, type: "VEC3" },
    { bufferView: 2, componentType: 5123, count: indices.length, type: "SCALAR" },
  ],
  bufferViews: [
    { buffer: 0, byteOffset: positionOffset, byteLength: positionBytes.length, target: 34962 },
    { buffer: 0, byteOffset: normalOffset, byteLength: normalBytes.length, target: 34962 },
    { buffer: 0, byteOffset: indexOffset, byteLength: indexBytes.length, target: 34963 },
  ],
  buffers: [{ byteLength: binary.length }],
};

const jsonText = JSON.stringify(gltf);
const jsonPadding = (4 - (Buffer.byteLength(jsonText) % 4)) % 4;
const jsonChunk = Buffer.concat([Buffer.from(jsonText, "utf8"), Buffer.alloc(jsonPadding, 0x20)]);
const binaryPadding = (4 - (binary.length % 4)) % 4;
const binChunk = Buffer.concat([binary, Buffer.alloc(binaryPadding, 0x00)]);

const header = Buffer.alloc(12);
header.writeUInt32LE(0x46546c67, 0); // "glTF"
header.writeUInt32LE(2, 4);
header.writeUInt32LE(12 + 8 + jsonChunk.length + 8 + binChunk.length, 8);

const jsonChunkHeader = Buffer.alloc(8);
jsonChunkHeader.writeUInt32LE(jsonChunk.length, 0);
jsonChunkHeader.writeUInt32LE(0x4e4f534a, 4); // "JSON"

const binChunkHeader = Buffer.alloc(8);
binChunkHeader.writeUInt32LE(binChunk.length, 0);
binChunkHeader.writeUInt32LE(0x004e4942, 4); // "BIN\0"

const glb = Buffer.concat([header, jsonChunkHeader, jsonChunk, binChunkHeader, binChunk]);

mkdirSync(dirname(OUT_PATH), { recursive: true });
writeFileSync(OUT_PATH, glb);
console.log(`wrote ${OUT_PATH} (${glb.length} bytes, ${indices.length / 3} triangles)`);
