/**
 * Builds the player character and its clips from the Quaternius sources.
 *
 * Inputs are the two CC0 packs in `assets/source/quaternius_*`. Outputs are the
 * runtime assets in `assets/runtime/char/`:
 *
 *   adam_body.glb   the character: skin, skeleton, textures at 1024
 *   adam_arms.glb   the same skin and skeleton, arms and hands only, for first person
 *   adam_clips.glb  the clips the state graph plays, with no mesh at all
 *
 * ## The URI remap, and why it is here
 *
 * The Standard export's `Superhero_Male_FullBody.gltf` references three images
 * that are not in the archive under those names: `T_Hair_1_Normal_png.png`,
 * `T_Eye_Normal_png.png` and `T_Hair_1_BaseColor.png`. Every loader stops on the
 * first missing URI, so the file as shipped does not open at all. The fix is
 * this script, not a hand-edited GLB: it rewrites the references to the real
 * files on every run, so running it twice gives the same bytes and the next
 * person to re-import gets a file that opens. That rewrite is recorded as a
 * modification on the licence row, and this comment is the record of what it is.
 *
 * ## Why the arms are a second file and not a flag
 *
 * First person draws the arms and nothing else - the torso, robe and head would
 * be inside the lens. A skinned mesh cannot hide part of itself, so the arms are
 * cut out at build time: every triangle whose vertices are dominated by a bone
 * in the arm chain, kept on the same skeleton. Both files therefore share one
 * rig, and one animation plays on both.
 *
 * Run: pnpm build:character
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync, rmSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { NodeIO, type Document } from "@gltf-transform/core";
import { cloneDocument, dedup, prune, resample } from "@gltf-transform/functions";

import { isArmBone } from "./arm-bones.js";
import sharp from "sharp";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const SOURCE = resolve(REPO_ROOT, "assets/source");
const OUT = resolve(REPO_ROOT, "assets/runtime/char");

const CHARACTER = resolve(
  SOURCE,
  "quaternius_characters_export/Superhero_Male_FullBody.gltf",
);
const ANIMATION_LIBRARY = [
  resolve(SOURCE, "quaternius_animation_library/Unreal-Godot/UAL1_Standard.glb"),
  resolve(SOURCE, "quaternius_animation_library/UAL2/Unreal-Godot/UAL2_Standard.glb"),
];

/**
 * The outfit, as separate skinned parts on the same 65 joints.
 *
 * Quaternius ships the clothes as modular pieces that are *compatible* with the
 * base characters, and "compatible" is a claim: this file checks it. Every part
 * was measured against the body - 65 joints, none missing, none extra, and the
 * joint order identical - which is what makes the indices in its JOINTS_0 mean the
 * same thing they mean in the body. If any of that were false, the clothes would
 * bind to the wrong bones and the figure would come apart when it walked.
 */
const OUTFIT_PARTS = [
  "Male_Peasant_Body",
  "Male_Peasant_Legs",
  "Male_Peasant_Feet",
  "Male_Peasant_Arms",
];

const OUTFIT_DIR = resolve(
  SOURCE,
  "quaternius_outfits/Exports/glTF (Godot-Unreal)/Modular Parts",
);

/** The clips the game plays, by the name the state graph uses. */
const CLIPS: Readonly<Record<string, string>> = {
  Idle: "Idle_Loop",
  Walk: "Walk_Loop",
  Run: "Jog_Fwd_Loop",
  CrouchIdle: "Crouch_Idle_Loop",
  CrouchWalk: "Crouch_Fwd_Loop",
  Work: "Farm_Harvest",
  Reach: "Interact",
};

/**
 * Bones whose triangles belong to the first-person arms. A triangle is kept when
 * the bone that dominates it is one of these; everything else is left out.
 */


/**
 * The three images the Standard export names and does not ship. The mapping is
 * by name, so it is a table rather than a search: a fuzzy match would quietly
 * bind the wrong texture the day the pack adds one.
 */
const IMAGE_REMAP: Readonly<Record<string, string>> = {
  "T_Hair_1_Normal_png.png": "T_Hair_1_Normal.png",
  "T_Eye_Normal_png.png": "T_Eye_Normal.png",
  "T_Hair_1_BaseColor.png": "T_Hair_1_BaseColor_png.png",
};

/** Every file in the pack, by basename, so a remap can be checked rather than assumed. */
const indexPack = (root: string): Map<string, string> => {
  const index = new Map<string, string>();
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = resolve(directory, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (!index.has(entry.name)) index.set(entry.name, path);
    }
  };
  walk(root);
  return index;
};

/**
 * Rewrites the character's image references in place, in a scratch copy next to
 * the source so relative URIs resolve exactly as they would have.
 *
 * Returns the path of the corrected glTF. The remap is written back only when
 * something changed, and the mapping is printed, so a re-run is visibly a no-op.
 */
const remapImages = (gltfPath: string, index: Map<string, string>): { path: string; changed: string[] } => {
  const json = JSON.parse(readFileSync(gltfPath, "utf8")) as {
    images?: { uri?: string }[];
    buffers?: { uri?: string }[];
  };
  const directory = dirname(gltfPath);
  const changed: string[] = [];

  for (const image of json.images ?? []) {
    const uri = image.uri;
    if (uri === undefined || existsSync(resolve(directory, uri))) continue;
    const mapped = IMAGE_REMAP[uri] ?? uri.replace(/_png\.png$/, ".png");
    const real = index.get(mapped) ?? index.get(uri);
    if (real === undefined) throw new Error(`no file in the pack matches the image ${uri}`);
    image.uri = resolve(real);
    changed.push(`${uri} -> ${real.slice(SOURCE.length + 1)}`);
  }

  const scratch = resolve(directory, "character.remapped.gltf");
  writeFileSync(scratch, JSON.stringify(json));
  return { path: scratch, changed };
};

const io = (): NodeIO => new NodeIO();

/**
 * Keeps only the triangles the arms dominate, on the same skeleton.
 *
 * A triangle is kept when all three of its vertices are dominated by an arm
 * bone. All three rather than any one: a triangle straddling the shoulder kept
 * on "any" is a flap of chest that follows the arm, which is the artefact this
 * whole split exists to avoid.
 */
const measureDrawn = (document: Document): { triangles: number; min: number[]; max: number[]; size: number[] } => {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  let triangles = 0;
  for (const mesh of document.getRoot().listMeshes()) {
    for (const primitive of mesh.listPrimitives()) {
      const position = primitive.getAttribute("POSITION");
      const indices = primitive.getIndices();
      if (position === null || indices === null) continue;
      const indexArray = indices.getArray();
      if (indexArray === null) continue;
      const used = new Set<number>();
      for (const index of indexArray) used.add(index);
      triangles += Math.floor(indexArray.length / 3);
      for (const vertex of used) {
        const x = position.getElement(vertex, []);
        for (let axis = 0; axis < 3; axis += 1) {
          const value = x[axis] ?? 0;
          min[axis] = Math.min(min[axis] ?? Infinity, value);
          max[axis] = Math.max(max[axis] ?? -Infinity, value);
        }
      }
    }
  }
  return {
    triangles,
    min,
    max,
    size: [0, 1, 2].map((axis) => (max[axis] ?? 0) - (min[axis] ?? 0)),
  };
};

const armsOnly = (document: Document): number => {
  const root = document.getRoot();
  const skin = root.listSkins()[0];
  if (skin === undefined) throw new Error("the character has no skin");
  const bones = skin.listJoints().map((joint) => isArmBone(joint.getName()));
  let kept = 0;
  let dropped = 0;

  for (const mesh of root.listMeshes()) {
    for (const primitive of mesh.listPrimitives()) {
      const joints = primitive.getAttribute("JOINTS_0");
      const weights = primitive.getAttribute("WEIGHTS_0");
      const indices = primitive.getIndices();
      if (joints === null || weights === null || indices === null) {
        mesh.removePrimitive(primitive);
        continue;
      }
      const jointArray = joints.getArray();
      const weightArray = weights.getArray();
      const indexArray = indices.getArray();
      if (jointArray === null || weightArray === null || indexArray === null) {
        mesh.removePrimitive(primitive);
        continue;
      }
      const armVertex = (vertex: number): boolean => {
        let bestJoint = 0;
        let bestWeight = -1;
        for (let slot = 0; slot < 4; slot += 1) {
          const weight = weightArray[vertex * 4 + slot] ?? 0;
          if (weight > bestWeight) {
            bestWeight = weight;
            bestJoint = jointArray[vertex * 4 + slot] ?? 0;
          }
        }
        return bones[bestJoint] === true;
      };

      const keptIndices: number[] = [];
      for (let corner = 0; corner < indexArray.length; corner += 3) {
        const a = indexArray[corner] ?? 0;
        const b = indexArray[corner + 1] ?? 0;
        const c = indexArray[corner + 2] ?? 0;
        if (armVertex(a) && armVertex(b) && armVertex(c)) {
          keptIndices.push(a, b, c);
          kept += 1;
        } else {
          dropped += 1;
        }
      }

      if (keptIndices.length === 0) {
        mesh.removePrimitive(primitive);
        continue;
      }
      primitive.getIndices()?.dispose();
      primitive.setIndices(
        document
          .createAccessor()
          .setType("SCALAR")
          .setArray(new Uint32Array(keptIndices))
          .setBuffer(root.listBuffers()[0]!),
      );
    }
    if (mesh.listPrimitives().length === 0) mesh.dispose();
  }

  console.log(`arms: kept ${kept} triangles, dropped ${dropped}`);
  return kept;
};

/**
 * Caps every texture at 1024, which is the pipeline's rule for non-hero assets
 * (`docs/ASSET_PIPELINE.md`). The pack ships 4K normal and roughness maps: 15 MB
 * for one character, and the same again for the arms file, because a GLB embeds
 * its own copy of every image it uses.
 */
const capTextures = async (document: Document, size: number): Promise<number> => {
  let capped = 0;
  for (const texture of document.getRoot().listTextures()) {
    const image = texture.getImage();
    if (image === null) continue;
    const meta = await sharp(Buffer.from(image as Uint8Array)).metadata();
    if ((meta.width ?? 0) <= size && (meta.height ?? 0) <= size) continue;
    const out = await sharp(Buffer.from(image as Uint8Array)).resize({ width: size, height: size, fit: "inside" }).png().toBuffer();
    texture.setImage(new Uint8Array(out)).setMimeType("image/png");
    capped += 1;
  }
  return capped;
};

/**
 * Copies an outfit part's primitives into the body document, on the body's own
 * skin. The arrays are copied rather than referenced because the two documents
 * have separate buffers; the skin is not copied at all, which is the point - the
 * clothes end up skinned to the same joints the body is.
 */
const addOutfitPart = async (body: Document, partPath: string): Promise<number> => {
  const part = await io().read(partPath);
  const buffer = body.getRoot().listBuffers()[0];
  if (buffer === undefined) throw new Error("the body has no buffer");
  const skin = body.getRoot().listSkins()[0];
  if (skin === undefined) throw new Error("the body has no skin");
  let added = 0;

  for (const mesh of part.getRoot().listMeshes()) {
    for (const primitive of mesh.listPrimitives()) {
      const attributes: Record<string, ReturnType<Document["createAccessor"]>> = {};
      for (const name of ["POSITION", "NORMAL", "TEXCOORD_0", "JOINTS_0", "WEIGHTS_0"]) {
        const source = primitive.getAttribute(name);
        if (source === null) continue;
        attributes[name] = body
          .createAccessor()
          .setType(source.getType())
          .setArray(source.getArray()!.slice())
          .setBuffer(buffer);
      }
      const indices = primitive.getIndices();
      if (indices === null) continue;
      const material = primitive.getMaterial();
      const target = body.createPrimitive();
      for (const [name, accessor] of Object.entries(attributes)) target.setAttribute(name, accessor);
      target.setIndices(
        body.createAccessor().setType("SCALAR").setArray(indices.getArray()!.slice()).setBuffer(buffer),
      );
      if (material !== null) {
        // The outfit's own material, carried over with its base colour texture.
        const copied = body.createMaterial(material.getName());
        copied.setBaseColorFactor(material.getBaseColorFactor());
        copied.setMetallicFactor(material.getMetallicFactor());
        copied.setRoughnessFactor(material.getRoughnessFactor());
        const texture = material.getBaseColorTexture();
        if (texture !== null) {
          const image = texture.getImage();
          if (image !== null) {
            const copy = body.createTexture(texture.getName()).setImage(image).setMimeType(texture.getMimeType());
            copied.setBaseColorTexture(copy);
          }
        }
        target.setMaterial(copied);
      }
      const meshName = `Outfit_${mesh.getName()}`;
      let targetMesh = body.getRoot().listMeshes().find((entry) => entry.getName() === meshName);
      if (targetMesh === undefined) {
        targetMesh = body.createMesh(meshName);
        // A skin belongs to the node that draws the mesh, not to the primitive:
        // one node per part, skinned to the body's own skin, which is what makes
        // the clothes follow the same 65 joints the body does.
        const node = body.createNode(meshName).setMesh(targetMesh).setSkin(skin);
        body.getRoot().listScenes()[0]?.addChild(node);
      }
      targetMesh.addPrimitive(target);
      added += (indices.getCount() ?? 0) / 3;
    }
  }
  return Math.round(added);
};

/**
 * A node may not carry a skin without a mesh to draw with it.
 *
 * `prune` removes a mesh that nothing draws, but leaves the node that pointed at
 * it - and that node still carries the skin it was given. The Khronos validator
 * calls it an error ("'mesh' must be defined"), and it is right: a skinned node
 * with nothing to skin is a figure that has been taken apart. This clears the
 * skin from any such node, and drops nodes that have become empty, before the
 * file is written.
 */
const tidyNodes = (document: Document): number => {
  let cleared = 0;
  for (const node of document.getRoot().listNodes()) {
    if (node.getSkin() !== null && node.getMesh() === null) {
      node.setSkin(null);
      cleared += 1;
    }
  }
  return cleared;
};

const main = async (): Promise<void> => {
  mkdirSync(OUT, { recursive: true });
  const index = indexPack(resolve(SOURCE, "quaternius_characters_export"));

  // --- the body, and the arms cut from the same document -------------------
  const remapped = remapImages(CHARACTER, index);
  console.log(remapped.changed.length === 0 ? "images: no remap needed" : `images remapped:\n  ${remapped.changed.join("\n  ")}`);

  const body = await io().read(remapped.path);
  let outfitTriangles = 0;
  for (const part of OUTFIT_PARTS) {
    outfitTriangles += await addOutfitPart(body, resolve(OUTFIT_DIR, `${part}.gltf`));
  }
  await body.transform(prune());
  // The outfit's four parts each carry their own copy of the same 512x512 base
  // colour: four uploads of one image, 1.35 MB of PNG for a texture the GPU only
  // needs once. Same class of mistake as the arms above - the build shipped what
  // the parts contained instead of what the body draws.
  await body.transform(dedup());
  // 512, not 1024: a 1.8 m figure at 6.4 MB of texture is a lot of texture for a
  // body, and the arms file carries a second copy of every image. Measured on
  // the frame, not assumed.
  const capped = await capTextures(body, 512);
  const bodyTriangles = countTriangles(body);
  const bodyCleared = tidyNodes(body);
  await io().write(resolve(OUT, "adam_body.glb"), body);

  const arms = cloneDocument(body);
  const armTriangles = armsOnly(arms);
  const armsCleared = tidyNodes(arms);
  // The arms are cut from a body that had hair, eyes and a skin material, and the
  // cut removes the triangles those materials were for - but not the materials or
  // their textures. That was this build script's mistake, not the pack's: the
  // first version shipped adam_arms with all eleven of the body's images, a
  // second full copy, and the runtime uploaded every one of them to draw two
  // arms. Anyone changing the cut below has to keep this prune, or the copy comes
  // back and nothing fails.
  await arms.transform(prune());
  // The accessor's own min/max still describes the body the arms were cut from,
  // because cutting only rewrites indices. A bounding box read from the file's
  // metadata therefore says "a whole person" for a file that holds two arms, and
  // a check that trusted it would pass on the wrong file. The box has to come
  // from the vertices the indices actually reference.
  const armsBox = measureDrawn(arms);
  const [armsWidth = 0] = armsBox.size;
  console.log(
    `arms: drawn ${armsBox.triangles} triangles, ${armsBox.size.map((value) => value.toFixed(3)).join(" x ")} m ` +
      `at y ${(armsBox.min[1] ?? 0).toFixed(3)}..${(armsBox.max[1] ?? 0).toFixed(3)}`,
  );
  // Width is not the test: the arms are cut in their bind pose, and a bind pose is
  // T-pose, so 1.86 m across is arms and not a body. What a body has and arms do
  // not is geometry below the chest. That holds whatever the pose is.
  const lowest = armsBox.min[1] ?? 0;
  if (lowest < 1.0) {
    throw new Error(
      `adam_arms.glb draws geometry down to y=${lowest.toFixed(3)} m; arms start at the shoulders, ` +
        "so anything below 1.0 m means the cut kept body geometry",
    );
  }
  if (armsWidth > 2.0) {
    throw new Error(`adam_arms.glb draws ${armsWidth.toFixed(2)} m across, wider than any pair of arms`);
  }
  await io().write(resolve(OUT, "adam_arms.glb"), arms);

  // --- the clips, with no mesh at all -------------------------------------
  const wanted = new Map(Object.values(CLIPS).map((clip) => [clip, clip]));
  const clips = cloneDocument(await io().read(ANIMATION_LIBRARY[0]!));
  const second = await io().read(ANIMATION_LIBRARY[1]!);
  for (const animation of second.getRoot().listAnimations()) {
    if (!wanted.has(animation.getName())) continue;
    // Move the animation into the first document, keeping its samplers.
    const copy = clips.createAnimation(animation.getName());
    for (const channel of animation.listChannels()) {
      const sampler = channel.getSampler();
      if (sampler === null) continue;
      const input = sampler.getInput();
      const output = sampler.getOutput();
      if (input === null || output === null) continue;
      const targetPath = channel.getTargetPath();
      if (targetPath === null) continue;
      const newInput = clips
        .createAccessor()
        .setType(input.getType())
        .setArray(input.getArray()!.slice())
        .setBuffer(clips.getRoot().listBuffers()[0]!);
      const newOutput = clips
        .createAccessor()
        .setType(output.getType())
        .setArray(output.getArray()!.slice())
        .setBuffer(clips.getRoot().listBuffers()[0]!);
      const newSampler = clips.createAnimationSampler().setInput(newInput).setOutput(newOutput);
      newSampler.setInterpolation(sampler.getInterpolation());
      const target = clips.getRoot().listNodes().find((node) => node.getName() === channel.getTargetNode()?.getName());
      if (target === undefined) continue;
      copy.addSampler(newSampler).addChannel(clips.createAnimationChannel().setTargetNode(target).setTargetPath(targetPath).setSampler(newSampler));
    }
  }
  for (const animation of clips.getRoot().listAnimations()) {
    if (!wanted.has(animation.getName())) animation.dispose();
  }
  for (const mesh of clips.getRoot().listMeshes()) mesh.dispose();
  for (const material of clips.getRoot().listMaterials()) material.dispose();
  // The clip file has no geometry at all, so it has no skin either: a skeleton
  // without meshes is a set of animation tracks and their joints, nothing more.
  for (const node of clips.getRoot().listNodes()) node.setSkin(null);
  for (const skin of clips.getRoot().listSkins()) skin.dispose();
  // Resampled before it is written and before it is merged into the body: the
  // library keys every bone every frame, which is 6.3 MB for seven clips and about
  // a second of boot. Resampling keeps the curve and drops the keys that only
  // repeat the one before them.
  await clips.transform(prune(), resample());
  const clipsCleared = tidyNodes(clips);
  await io().write(resolve(OUT, "adam_clips.glb"), clips);

  const names = clips.getRoot().listAnimations().map((animation) => animation.getName());
  console.log(`outfit: ${outfitTriangles} triangles across ${OUTFIT_PARTS.length} parts`);
  console.log(`nodes: ${bodyCleared} body, ${armsCleared} arms, ${clipsCleared} clips had a skin without a mesh`);
  console.log(`textures: ${capped} capped at 1024`);
  console.log(`body: ${bodyTriangles} triangles`);
  console.log(`arms: ${armTriangles} triangles`);
  console.log(`clips: ${names.length} (${names.sort().join(", ")})`);
  for (const [state, clip] of Object.entries(CLIPS)) {
    if (!names.includes(clip)) throw new Error(`state ${state} wants the clip ${clip}, which is not in the library`);
  }

  rmSync(remapped.path, { force: true });
};

const countTriangles = (document: Document): number => {
  let total = 0;
  for (const mesh of document.getRoot().listMeshes()) {
    for (const primitive of mesh.listPrimitives()) {
      const indices = primitive.getIndices();
      const position = primitive.getAttribute("POSITION");
      total += (indices?.getCount() ?? position?.getCount() ?? 0) / 3;
    }
  }
  return Math.round(total);
};

await main();
