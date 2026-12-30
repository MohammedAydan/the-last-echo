/**
 * The far ground's density: how many metres per triangle the ground is drawn at,
 * as a function of distance from the plateau's rim.
 *
 * This file exists because the shipped mesh has a hole in its detail exactly
 * where the player looks. Measured from `assets/runtime/terrain/plateau.glb`:
 *
 *   - it is one mesh, 82,657 vertices and 116,000 triangles, not the three rings
 *     the comment in `terrain.ts` describes;
 *   - triangles with an edge over 40 m cover 71.4 percent of the area inside
 *     plus or minus 900 by plus or minus 700 m of the origin;
 *   - the fine triangles are a block about 440 m wide around the camp, so the
 *     spawn view leaves it at 86 m and is drawn at 62.5 m per triangle from
 *     there to about 180 m.
 *
 * A 62.5 m edge at 100 m subtends 32 degrees, which at the spawn camera's 533.7
 * pixels of focal length is about 300 pixels of straight line. That is the
 * ground in the first frame of the game.
 *
 * The density below is a table rather than a ring LOD, because the shipped mesh
 * was never a ring LOD: fine triangles started 50 m outside the rim and the
 * coarse band sat inside the fine region rather than at a boundary. Copying the
 * ring comment would produce a different mesh from the one that ships.
 */

/** One step of the density table: from `from` metres out to `to`, draw at `metres`. */
export interface DensityStep {
  readonly from: number;
  readonly to: number;
  /**
   * Metres per triangle. What it costs visually if this goes up: a triangle of
   * `metres` at distance `d` subtends `metres / d` radians, which at the spawn
   * camera's 533.7 px focal length is `533.7 * metres / d` pixels of straight
   * edge. Above about 25 px a dune's silhouette reads as a polygon; below about
   * 10 px it reads as a curve.
   */
  readonly metres: number;
}

/**
 * The table the relief design and the first frame both depend on.
 *
 * 3 m from the rim to 100 m, 5 m to 200 m. The first relief crest sits at 150
 * to 250 m and a 20 m dune three triangles wide is a wedge while at 5 m it is
 * twelve wide; inside 100 m the levelling band and the first rise are the ground
 * that actually undulates, and the plateau interior is flat and costs nothing
 * either way. 2 m was priced and refused: 112,000 triangles for the ground under
 * the player's feet, which is a flat plane with a normal map on it, and the
 * ripples are being fixed in the field rather than in the mesh.
 *
 * The block's extent is set by the view, not by the camp. The shipped mesh's
 * fine block was about 440 m wide around the camp, and the player's first frame
 * looks 100 to 300 m deep down an axis the camp does not occupy - which is how a
 * deliberate near-field detail block still left the spawn view at 62.5 m per
 * triangle. If the camp ever moves, this table does not move with it. Beyond 200 m the geometric steps
 * keep the far field near the 60 m the shipped mesh already uses, which is
 * invisible at those distances through the air.
 */
export const DENSITY: readonly DensityStep[] = [
  { from: 0, to: 100, metres: 3 },
  { from: 100, to: 200, metres: 5 },
  { from: 200, to: 400, metres: 29 },
  { from: 400, to: 800, metres: 48 },
  { from: 800, to: 1600, metres: 60 },
  { from: 1600, to: 2600, metres: 60 },
];

/** The plateau the far ground has a hole cut for, in metres. */
export const PLATEAU = { x: 800, z: 120 } as const;

/** How far the mesh reaches from the origin, in metres. */
export const REACH = { x: 2400, z: 2060 } as const;

export interface Ring {
  readonly from: number;
  readonly to: number;
  readonly metres: number;
  /** Area of the rectangular annulus, in square metres. */
  readonly area: number;
  /** Quads in the annulus at this spacing. */
  readonly quads: number;
  readonly triangles: number;
}

/** Perimeter of the rectangle offset `d` metres out from the plateau. */
const offsetPerimeter = (d: number): number => 2 * (PLATEAU.x + 2 * d + PLATEAU.z + 2 * d);

/**
 * The area of the annulus between two offsets: the integral of the perimeter,
 * which for a rectangle is exact and cheap.
 */
const annulusArea = (from: number, to: number): number =>
  offsetPerimeter(from) * (to - from) + 4 * (to * to - from * from);

export const layout = (density: readonly DensityStep[] = DENSITY): readonly Ring[] =>
  density.map((step) => {
    const area = annulusArea(step.from, step.to);
    const quads = Math.ceil(area / (step.metres * step.metres));
    return { from: step.from, to: step.to, metres: step.metres, area, quads, triangles: quads * 2 };
  });

export interface MeshCost {
  readonly rings: readonly Ring[];
  readonly triangles: number;
  readonly vertices: number;
  /** Draw calls: one mesh, so the near band is free in draws. */
  readonly drawCalls: number;
}

/**
 * What the density costs.
 *
 * Vertices are estimated as half the triangles plus the perimeter, which is
 * what a quad grid gives: each interior vertex is shared by two triangles and
 * the boundary adds one row. The emitter's real count is reported by the bake
 * and this estimate exists so the price can be quoted before it runs.
 */
export const cost = (density: readonly DensityStep[] = DENSITY): MeshCost => {
  const rings = layout(density);
  const triangles = rings.reduce((sum, ring) => sum + ring.triangles, 0);
  const perimeterVertices = rings.reduce((sum, ring) => sum + Math.ceil(offsetPerimeter(ring.from) / ring.metres), 0);
  return { rings, triangles, vertices: Math.ceil(triangles / 2) + perimeterVertices, drawCalls: 1 };
};

/** The shipped mesh, for the comparison the price is quoted against. */
export const SHIPPED = { triangles: 116_000, vertices: 82_657, drawCalls: 1 } as const;

const main = (): void => {
  const { rings, triangles, vertices, drawCalls } = cost();
  console.log("distance      cell     area m2      quads     triangles");
  for (const ring of rings) {
    console.log(
      `${String(ring.from).padStart(5)}-${String(ring.to).padEnd(6)} ${String(ring.metres).padStart(4)} m ` +
        `${String(Math.round(ring.area)).padStart(10)} ${String(ring.quads).padStart(9)} ${String(ring.triangles).padStart(13)}`,
    );
  }
  const delta = triangles - SHIPPED.triangles;
  console.log("");
  console.log(`total: ${triangles} triangles, ${vertices} vertices, ${drawCalls} draw call`);
  console.log(`shipped: ${SHIPPED.triangles} triangles, ${SHIPPED.vertices} vertices, ${SHIPPED.drawCalls} draw call`);
  console.log(`change: ${delta >= 0 ? "+" : ""}${delta} triangles (${((delta / SHIPPED.triangles) * 100).toFixed(1)} percent)`);
  console.log("");
  console.log("pixels per triangle edge at distance, spawn camera f = 533.7 px:");
  for (const d of [45, 100, 200, 400]) {
    const step = DENSITY.find((s) => d >= s.from && d < s.to);
    if (step !== undefined) console.log(`  ${String(d).padStart(4)} m: ${step.metres} m per triangle = ${((533.7 * step.metres) / d).toFixed(1)} px`);
  }
};

if (import.meta.url === `file://${process.argv[1]}`) main();
