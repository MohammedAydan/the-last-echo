/**
 * The Giza site's materials, as data.
 *
 * Every value here was read out of the renderer's material library when the
 * library moved into this package: the tiling, the gloss and the metalness are
 * the numbers the frames were tuned against, and the reference colour is the
 * tint constant the surface is generated from. Nothing is invented, including
 * the values that turn out to be wrong — `auditMaterials` reports those instead
 * of hiding them.
 */
import type { MaterialDescriptor, Rgb } from "./descriptor.js";

const rgb = (r: number, g: number, b: number): Rgb => ({ r, g, b });

/** The tints the generated surfaces are built from, in sRGB. */
export const TINTS = {
  sand: rgb(152, 141, 121),
  sandDeep: rgb(150, 134, 112),
  mud: rgb(168, 140, 104),
  stone: rgb(199, 190, 170),
  timber: rgb(134, 116, 92),
  canvas: rgb(206, 196, 174),
  tarp: rgb(74, 78, 66),
  steel: rgb(198, 200, 202),
  rope: rgb(150, 128, 88),
  accent: rgb(158, 74, 42),
} as const;

/** Where the coverage numbers came from. One string, so it cannot drift. */
const SHORING_FRAME = "GIZA_FIELD_BASE, 29 Dec: 2.2 m of boards on a 2.4 m cut (92%) read as a wooden box; 0.9 m (37%) read as a shored cut";
const FULL_FACE = "a cut face is made of its ground or its stone: the pit wall is 100% limestone and reads as a wall";

const pigment = (reference: Rgb, note: string): MaterialDescriptor["channels"]["albedo"] => ({ role: "pigment", reference, note });
const reflectance = (reference: Rgb, note: string): MaterialDescriptor["channels"]["albedo"] => ({ role: "reflectance", reference, note });

const authored = (min: number, max: number, note: string): MaterialDescriptor["channels"]["roughness"] => ({
  min,
  max,
  source: "authored",
  note,
});

const normal = (strength: number, note: string): MaterialDescriptor["channels"]["normal"] => ({ strength, note });

/** A face made of ground or stone carries the whole of it. */
const wholeFace = (): MaterialDescriptor["coverage"] => ({ maxShare: 1, basis: FULL_FACE });

/** A thing built onto a face, not the face itself. */
const shoring = (): MaterialDescriptor["coverage"] => ({ maxShare: 0.4, basis: SHORING_FRAME });

/** Nobody has measured this family yet, and saying so is not the same as passing it. */
const unbudgeted = (why: string): MaterialDescriptor["coverage"] => ({ maxShare: null, basis: why });

export const MATERIALS: readonly MaterialDescriptor[] = [
  {
    id: "sand",
    family: "ground",
    surface: "sand",
    albedoSource: "map",
    tiling: 1,
    gloss: 0.08,
    metalness: 0,
    vertexColour: null,
    emissive: null,
    emissiveIntensity: 0,
    lit: true,
    channels: {
      albedo: pigment(TINTS.sand, "drifted ground: dry on the crests, darker where the wind has cut it"),
      roughness: authored(0.85, 0.95, "sand is matte; a gloss here catches the sky and reads as water"),
      normal: normal(1.0, "wind ripples at the scale a person sees standing on it"),
    },
    coverage: wholeFace(),
  },
  {
    id: "sandBox",
    family: "ground",
    surface: "sand",
    albedoSource: "map",
    tiling: 5,
    gloss: 0.08,
    metalness: 0,
    vertexColour: null,
    emissive: null,
    emissiveIntensity: 0,
    lit: true,
    channels: {
      albedo: pigment(TINTS.sand, "the same ground, tiled for the small boxes it is mapped onto"),
      roughness: authored(0.85, 0.95, "as sand"),
      normal: normal(1.0, "as sand, at five repeats so the ripple is not stretched across a box"),
    },
    coverage: wholeFace(),
  },
  {
    id: "sandCut",
    family: "ground",
    surface: "sandCut",
    albedoSource: "map",
    tiling: 1,
    gloss: 0.1,
    metalness: 0,
    vertexColour: null,
    emissive: null,
    emissiveIntensity: 0,
    lit: true,
    channels: {
      albedo: pigment(TINTS.sandDeep, "excavated ground: damper and deeper than the surface it came out of"),
      roughness: authored(0.8, 0.92, "freshly cut sand is matte"),
      normal: normal(1.5, "clods and the chop of a trowel"),
    },
    coverage: wholeFace(),
  },
  {
    id: "sandCutBox",
    family: "ground",
    surface: "sandCut",
    albedoSource: "map",
    tiling: 4,
    gloss: 0.1,
    metalness: 0,
    vertexColour: null,
    emissive: null,
    emissiveIntensity: 0,
    lit: true,
    channels: {
      albedo: pigment(TINTS.sandDeep, "cut ground on the boxes the pit and trench are built from"),
      roughness: authored(0.8, 0.92, "as cut sand"),
      normal: normal(1.5, "as cut sand, at four repeats so a two-metre box is not one smear"),
    },
    coverage: wholeFace(),
  },
  {
    id: "strata",
    family: "stone",
    surface: "strata",
    albedoSource: "map",
    tiling: 1,
    gloss: 0.1,
    metalness: 0,
    vertexColour: null,
    emissive: null,
    emissiveIntensity: 0,
    lit: true,
    channels: {
      albedo: pigment(rgb(146, 132, 110), "the middle bed of the section: five bands, cut by the pick"),
      roughness: authored(0.8, 0.9, "worked ground, not dressed stone"),
      normal: normal(2.2, "beds and pick marks, strong enough to read at twenty metres"),
    },
    coverage: wholeFace(),
  },
  {
    id: "mudbrick",
    family: "stone",
    surface: "mudbrick",
    albedoSource: "map",
    tiling: 2,
    gloss: 0.16,
    metalness: 0,
    vertexColour: null,
    emissive: null,
    emissiveIntensity: 0,
    lit: true,
    channels: {
      albedo: pigment(TINTS.mud, "mudbrick: earth and straw, paler than the ground it stands on"),
      roughness: authored(0.72, 0.86, "sun-dried brick is matte with a faint sheen where it is worn"),
      normal: normal(2.4, "courses, joints and the loss at a corner"),
    },
    coverage: wholeFace(),
  },
  {
    id: "limestone",
    family: "stone",
    surface: "limestone",
    albedoSource: "map",
    tiling: 2,
    gloss: 0.22,
    metalness: 0,
    vertexColour: null,
    emissive: null,
    emissiveIntensity: 0,
    lit: true,
    channels: {
      albedo: pigment(TINTS.stone, "Mokattam limestone: the pale bed the site is cut through"),
      roughness: authored(0.7, 0.85, "dressed stone carries a faint sheen; the cut face lowers this to 0.05 because a sheen there read as wet"),
      normal: normal(2.0, "the scan's own relief"),
    },
    coverage: wholeFace(),
  },
  {
    id: "timber",
    family: "timber",
    surface: "timber",
    albedoSource: "map",
    tiling: 2,
    gloss: 0.24,
    metalness: 0,
    vertexColour: null,
    emissive: null,
    emissiveIntensity: 0,
    lit: true,
    channels: {
      albedo: pigment(TINTS.timber, "weathered timber, sun-bleached and dusty"),
      roughness: authored(0.6, 0.8, "a board left out on a dig is dry, not polished"),
      normal: normal(1.6, "grain along the board, split ends"),
    },
    coverage: shoring(),
  },
  {
    id: "canvas",
    family: "textile",
    surface: "canvas",
    albedoSource: "map",
    tiling: 2,
    gloss: 0.12,
    metalness: 0,
    // No vertex colour here. The canopy meshes carry no colour attribute, and a
    // descriptor that promises a channel the mesh does not have makes the stated
    // source of truth false. Cloth that does carry one uses `canvasCloth` below.
    vertexColour: null,
    emissive: null,
    emissiveIntensity: 0,
    lit: true,
    channels: {
      albedo: pigment(TINTS.canvas, "tent canvas: bleached, dusty, and lighter than anything else in the camp"),
      roughness: authored(0.8, 0.92, "cloth scatters light; there is no sheen on a canvas ridge"),
      normal: normal(1.1, "the weave, at the scale of a tent panel"),
    },
    coverage: unbudgeted("tents and canopies cover their own frames; nothing has failed here yet, so there is no number to stand behind"),
  },
  {
    id: "canvasCloth",
    family: "textile",
    surface: "canvas",
    albedoSource: "map",
    tiling: 2,
    gloss: 0.12,
    metalness: 0,
    // The tent meshes carry a colour attribute: dust on upward faces, streaks
    // down the fall line, abrasion at a hem, sun bleaching on the sunward face
    // and crease darkening, computed per vertex from the geometry and the level's
    // sun. `mesh.ts` writes that buffer as three components - setColors(..., 3),
    // because the engine's default is RGBA and a four-component read of a
    // three-component buffer is a plausible wrong colour - so the channel
    // declared here is "rgb" and the two agree.
    vertexColour: "rgb",
    emissive: null,
    emissiveIntensity: 0,
    lit: true,
    channels: {
      albedo: pigment(TINTS.canvas, "tent canvas with its wear on it: the same cloth as `canvas`, the same map"),
      roughness: authored(0.8, 0.92, "cloth scatters light; there is no sheen on a canvas ridge"),
      normal: normal(1.1, "the weave, at the scale of a tent panel"),
    },
    coverage: unbudgeted("tents and canopies cover their own frames; nothing has failed here yet, so there is no number to stand behind"),
  },
  {
    id: "tarp",
    family: "textile",
    surface: "tarp",
    albedoSource: "map",
    tiling: 3,
    gloss: 0.14,
    metalness: 0,
    vertexColour: null,
    emissive: null,
    emissiveIntensity: 0,
    lit: true,
    channels: {
      albedo: pigment(TINTS.tarp, "a tarpaulin: dark, green-grey, the only cool cloth on the site"),
      roughness: authored(0.78, 0.9, "as canvas, slightly tighter weave"),
      normal: normal(1.4, "creased where it was folded"),
    },
    coverage: unbudgeted("no measurement yet"),
  },
  {
    id: "steel",
    family: "metal",
    surface: "steel",
    albedoSource: "map",
    tiling: 1,
    gloss: 0.42,
    metalness: 0.72,
    vertexColour: null,
    emissive: null,
    emissiveIntensity: 0,
    lit: true,
    channels: {
      albedo: reflectance(
      TINTS.steel,
      "mild steel, F0 about 0.56 linear: sRGB 198 to 202 is the metal; the dark patches the surface " +
        "generates are rust and worn paint over it, not the metal itself",
    ),
      roughness: authored(0.4, 0.6, "worn paint over steel, not a mirror"),
      normal: normal(1.2, "dents and rust blooms"),
    },
    coverage: unbudgeted("small props only; no measurement yet"),
  },
  {
    id: "rope",
    family: "textile",
    surface: "rope",
    albedoSource: "map",
    tiling: 1,
    gloss: 0.14,
    metalness: 0,
    vertexColour: null,
    emissive: null,
    emissiveIntensity: 0,
    lit: true,
    channels: {
      albedo: pigment(TINTS.rope, "hemp rope: pale, dry, dusty"),
      roughness: authored(0.82, 0.94, "fibre"),
      normal: normal(2.2, "twisted strands, at the scale of a 28 mm rope"),
    },
    coverage: unbudgeted("a rope is a line, not a surface; no budget applies"),
  },
  {
    id: "accent",
    family: "paint",
    surface: "accent",
    albedoSource: "map",
    tiling: 1,
    gloss: 0.36,
    metalness: 0.2,
    vertexColour: null,
    emissive: null,
    emissiveIntensity: 0,
    lit: true,
    channels: {
      albedo: pigment(TINTS.accent, "faded signal orange: survey markers, lamp housings, painted steel"),
      roughness: authored(0.55, 0.7, "paint over metal"),
      normal: normal(0.8, "the substrate showing through"),
    },
    coverage: unbudgeted("markings only; a marking that covers a face is no longer a marking, but nobody has measured the line"),
  },
  {
    id: "paper",
    family: "paint",
    surface: null,
    albedoSource: "reference",
    tiling: 1,
    gloss: 0.2,
    metalness: 0,
    vertexColour: null,
    emissive: null,
    emissiveIntensity: 0,
    lit: true,
    channels: {
      albedo: pigment(rgb(219, 214, 199), "the survey sheets on the table"),
      roughness: authored(0.75, 0.88, "paper"),
      normal: normal(0, "flat sheets carry no relief"),
    },
    coverage: unbudgeted("a sheet of paper is an object, not a covering"),
  },
  {
    id: "interior",
    family: "paint",
    surface: null,
    albedoSource: "reference",
    tiling: 1,
    gloss: 0.05,
    metalness: 0,
    vertexColour: null,
    emissive: null,
    emissiveIntensity: 0,
    lit: true,
    channels: {
      albedo: pigment(rgb(18, 17, 15), "the inside of a sealed space: near-black, so a lit opening reads as an opening"),
      roughness: authored(0.9, 1, "nothing in there to catch a highlight"),
      normal: normal(0, "no relief: it is the absence of surface"),
    },
    coverage: unbudgeted("it is an interior, not a covering"),
  },
  {
    id: "tentInterior",
    family: "textile",
    surface: null,
    albedoSource: "reference",
    tiling: 1,
    gloss: 0.08,
    metalness: 0,
    vertexColour: null,
    emissive: null,
    emissiveIntensity: 0,
    lit: true,
    channels: {
      albedo: pigment(rgb(87, 77, 64), "inside a lit tent: dim warm canvas, not the near-black of a sealed room"),
      roughness: authored(0.85, 0.95, "cloth"),
      normal: normal(0, "the weave is not visible from inside at this light"),
    },
    coverage: unbudgeted("an interior"),
  },
  {
    id: "lamp",
    family: "light",
    surface: null,
    albedoSource: "reference",
    tiling: 1,
    gloss: 0.4,
    metalness: 0,
    vertexColour: null,
    emissive: rgb(255, 209, 133),
    emissiveIntensity: 2.2,
    lit: true,
    channels: {
      albedo: pigment(rgb(31, 28, 26), "the housing, dark so the flame is the only thing that reads"),
      roughness: authored(0.5, 0.65, "the housing"),
      normal: normal(0, "a lamp housing is small; relief is wasted on it"),
    },
    coverage: unbudgeted("a light is a point, not a covering"),
  },
  {
    id: "dune",
    family: "atmosphere",
    surface: null,
    albedoSource: "reference",
    tiling: 3,
    gloss: 0.06,
    metalness: 0,
    vertexColour: null,
    emissive: null,
    emissiveIntensity: 0,
    lit: false,
    channels: {
      albedo: pigment(rgb(189, 173, 145), "the far dunes are haze: unlit and just under the horizon colour, so they fade into the sky"),
      roughness: authored(1, 1, "unlit, so roughness never applies"),
      normal: normal(0, "no relief: a lit dune at two kilometres reads as a ridge"),
    },
    coverage: unbudgeted("the far ground is not a covering on anything"),
  },
  {
    id: "floorDirt",
    family: "ground",
    surface: null,
    albedoSource: "reference",
    tiling: 1,
    gloss: 0.04,
    metalness: 0,
    vertexColour: "rgb",
    emissive: null,
    emissiveIntensity: 0,
    lit: true,
    channels: {
      albedo: pigment(TINTS.sandDeep, "the pit floor: dug earth, matte, with its own damp patches"),
      roughness: authored(0.9, 1, "dug earth is the mattest surface on the site"),
      normal: normal(1.0, "the spade and the trowel"),
    },
    coverage: wholeFace(),
  },
  {
    id: "floorDirtSecond",
    family: "ground",
    surface: null,
    albedoSource: "reference",
    tiling: 1,
    gloss: 0.04,
    metalness: 0,
    vertexColour: null,
    emissive: null,
    emissiveIntensity: 0,
    lit: true,
    channels: {
      albedo: pigment(TINTS.sandDeep, "the same floor two millimetres higher, turned ninety degrees to break the tiling"),
      roughness: authored(0.9, 1, "as the floor"),
      normal: normal(1.0, "as the floor"),
    },
    coverage: wholeFace(),
  },
];

/** Look a material up by id. Throws rather than returning undefined: a typo is a bug. */
export const materialById = (id: string): MaterialDescriptor => {
  const found = MATERIALS.find((material) => material.id === id);
  if (found === undefined) throw new Error(`no material descriptor for "${id}"`);
  return found;
};
