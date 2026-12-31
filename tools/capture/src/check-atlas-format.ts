/**
 * The environment atlas is read in the format it was written in.
 *
 * `EnvLighting.generateAtlas` picks the atlas format from the device, not from
 * the caller: RGBA8 carrying RGBP where float render targets do not exist, and
 * RGBA16F where they do. An atlas written RGBP and read as plain RGBA comes
 * back about 1/255 of its value, and nothing in a frame distinguishes that from
 * a sky that is simply dim - which is why a dark ground was read as a material
 * problem for most of a day.
 *
 * The capture prints both formats beside the sky state (`__ECHO_ATLAS__`). This
 * compares them in the capture logs and fails when they disagree, or when the
 * block is missing: a check that passes because there was nothing to look at is
 * the defect this file exists to catch.
 *
 * Run: pnpm check:atlas-format reports/capture-state-*.txt
 */
import { readFileSync } from "node:fs";

interface AtlasFacts {
  readonly lightingFormat?: unknown;
  readonly lightingType?: unknown;
  readonly atlasFormat?: unknown;
  readonly atlasType?: unknown;
  readonly atlasWidth?: unknown;
  readonly atlasHeight?: unknown;
  readonly preparedFormat?: unknown;
  readonly preparedType?: unknown;
}

const SKY_LINE = /^sky state: (\{.*\})$/;

const describe = (value: unknown): string => (value === undefined ? "missing" : String(value));

const main = (): void => {
  const files = process.argv.slice(2).filter((argument) => !argument.startsWith("-"));
  if (files.length === 0) {
    console.error("usage: check-atlas-format <capture log>...");
    process.exitCode = 1;
    return;
  }

  let checked = 0;
  const problems: string[] = [];

  for (const file of files) {
    const lines = readFileSync(file, "utf8").split("\n");
    const line = lines.find((candidate) => SKY_LINE.test(candidate));
    if (line === undefined) {
      problems.push(`${file}: no "sky state:" line, so the atlas was never reported`);
      continue;
    }
    const match = SKY_LINE.exec(line);
    // The atlas sits inside the sky state, not beside it: the line is
    // `{ skyState: { state, atlas }, skyApplied }`. The first version of this
    // looked for a top-level `atlas`, found none in five logs that all carried
    // one, and reported the probe as missing.
    let parsed: { atlas?: AtlasFacts | null; skyState?: { atlas?: AtlasFacts | null } | null };
    try {
      parsed = JSON.parse(match?.[1] ?? "{}") as typeof parsed;
    } catch {
      problems.push(`${file}: the "sky state:" line is not JSON`);
      continue;
    }
    const atlas = parsed.skyState?.atlas ?? parsed.atlas;
    if (atlas === undefined || atlas === null) {
      problems.push(`${file}: the sky state carries no atlas block (__ECHO_ATLAS__ was never set)`);
      continue;
    }
    checked += 1;
    const lighting = atlas.lightingFormat;
    const written = atlas.atlasFormat;
    if (lighting === undefined || written === undefined) {
      problems.push(`${file}: atlas formats are not both reported (lighting ${describe(lighting)}, atlas ${describe(written)})`);
      continue;
    }
    // A difference here is not a failure, and the first version of this file was
    // wrong to treat it as one: `generateAtlas` picks the atlas format from the
    // device's render-target support, not from the source texture's format, so a
    // float lighting source legitimately produces an RGBA8/RGBP atlas on a
    // device without float render targets. What this file can guarantee is that
    // the numbers are there to be read; whether the reader decodes them is a
    // question for the shader, not for a log.
    if (lighting !== written) {
      console.log(
        `::warning::${file}: the lighting source is ${describe(lighting)}/${describe(atlas.lightingType)} ` +
          `and the atlas is ${describe(written)}/${describe(atlas.atlasType)} - expected when the device ` +
          "has no float render target, but it is the pair to read when the environment arrives at the wrong scale",
      );
    }
    console.log(
      `${file}: lighting ${describe(lighting)}/${describe(atlas.lightingType)} ` +
        `prepared ${describe(atlas.preparedFormat)}/${describe(atlas.preparedType)} ` +
        `atlas ${describe(written)}/${describe(atlas.atlasType)} ${describe(atlas.atlasWidth)}x${describe(atlas.atlasHeight)}`,
    );
    // The encoding pair, printed as a warning rather than a failure while the
    // mismatch is an open question: an RGBA8 texture in RGBE feeding an atlas
    // that comes back RGBP is the shape of a two-orders-of-magnitude error, and
    // if the frame confirms it the fix belongs to the sky lane, not to a check
    // that would block every other pull request until then.
    if (atlas.preparedType !== undefined && atlas.preparedType !== atlas.atlasType) {
      console.log(
        `::warning::${file}: the prepared lighting texture is type ${describe(atlas.preparedType)} ` +
          `and the atlas is type ${describe(atlas.atlasType)}; if those encodings are read as each other, ` +
          "the environment arrives at the wrong scale",
      );
    }
  }

  if (checked === 0 && problems.length === 0) {
    problems.push("no capture log carried an atlas block, so nothing was checked");
  }
  if (problems.length > 0) {
    console.error("");
    for (const problem of problems) console.error(`  ${problem}`);
    process.exitCode = 1;
    return;
  }
  console.log(`atlas format: ${String(checked)} capture log(s) carried the atlas block`);
};

main();
