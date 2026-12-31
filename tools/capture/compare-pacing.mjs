#!/usr/bin/env node
/**
 * Compare two cost logs by shape, not by absolute milliseconds.
 *
 * The machine that can render this scene at speed is not a machine we have: CI
 * and every sandbox here draw it with a software rasteriser, where a frame takes
 * seconds and a twenty-millisecond stall is a rounding error. Absolute frame
 * times from those runs say nothing about a player's machine, so this prints the
 * ratios that survive the renderer - how far the tail sits above the median, how
 * many frames crossed a multiple of it, and what was running in them - and it
 * refuses to invent a figure a file does not carry.
 *
 * Usage: node tools/capture/compare-pacing.mjs before.jsonl after.jsonl
 */
import { readFileSync } from "node:fs";

const read = (path) => {
  const rows = readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line));
  return rows;
};

const percentile = (values, p) => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[rank];
};

const round = (value) => (value === null ? null : Math.round(value * 10) / 10);

const shape = (rows) => {
  // The first row measures the gap from before the probe started; it is not a
  // frame the scene drew, so it is dropped rather than counted as a fast one.
  const measured = rows.slice(1);
  const times = measured.map((row) => row.frameTimeMs);
  const p50 = percentile(times, 50);
  const over = (limit) => times.filter((value) => value > limit).length;
  const has = (field) => measured.some((row) => row[field] !== undefined && row[field] !== null);
  const rises = (field) => {
    let events = 0;
    let previous = null;
    for (const row of measured) {
      const value = row[field] ?? null;
      if (value === null) continue;
      if (previous !== null && value > previous) events += 1;
      previous = value;
    }
    return events;
  };
  const rebuiltFrames = has("clipmapRebuilds")
    ? measured.filter((row, index) => index > 0
      && row.clipmapRebuilds !== null && (measured[index - 1].clipmapRebuilds ?? null) !== null
      && row.clipmapRebuilds > measured[index - 1].clipmapRebuilds).length
    : null;
  // The switch count, not the tier histogram: the histogram also moves when a
  // tier asset finishes loading, and counting that as a switch attributes a load
  // to the switch and sends the next fix at the wrong code.
  const switchedFrames = has("tierSwitches")
    ? measured.filter((row, index) => index > 0
      && row.tierSwitches !== null && (measured[index - 1].tierSwitches ?? null) !== null
      && row.tierSwitches > measured[index - 1].tierSwitches).length
    : null;
  return {
    frames: measured.length,
    walk: measured.at(-1)?.walk ?? null,
    p50,
    p95: percentile(times, 95),
    p99: percentile(times, 99),
    max: times.length === 0 ? null : Math.max(...times),
    overMedian2: p50 === null ? null : times.filter((value) => value > p50 * 2).length,
    over16: over(16.7),
    over33: over(33.3),
    over50: over(50),
    rebuiltFrames,
    switchedFrames,
    programsCreated: has("programs") ? rises("programs") : null,
    uploadFrames: has("uploadedTextures") ? rises("uploadedTextures") : null,
  };
};

const cell = (value) => {
  if (value === null || value === undefined) return "n/a";
  if (typeof value === "number") return String(round(value));
  return String(value);
};

const ratio = (a, b) => (a === null || b === null || b === 0 ? null : a / b);

const [beforePath, afterPath] = process.argv.slice(2);
if (beforePath === undefined || afterPath === undefined) {
  console.error("usage: node tools/capture/compare-pacing.mjs before.jsonl after.jsonl");
  process.exit(2);
}

const before = shape(read(beforePath));
const after = shape(read(afterPath));

const rows = [
  ["frames", before.frames, after.frames],
  ["walking", before.walk, after.walk],
  ["p50 ms", before.p50, after.p50],
  ["p95 ms", before.p95, after.p95],
  ["p99 ms", before.p99, after.p99],
  ["max ms", before.max, after.max],
  ["p99 / p50", ratio(before.p99, before.p50), ratio(after.p99, after.p50)],
  ["max / p50", ratio(before.max, before.p50), ratio(after.max, after.p50)],
  ["frames over 2x median", before.overMedian2, after.overMedian2],
  ["frames over 16.7 ms", before.over16, after.over16],
  ["frames over 33.3 ms", before.over33, after.over33],
  ["frames over 50 ms", before.over50, after.over50],
  ["frames with a clipmap rebuild", before.rebuiltFrames, after.rebuiltFrames],
  ["frames with a tier switch", before.switchedFrames, after.switchedFrames],
  ["shader programs created", before.programsCreated, after.programsCreated],
  ["frames with a texture upload", before.uploadFrames, after.uploadFrames],
];

const width = Math.max(...rows.map(([label]) => label.length));
console.log(`${"".padEnd(width)}  ${"before".padStart(12)}  ${"after".padStart(12)}`);
for (const [label, a, b] of rows) {
  console.log(`${label.padEnd(width)}  ${cell(a).padStart(12)}  ${cell(b).padStart(12)}`);
}

// The one line worth quoting, and it is a count, not a duration: a spike is a
// frame, and the number of frames that spiked is the same whatever draws them.
const spikes = (state) => (state.overMedian2 === null ? null : state.overMedian2);
if (spikes(before) !== null && spikes(after) !== null) {
  const direction = spikes(after) < spikes(before) ? "down" : spikes(after) > spikes(before) ? "up" : "unchanged";
  console.log(`\nspikes (>2x median): ${spikes(before)} before, ${spikes(after)} after - ${direction} over ${before.frames} and ${after.frames} frames`);
} else {
  console.log("\nspikes: not comparable - one file predates the per-frame fields");
}
if (after.walk !== true) {
  console.log("warning: the after run does not say it was walking; a standing frame cannot show a walking hitch");
}
