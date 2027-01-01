/**
 * Every prop's base is on the ground it is drawn on.
 *
 * The plateau's height is not a constant. It carries a relief field, a ripple
 * band around the camp and a dune lip inside the world edge, and the terrain lane
 * has changed the relief's landforms once already - the field's own amplitude at
 * 170 m went from 0.84 m to 1.92 m in that change, and props authored against the
 * old field are the ones that end up in the air. This test asks the question that
 * change makes necessary, with the same functions the frame uses:
 *
 *   ground = groundSurface(supportContext(structures, bounds), ripples)
 *   base   = restingY(authoredY, restUnder(x, z, footprint, yaw))
 *
 * and requires the two to agree within five centimetres for every prop that is
 * not standing on another prop.
 *
 * Two deliberate exclusions, both written down rather than assumed:
 *
 *   - The dune lip (`edgeRidge`, up to 3.6 m inside the world edge) is not in
 *     this ground. Nothing in the level stands in that band - the nearest prop is
 *     at |x| 29 - so it changes no answer today, and if something ever does stand
 *     there this test fails, which is the right time to teach it about the lip.
 *   - A stacked prop is not on the ground. A sandbag course's second tier is at
 *     y = 0.28 by design, and asking it to be within 5 cm of the sand would fail
 *     58 bags that are exactly where they should be. Stacking is rule 3's
 *     business; this file only owns the props that are on the ground itself.
 */
import { describe, expect, it } from "vitest";
import { createRipples, DEFAULT_RIPPLES } from "@echo/terrain";
import { entityPiece } from "@echo/masonry";
import { cutFor, groundSurface, restingY, supportContext } from "@echo/support";
import { clone, readJson, typedGizaLevel } from "../helpers/repo.js";

interface Entity {
  id: string;
  asset: string;
  position: [number, number, number];
  yaw?: number;
  scale?: number;
}

type Manifest = {
  entities: Entity[];
  structures: Parameters<typeof supportContext>[0];
  worldBounds: { x: number; z: number };
};

const catalogue = readJson<{ items: { assetId: string; sizeMeters?: number[] }[] }>("assets/manifests/asset-catalog.json").items;
const sizeOf = (asset: string): [number, number, number] => {
  const size = catalogue.find((candidate) => candidate.assetId === asset)?.sizeMeters;
  return size !== undefined && size.length === 3 ? [size[0]!, size[1]!, size[2]!] : [1, 1, 1];
};

/** Where the frame puts the camp, and the only number this test takes from it. */
const CAMP_CENTRE: readonly [number, number] = [-2.5, 12];
/** How far a base may sit from the ground before it is a fault, in metres. */
const TOLERANCE = 0.05;

/**
 * How close the level comes to this threshold, measured on it.
 *
 * Eighty-two props stand on the ground once structures and stacks are excluded,
 * and the numbers below are the gated gap, not the raw relief the footprint
 * spans. The two differ because `restUnder` drops any sample more than
 * FOOTPRINT_STEP above the centre: `rocks_02` passes with a gap of 2.46 cm over
 * ground that spans 18 cm across its own footprint, and `rocks_01` 10 cm. Read
 * the raw relief as the gate and the gate looks broken; read these and it is
 * 1.5 mm away from one piece.
 *
 *   litter_stool_01 4.85 cm, ladder_02 4.64, chair_01 4.45, ladder_01 3.31,
 *   crate_period_01 3.09, chair_02 2.95, crate_02 2.62
 *
 * Three are above 4.0 cm, three above 3.5 and five above 3.0, so a change to the
 * relief or to the ripples under the camp re-runs this measurement before it
 * lands. A piece that crosses is moved onto ground its own footprint can span.
 * The threshold is not widened: widening it hides the fault, moving the piece
 * fixes it.
 *
 * Measured after the geometry's own undulation moved from three fine trains
 * (0.72, 1.68, 1.03 m) to one at 5.9 m, which took the worst from 4.64 at
 * `ladder_02` to 4.85 at `litter_stool_01`: a longer wave bends the ground under
 * a footprint less, and the three leaders now sit where the ground was already
 * least level.
 */

/**
 * The one written exception, and it is for one piece.
 *
 * `boulder_01` is the ridge boulder, and it has no calmer spot within three
 * metres in any of eleven yaws: the ridge is where it is, and the ridge is the
 * piece. It is allowed ten centimetres of hover and nothing else is. A rule with
 * two exceptions is worth less than a rule with one, and a rule that grows a
 * third is worth nothing - so a natural piece that is not this one has to pass
 * the same five centimetres as a crate.
 */
const RIDGE_TOLERANCE = 0.10;
const isRidgeBoulder = (asset: string): boolean => asset === "env.boulder.desert";

/**
 * The pieces that are structure rather than dressing, and the building each one
 * is set into.
 *
 * These are not props standing on sand: they are the pit's casing blocks, its
 * ashlars and its west stair, authored at the depth of the cut they line. Asking
 * them to sit within five centimetres of the surface asks them to be in the
 * wrong place - `masonry_casing_upper` is 1.16 m down because the casing it is
 * part of is 1.16 m down, and moving it up to the plateau would be the defect.
 *
 * The list is named one piece at a time, never matched by a prefix. A
 * `startsWith("masonry")` would quietly cover the next masonry piece somebody
 * adds, and that piece would then be measured against nothing at all. A new
 * piece fails this file until somebody writes it here with its building and its
 * reason - which is the point of writing the reason.
 */
const SET_INTO_A_BUILDING: ReadonlyMap<string, string> = new Map([
  ["masonry_casing_lower", "pit_main"],
  ["masonry_casing_upper", "pit_main"],
  ["masonry_stairs_pit_w", "pit_main"],
  ["masonry_ashlar_a", "pit_main"],
  ["masonry_ashlar_b", "pit_main"],
  ["masonry_ashlar_c", "pit_main"],
]);

/**
 * How far outside its building's cut a set-in piece may stand, metres, and how
 * far above the building's top its head may reach.
 *
 * Both numbers are measured on the pieces that are there now, not chosen:
 *
 *  - The west stair descends in the notch *beside* the pit, not inside the cut's
 *    rectangle. Its flight reaches 1.60 m west of `pit_main`, so 2 m is that
 *    offset rounded up to the nearest half metre.
 *  - A casing course's head stands a course proud of the plateau it lines: the
 *    upper casing reaches 0.24 m above `pit_main`'s top, so 0.30 m is one kit
 *    course's worth of slack.
 *
 * They are the only slack this test gives, and they are here rather than as a
 * wider box on every piece because a stair's 1.6 m of notch and a casing's 0.24 m
 * of head are different facts, and a number that covers both hides the next one.
 */
const SET_IN_MARGIN = 2.0;
const SET_IN_HEAD = 0.30;

/**
 * Which pieces meet the ground on a flat base and which meet it on a point.
 *
 * This is not a family exemption, it is the difference between two shapes. A
 * crate, a barrel, a table and a tent have a flat underside: they rest on a
 * plane, so the defect to catch is the edge that stands off the ground, and that
 * gap is exactly the relief the footprint spans. A boulder, a dead trunk and a
 * sandbag do not: they touch on a point or an edge, and the rest of the underside
 * is *supposed* to be above the ground. Asking a boulder's base plane to sit
 * within five centimetres of the ground at its centre asks it to be a box.
 *
 * So a point-contact piece is checked for contact and for sinking, and a
 * flat-base piece is checked for the gap under its downhill edge.
 */
const POINT_CONTACT = /^(env\.rock\.|env\.boulder\.|env\.wood\.|prop\.sandbag\.)/;
const meetsOnAPoint = (asset: string): boolean => POINT_CONTACT.test(asset);

/**
 * The lowest vertex of every point-contact asset, read out of its own GLB.
 *
 * Measured once, from the shipped runtime GLB, and kept here because a test that
 * reads ten GLBs on every run is a test that gets skipped. Local space, metres.
 * If an asset is rebuilt, these numbers are stale and the contact test below will
 * say so.
 *
 * They are the reason the contact test is not the flat-base test wearing a
 * different name: `env.rock.namaqualand_boulder_02` reaches down at a point
 * 0.84 m from its own centre, so the ground under *that point* is the ground the
 * rock touches, and the ground under the footprint's centre is not.
 *
 * World space, not the raw POSITION accessor: every one of these GLBs carries a
 * node transform, so the raw vertices sit at y = -0.059 for a boulder whose mesh
 * actually rests at y = 0.000. Read the raw stream and every asset in the library
 * looks half-buried - the first pass at this measured a crowbar 29.6 cm under the
 * ground and both ladders 1.10 m under it, and all three were exactly on it.
 */
const LOWEST_VERTEX: Readonly<Record<string, readonly [number, number, number]>> = {
  "env.rock.namaqualand_boulder_02": [-0.837, 0, -0.453],
  "env.rock.namaqualand_boulder_04": [0.944, 0, 0.297],
  "env.wood.dead_trunk": [-0.045, 0, 0.019],
  "env.boulder.desert": [0.460, 0, 0.179],
};

/** How far a contact point may be buried, and how far it may stand off. */
const CONTACT_BURIED = 0.10;
const CONTACT_HOVER = 0.05;
/** A footprint sample more than this below the centre is a cut edge, not ground. */
const FOOTPRINT_STEP = 0.35;

const level = (): Manifest => clone(typedGizaLevel()) as unknown as Manifest;

const groundOf = (manifest: Manifest): ((x: number, z: number) => number) => {
  const support = supportContext(manifest.structures, manifest.worldBounds);
  const ripple = createRipples(() => 0, { ...DEFAULT_RIPPLES, centre: CAMP_CENTRE });
  return groundSurface(support, ripple);
};

const footprint = (entity: Entity): [number, number][] => {
  const [sx, , sz] = sizeOf(entity.asset);
  const scale = entity.scale ?? 1;
  const hx = (sx * scale) / 2;
  const hz = (sz * scale) / 2;
  const yaw = ((entity.yaw ?? 0) * Math.PI) / 180;
  const [cx, , cz] = entity.position;
  return ([[-1, -1], [-1, 1], [1, -1], [1, 1]] as const).map(([ix, iz]) => {
    const x = ix * hx;
    const z = iz * hz;
    return [cx + x * Math.cos(yaw) - z * Math.sin(yaw), cz + x * Math.sin(yaw) + z * Math.cos(yaw)] as [number, number];
  });
};

/**
 * The highest ground under the footprint, with the cut-edge guard the frame uses.
 *
 * Highest and not lowest: a piece that beds into a trough buries an edge nobody
 * sees, and a piece that stands on its highest corner leaves a shadow line that
 * everybody does. The price is a hover of up to the relief difference across the
 * footprint, which is why a footprint spanning more than five centimetres of
 * relief is reported as a piece to move rather than a piece to tilt.
 */
const restUnder = (ground: (x: number, z: number) => number, entity: Entity): number => {
  const [x, , z] = entity.position;
  const centre = ground(x, z);
  let high = centre;
  for (const [px, pz] of footprint(entity)) {
    const sample = ground(px, pz);
    if (sample > high && sample - centre <= FOOTPRINT_STEP) high = sample;
  }
  return high;
};

/** The relief the footprint spans: the number that decides move or keep. */
const reliefUnder = (ground: (x: number, z: number) => number, entity: Entity): number => {
  const [x, , z] = entity.position;
  const samples = [ground(x, z), ...footprint(entity).map(([px, pz]) => ground(px, pz))];
  return Math.max(...samples) - Math.min(...samples);
};

const baseOf = (ground: (x: number, z: number) => number, entity: Entity): number =>
  restingY(entity.position[1], restUnder(ground, entity));

/**
 * True when something holds this prop up: another prop, or a structure.
 *
 * Three details, each of which is a failure mode if it is dropped:
 *
 *  - The supporter's top is measured in world space - its own base on the ground
 *    plus its own height - and not from its authored y, which is an offset above
 *    the surface. Reading the offset as a world height makes a sandbag course's
 *    third tier miss the second by 2 cm and turn into a floater.
 *  - Supporters are taken together, not one at a time. A staggered course has
 *    each bag bridging the two below it, so its centroid is inside neither one's
 *    footprint and is inside the pair's. A single-supporter test reports all 57
 *    third-tier bags as floating at exactly the tier offset.
 *  - A prop is held if a quarter of its footprint touches its supporters, which
 *    is the line rule 3 draws between bridging a gap and hanging off an end.
 *
 * Structures count because two props stand on the survey table, and a table is a
 * structure rather than a prop.
 */
const isStacked = (manifest: Manifest, entity: Entity): boolean => {
  const ground = groundOf(manifest);
  const base = baseOf(ground, entity);
  const [cx, , cz] = entity.position;
  const own = footprint(entity);
  const ownXs = own.map(([x]) => x);
  const ownZs = own.map(([, z]) => z);
  const overlaps = (xs: number[], zs: number[]): boolean =>
    Math.min(...ownXs) <= Math.max(...xs) &&
    Math.max(...ownXs) >= Math.min(...xs) &&
    Math.min(...ownZs) <= Math.max(...zs) &&
    Math.max(...ownZs) >= Math.min(...zs);

  const supporters: { xs: number[]; zs: number[] }[] = [];
  for (const other of manifest.entities) {
    if (other.id === entity.id) continue;
    const [, height] = sizeOf(other.asset);
    const top = baseOf(ground, other) + height * (other.scale ?? 1);
    if (Math.abs(top - base) > TOLERANCE) continue;
    const corners = footprint(other);
    const xs = corners.map(([x]) => x);
    const zs = corners.map(([, z]) => z);
    if (overlaps(xs, zs)) supporters.push({ xs, zs });
  }
  for (const spec of manifest.structures) {
    const size = (spec as { size?: [number, number, number] }).size;
    if (size === undefined) continue;
    const position = (spec as unknown as { position: [number, number, number] }).position;
    const [x, offsetY, z] = position;
    const top = ground(x, z) + offsetY + size[1];
    if (Math.abs(top - base) > TOLERANCE) continue;
    const hw = size[0] / 2;
    const hd = size[2] / 2;
    const yaw = (((spec as { yaw?: number }).yaw ?? 0) * Math.PI) / 180;
    const corners = ([[-1, -1], [-1, 1], [1, -1], [1, 1]] as const).map(([ix, iz]) => {
      const px = ix * hw;
      const pz = iz * hd;
      return [x + px * Math.cos(yaw) - pz * Math.sin(yaw), z + px * Math.sin(yaw) + pz * Math.cos(yaw)] as [number, number];
    });
    const xs = corners.map(([px]) => px);
    const zs = corners.map(([, pz]) => pz);
    if (overlaps(xs, zs)) supporters.push({ xs, zs });
  }
  if (supporters.length === 0) return false;
  const minX = Math.min(...supporters.flatMap((supporter) => supporter.xs));
  const maxX = Math.max(...supporters.flatMap((supporter) => supporter.xs));
  const minZ = Math.min(...supporters.flatMap((supporter) => supporter.zs));
  const maxZ = Math.max(...supporters.flatMap((supporter) => supporter.zs));
  if (cx >= minX - TOLERANCE && cx <= maxX + TOLERANCE && cz >= minZ - TOLERANCE && cz <= maxZ + TOLERANCE) return true;
  const ux0 = Math.min(...ownXs);
  const ux1 = Math.max(...ownXs);
  const uz0 = Math.min(...ownZs);
  const uz1 = Math.max(...ownZs);
  const contactX = Math.max(0, Math.min(ux1, maxX) - Math.max(ux0, minX));
  const contactZ = Math.max(0, Math.min(uz1, maxZ) - Math.max(uz0, minZ));
  const area = Math.max(1e-6, (ux1 - ux0) * (uz1 - uz0));
  return (contactX * contactZ) / area >= 0.25;
};

interface Fault {
  readonly id: string;
  readonly gap: number;
}

const faults = (manifest: Manifest): Fault[] => {
  const ground = groundOf(manifest);
  const out: Fault[] = [];
  for (const entity of manifest.entities) {
    if (!entity.asset.startsWith("prop.") && !entity.asset.startsWith("env.")) continue;
    // Structure is not dressing: those pieces are measured against the building
    // they are set into, in the test below, not against the sand.
    if (SET_INTO_A_BUILDING.has(entity.id)) continue;
    if (isStacked(manifest, entity)) continue;
    const base = baseOf(ground, entity);
    const atCentre = ground(entity.position[0], entity.position[2]);
    const gap = base - atCentre;
    // Zero sunken, always: a buried edge is the failure nobody sees.
    if (gap < 0) {
      out.push({ id: entity.id, gap });
      continue;
    }
    if (meetsOnAPoint(entity.asset)) {
      // Contact: the piece has to reach the highest ground under it, which is
      // what `restUnder` puts it on. The number reported is still the hover at
      // the centre, so a piece standing on a pinnacle is visible in the report.
      const highest = Math.max(atCentre, ...footprint(entity).map(([px, pz]) => ground(px, pz)));
      if (base - highest > (isRidgeBoulder(entity.asset) ? RIDGE_TOLERANCE : TOLERANCE)) out.push({ id: entity.id, gap });
      continue;
    }
    // A flat base: the gap under its downhill edge is the relief it spans.
    if (gap > TOLERANCE) out.push({ id: entity.id, gap });
  }
  return out;
};

describe("every prop's base is on the ground", () => {
  it("puts every free-standing prop within five centimetres of the surface", () => {
    const found = faults(level());
    // The message names the pieces and how far off they are, so a failure here is
    // a list to fix rather than a number to hunt.
    const ground = groundOf(level());
    const detail = found.map((fault) => {
      const entity = level().entities.find((candidate) => candidate.id === fault.id) as Entity;
      return `${fault.id}: gap ${(fault.gap * 100).toFixed(1)} cm, relief across footprint ${(reliefUnder(ground, entity) * 100).toFixed(1)} cm`;
    });
    console.log(detail.join("\n"));
    expect(found.map((fault) => fault.id)).toEqual([]);
  });
});

describe("a piece set into a building", () => {
  it("stays inside the cut it lines: below the surface and above the bottom", () => {
    const manifest = level();
    const ground = groundOf(manifest);
    const specs = new Map(manifest.structures.map((spec) => [spec.id, spec]));
    const faults: string[] = [];
    for (const [id, hostId] of SET_INTO_A_BUILDING) {
      const host = specs.get(hostId);
      if (host === undefined) {
        faults.push(`${id}: its building "${hostId}" is not in the level`);
        continue;
      }
      // The kit is authoritative about where a piece is: `buildMasonry` draws
      // `entityPiece(id)` and the prop path never touches these entities, so the
      // geometry below is the geometry in the frame. Its vertices are world
      // space, which is the only place a check like this can be made.
      const piece = entityPiece(id);
      const positions = piece.mesh.positions;
      let minY = Number.POSITIVE_INFINITY;
      let maxY = Number.NEGATIVE_INFINITY;
      let minX = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      let minZ = Number.POSITIVE_INFINITY;
      let maxZ = Number.NEGATIVE_INFINITY;
      for (let i = 0; i < positions.length; i += 3) {
        const x = positions[i]!;
        const y = positions[i + 1]!;
        const z = positions[i + 2]!;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }
      const bottom = host.position[1] - host.size[1];
      // The top is the building's own top, not the ground under the piece: a
      // casing block climbs the pit wall and its head belongs at the plateau,
      // which is where `pit_main` is authored. Below the floor or above the top
      // means the piece was placed against the wrong one of the two.
      const top = host.position[1];
      if (minY < bottom - TOLERANCE) faults.push(`${id}: ${((bottom - minY) * 100).toFixed(1)} cm below the bottom of ${hostId}`);
      if (maxY > top + SET_IN_HEAD) faults.push(`${id}: ${((maxY - top) * 100).toFixed(1)} cm above the top of ${hostId}`);
      const cut = cutFor(host);
      const outside = Math.max(cut.x0 - minX, maxX - cut.x1, cut.z0 - minZ, maxZ - cut.z1, 0);
      if (outside > SET_IN_MARGIN) faults.push(`${id}: ${(outside * 100).toFixed(0)} cm outside ${hostId}'s cut`);
    }
    expect(faults).toEqual([]);
    // An exemption for a piece the level no longer places is an exemption that
    // will hide the next piece given the same name.
    expect(SET_INTO_A_BUILDING.size).toBe(6);
  });
});

describe("the set-in list is named, not a pattern", () => {
  it("fails a masonry piece that was never written into the list", () => {
    // The failure this guards against is a prefix filter: `startsWith("masonry")`
    // would pass this new piece without anyone deciding it should. It is named
    // `masonry_ashlar_d` and buried 2 m, and it has to be reported.
    const manifest = level();
    manifest.entities.push({
      id: "masonry_ashlar_d",
      asset: "env.masonry.ashlar_wall",
      position: [12, -2.5, 6],
      yaw: 0,
    });
    expect(faults(manifest).map((fault) => fault.id)).toContain("masonry_ashlar_d");
  });
});

describe("a piece that meets the ground on a point", () => {
  it("touches it at its own lowest vertex, not at the middle of its footprint", () => {
    const manifest = level();
    const ground = groundOf(manifest);
    const report: string[] = [];
    for (const entity of manifest.entities) {
      const low = LOWEST_VERTEX[entity.asset];
      if (low === undefined) continue;
      const scale = entity.scale ?? 1;
      const yaw = ((entity.yaw ?? 0) * Math.PI) / 180;
      const [x, , z] = entity.position;
      // The vertex, rotated into the world, and the height the piece's own base
      // plane puts it at.
      const worldX = x + low[0] * scale * Math.cos(yaw) - low[2] * scale * Math.sin(yaw);
      const worldZ = z + low[0] * scale * Math.sin(yaw) + low[2] * scale * Math.cos(yaw);
      const contact = restingY(entity.position[1], restUnder(ground, entity)) + low[1] * scale;
      const gap = contact - ground(worldX, worldZ);
      report.push(`${entity.id}: ${(gap * 100).toFixed(1)} cm`);
      // Buried is allowed up to a hand's width for a natural piece - a boulder
      // sits in the ground - and standing off it is not.
      // The one written exception applies here too: the ridge boulder has no
      // calmer spot, and a rule with one exception should not grow a second.
      expect(gap).toBeLessThanOrEqual(isRidgeBoulder(entity.asset) ? RIDGE_TOLERANCE : CONTACT_HOVER);
      expect(gap).toBeGreaterThanOrEqual(-CONTACT_BURIED);
    }
    console.log(report.join("\n"));
    expect(report.length).toBeGreaterThan(0);
  });
});

describe("the check is proved able to block", () => {
  const freeStanding = (manifest: Manifest): Entity => {
    const entity = manifest.entities.find((candidate) => {
      if (!candidate.asset.startsWith("prop.")) return false;
      return !isStacked(manifest, candidate) && Math.abs(baseOf(groundOf(manifest), candidate) - groundOf(manifest)(candidate.position[0], candidate.position[2])) < 0.01;
    });
    expect(entity).toBeDefined();
    return entity as Entity;
  };

  it("fails a prop raised ten centimetres off the ground", () => {
    const manifest = level();
    const entity = freeStanding(manifest);
    entity.position = [entity.position[0], entity.position[1] + 0.1, entity.position[2]];
    const found = faults(manifest);
    expect(found.some((fault) => fault.id === entity.id)).toBe(true);
    expect(found.find((fault) => fault.id === entity.id)?.gap).toBeCloseTo(0.1, 2);
  });

  it("fails a prop sunk ten centimetres into the ground, which is the one nobody sees", () => {
    const manifest = level();
    const entity = freeStanding(manifest);
    entity.position = [entity.position[0], entity.position[1] - 0.1, entity.position[2]];
    const found = faults(manifest);
    expect(found.some((fault) => fault.id === entity.id)).toBe(true);
    expect(found.find((fault) => fault.id === entity.id)?.gap).toBeCloseTo(-0.1, 2);
  });

  it("fails a point-contact piece lifted ten centimetres, so the shape rule is not a way out", () => {
    const manifest = level();
    // A boulder touches the ground on a point, so the rule it is held to is
    // contact rather than a flat base - but a rock ten centimetres off the
    // ground is a rock in the air, and the rule has to say so.
    const rock = manifest.entities.find((candidate) => candidate.asset === "env.rock.namaqualand_boulder_02");
    expect(rock).toBeDefined();
    const entity = rock as Entity;
    entity.position = [entity.position[0], entity.position[1] + 0.1, entity.position[2]];
    const found = faults(manifest);
    expect(found.some((fault) => fault.id === entity.id)).toBe(true);
  });

  it("does not fail a prop raised four centimetres, so the tolerance is not a rule against touching", () => {
    const manifest = level();
    const entity = freeStanding(manifest);
    entity.position = [entity.position[0], entity.position[1] + 0.04, entity.position[2]];
    expect(faults(manifest).some((fault) => fault.id === entity.id)).toBe(false);
  });
});
