/**
 * Vets incoming audio before it enters the repository.
 *
 * The repository is public, so the licence must allow redistribution, the file
 * must be the format the runtime decodes, and a loop must actually loop. This
 * is the gate the search agent's files go through: nothing is copied into
 * assets/ until it passes here.
 *
 * Run: pnpm audio:vet --dir <folder> [--csv <file>]
 */
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { basename, join, resolve } from "node:path";

const ALLOWED_LICENCES = ["CC0", "CC0 1.0", "CC-BY-4.0", "CC BY 4.0", "CC-BY 4.0", "CC BY 3.0", "CC-BY-3.0", "CC-BY 3.0"];
/** A loop seam above this is audible as a click at the wrap point. */
const SEAM_LIMIT = 0.08;

interface WavInfo {
  readonly sampleRate: number;
  readonly channels: number;
  readonly bitsPerSample: number;
  readonly seconds: number;
  readonly peak: number;
  readonly rms: number;
  readonly seamDelta: number;
  readonly headTail: string;
}

const readWav = (path: string): WavInfo | null => {
  const buffer = readFileSync(path);
  if (buffer.length < 44 || buffer.toString("ascii", 0, 4) !== "RIFF") return null;
  let offset = 12;
  let sampleRate = 0;
  let channels = 0;
  let bits = 0;
  let dataOffset = -1;
  let dataLength = 0;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString("ascii", offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    if (id === "fmt ") {
      channels = buffer.readUInt16LE(offset + 10);
      sampleRate = buffer.readUInt32LE(offset + 12);
      bits = buffer.readUInt16LE(offset + 22);
    } else if (id === "data") {
      dataOffset = offset + 8;
      dataLength = Math.min(size, buffer.length - dataOffset);
      break;
    }
    offset += 8 + size + (size % 2);
  }
  if (dataOffset < 0 || channels === 0 || sampleRate === 0) return null;

  const frames = Math.floor(dataLength / (channels * (bits / 8)));
  let peak = 0;
  let sum = 0;
  let first = 0;
  let last = 0;
  for (let frame = 0; frame < frames; frame += 1) {
    let frameMax = 0;
    for (let channel = 0; channel < channels; channel += 1) {
      const index = dataOffset + (frame * channels + channel) * 2;
      const sample = buffer.readInt16LE(index) / 32768;
      const magnitude = Math.abs(sample);
      if (magnitude > frameMax) frameMax = magnitude;
      sum += sample * sample;
    }
    if (frame === 0) first = frameMax;
    last = frameMax;
    if (frameMax > peak) peak = frameMax;
  }
  const seconds = frames / sampleRate;
  return {
    sampleRate,
    channels,
    bitsPerSample: bits,
    seconds,
    peak,
    rms: Math.sqrt(sum / Math.max(1, frames * channels)),
    seamDelta: Math.abs(last - first),
    headTail: `${first.toFixed(3)}→${last.toFixed(3)}`,
  };
};

/** Minimal CSV reader, matching the licence file's quoting. */
const parseCsv = (text: string): string[][] => {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] as string;
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else quoted = false;
      } else field += char;
      continue;
    }
    if (char === '"') quoted = true;
    else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      row.push(field);
      field = "";
      if (row.some((cell) => cell.trim().length > 0)) rows.push(row);
      row = [];
    } else if (char !== "\r") field += char;
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell.trim().length > 0)) rows.push(row);
  }
  return rows;
};

const argument = (name: string): string | undefined => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
};

const main = (): void => {
  const dir = resolve(argument("dir") ?? ".");
  const csvPath = argument("csv") ?? join(dir, readdirSync(dir).find((name) => name.endsWith(".csv")) ?? "");
  if (!existsSync(csvPath)) {
    console.error(`no licence CSV in ${dir}`);
    process.exitCode = 1;
    return;
  }
  const rows = parseCsv(readFileSync(csvPath, "utf8"));
  const header = rows[0] ?? [];
  const column = (name: string): number => header.indexOf(name);
  const problems: string[] = [];
  const report: Record<string, unknown>[] = [];

  for (const row of rows.slice(1)) {
    const cell = (name: string): string => row[column(name)] ?? "";
    const file = join(dir, cell("filename"));
    const licence = cell("license_name");
    const proof = cell("proof_file");
    const sourceUrl = cell("source_url");

    if (!existsSync(file)) {
      problems.push(`${cell("filename")}: file missing`);
      continue;
    }
    const info = readWav(file);
    if (info === null) {
      problems.push(`${cell("filename")}: not a readable WAV`);
      continue;
    }
    if (!ALLOWED_LICENCES.includes(licence)) problems.push(`${cell("filename")}: licence "${licence}" is not on the allow list`);
    if (!sourceUrl.startsWith("https://")) problems.push(`${cell("filename")}: source URL is not https`);
    const proofName = basename(proof);
    if (!existsSync(join(dir, "proofs", proofName)) && !existsSync(join(dir, proofName))) {
      problems.push(`${cell("filename")}: proof page ${proofName} missing`);
    }
    if (info.sampleRate !== 32000) problems.push(`${cell("filename")}: ${info.sampleRate} Hz, the runtime set is 32 kHz`);
    if (info.channels !== 1) problems.push(`${cell("filename")}: ${info.channels} channels, the runtime set is mono`);
    if (info.peak < 0.05) problems.push(`${cell("filename")}: peak ${info.peak.toFixed(3)} is near silence`);
    if (info.seconds < 0.05) problems.push(`${cell("filename")}: only ${info.seconds.toFixed(2)} s long`);
    const isLoop = /loop/i.test(cell("modifications")) || info.seconds > 4;
    if (isLoop && info.seamDelta > SEAM_LIMIT) {
      problems.push(`${cell("filename")}: loop seam jumps ${info.seamDelta.toFixed(3)} (${info.headTail})`);
    }

    report.push({
      file: cell("filename"),
      assetId: cell("asset_id"),
      licence,
      seconds: Number(info.seconds.toFixed(2)),
      channels: info.channels,
      sampleRate: info.sampleRate,
      peak: Number(info.peak.toFixed(3)),
      rms: Number(info.rms.toFixed(3)),
      loopSeam: Number(info.seamDelta.toFixed(3)),
    });
  }

  console.log(JSON.stringify({ dir, files: report.length, report, problems }, null, 2));
  if (problems.length > 0) {
    for (const problem of problems) console.error(`FAIL ${problem}`);
    process.exitCode = 1;
  }
};

main();
