/**
 * The ground, level by level, in the pixels each level covers.
 *
 * Hiding the ground takes the frame from 865 ms to 249 ms: seventy-one percent of what
 * is left after multisampling is twenty-six mesh instances of clipmap. That is not a
 * number geometry explains by itself - the clipmap is built so each level covers a
 * ring and the level below covers the hole - so the question is which level covers
 * what, and whether a far level covers the whole frame instead of a ring.
 *
 * The rasteriser that answers it already exists in the page: `?overdraw=1` publishes
 * `__ECHO_OVERDRAW__` with a row per mesh, in screens. This tool reads that table and
 * groups it by clipmap level, so the answer is a level's coverage rather than a mesh
 * name's.
 *
 * Run: pnpm overdraw-levels
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BOOT_TIMEOUT_MS, launch, waitForReady } from "./browser.js";
import { startPreviewServer } from "./server.js";
import { DEFAULT_URL, REPORTS_DIR } from "./paths.js";

/** One page. The rasteriser runs once, when the page publishes it. */
const QUERY = "?overdraw=1&aa=0";

interface MeshRow {
  readonly name: string;
  readonly triangles: number;
  readonly screens: number;
  readonly rawScreens: number;
}

interface Overdraw {
  readonly columns: number;
  readonly rows: number;
  readonly cells: number;
  readonly covered: number;
  readonly triangles: number;
  readonly meshes: number;
  readonly meanLayers: number;
  readonly maxLayers: number;
  readonly rawMeanLayers: number;
  readonly rawMaxLayers: number;
  readonly histogram: readonly { readonly layers: string; readonly cells: number }[];
  readonly byMesh: readonly MeshRow[];
}

/**
 * The level a mesh belongs to, or null when it is not the clipmap.
 *
 * A level draws more than one surface - ripples and gravel are separate meshes on the
 * same grid - so the level is the thing to add up, not the mesh.
 */
const levelOf = (name: string): number | null => {
  const match = /ground-level-(\d+)/.exec(name);
  return match === null ? null : Number.parseInt(match[1] as string, 10);
};

const main = async (): Promise<void> => {
  const server = await startPreviewServer(DEFAULT_URL);
  const { browser, page } = await launch({ width: 1600, height: 900 });
  const complaints: string[] = [];
  const note = (text: string): void => {
    const clean = text.replace(/\s+/g, " ").slice(0, 200);
    if (complaints.length < 20 && !complaints.includes(clean)) complaints.push(clean);
  };
  page.on("console", (message) => {
    if (message.type() === "error") note(message.text());
  });
  page.on("pageerror", (error) => note(String(error)));
  try {
    const bootStart = Date.now();
    await page.goto(`${DEFAULT_URL}${QUERY}`, { waitUntil: "domcontentloaded" });
    await waitForReady(page, BOOT_TIMEOUT_MS);
    console.log(`boot ${((Date.now() - bootStart) / 1000).toFixed(1)}s for ${QUERY}`);
    // The probe rasterises at its second frame, and at that frame the world is not
    // built yet: the cost series shows the scene finishing at frame three or four, and
    // the table this tool first produced was 391 meshes and zero covered cells - a
    // measurement of a half-built scene, which is the same defect as the fast frames.
    // So wait until the world has settled and ask the probe to run again.
    await page.waitForFunction(
      () => ((window as unknown as { __ECHO_COST_LOG__?: readonly unknown[] }).__ECHO_COST_LOG__?.length ?? 0) >= 50,
      undefined,
      { timeout: 240_000 },
    );
    await page.evaluate(`window.__ECHO_OVERDRAW_RUN__ && window.__ECHO_OVERDRAW_RUN__()`);
    await page.waitForFunction(
      () => {
        const result = (window as unknown as { __ECHO_OVERDRAW__?: { covered?: number } }).__ECHO_OVERDRAW__;
        return result !== undefined && (result.covered ?? 0) > 0;
      },
      undefined,
      { timeout: 180_000 },
    );
    const raw = String(await page.evaluate(`JSON.stringify(window.__ECHO_OVERDRAW__)`));
    const table = JSON.parse(raw) as Overdraw;

    console.log("");
    console.log(
      `frame: ${String(table.columns)}x${String(table.rows)} cells, ${String(table.covered)} of ${String(table.cells)} covered, ${String(table.meshes)} meshes, ${String(table.triangles)} triangles`,
    );
    console.log(`layers: mean ${table.meanLayers.toFixed(2)}, worst cell ${String(table.maxLayers)}`);
    console.log("");

    const levels = new Map<number, { meshes: number; triangles: number; screens: number; raw: number; names: string[] }>();
    let otherScreens = 0;
    let otherMeshes = 0;
    for (const mesh of table.byMesh) {
      const level = levelOf(mesh.name);
      if (level === null) {
        otherScreens += mesh.screens;
        otherMeshes += 1;
        continue;
      }
      const entry = levels.get(level) ?? { meshes: 0, triangles: 0, screens: 0, raw: 0, names: [] };
      entry.meshes += 1;
      entry.triangles += mesh.triangles;
      entry.screens += mesh.screens;
      entry.raw += mesh.rawScreens;
      entry.names.push(mesh.name);
      levels.set(level, entry);
    }

    const ordered = [...levels.entries()].sort((left, right) => left[0] - right[0]);
    const groundScreens = ordered.reduce((sum, [, entry]) => sum + entry.screens, 0);
    console.log("level  meshes  triangles  screens  share-of-ground  names");
    for (const [level, entry] of ordered) {
      const share = groundScreens === 0 ? 0 : (entry.screens / groundScreens) * 100;
      console.log(
        `${String(level).padEnd(6)} ${String(entry.meshes).padEnd(7)} ${String(entry.triangles).padEnd(10)} ${entry.screens.toFixed(2).padEnd(8)} ${`${share.toFixed(1)}%`.padEnd(16)} ${entry.names.join(" ")}`,
      );
    }
    console.log("");
    console.log(`ground total: ${groundScreens.toFixed(2)} screens across ${String(ordered.length)} levels`);
    console.log(`everything else: ${otherScreens.toFixed(2)} screens across ${String(otherMeshes)} meshes`);

    mkdirSync(REPORTS_DIR, { recursive: true });
    const outPath = join(REPORTS_DIR, "overdraw-levels.json");
    writeFileSync(
      outPath,
      `${JSON.stringify(
        {
          query: QUERY,
          frame: { columns: table.columns, rows: table.rows, cells: table.cells, covered: table.covered },
          meanLayers: table.meanLayers,
          maxLayers: table.maxLayers,
          levels: ordered.map(([level, entry]) => ({ level, ...entry })),
          groundScreens,
          otherScreens,
          otherMeshes,
          byMesh: table.byMesh,
          consoleErrors: complaints,
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
    console.log("");
    console.log(`console errors: ${complaints.length === 0 ? "none" : complaints.join(" | ")}`);
    console.log(`written: ${outPath}`);
  } finally {
    await browser.close();
    server.stop();
    process.exit(0);
  }
};

await main();
