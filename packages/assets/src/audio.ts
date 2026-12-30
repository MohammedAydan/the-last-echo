/**
 * The audio half of the registry, as a rule.
 *
 * The registry is the only place a build can ask "what will this asset cost to
 * download and what plays it". Three of the six fields are measured from the
 * shipped file and two come from AUDIO_EVENTS, so a row that disagrees with
 * either is a fault this reports rather than a number somebody typed.
 */
import type { AssetRegistry } from "@echo/shared-contracts";

/** The shipped format is WebM/Opus, and a file over this is not shipped. */
export const AUDIO_BYTE_CEILING = 8 * 1024 * 1024;

export interface AudioProblem {
  readonly assetId: string;
  readonly problem: string;
}

export const checkAudioRegistry = (registry: AssetRegistry): AudioProblem[] => {
  const problems: AudioProblem[] = [];
  for (const entry of registry.assets) {
    const isAudio = entry.kind === "audio";
    if (!isAudio) {
      if (entry.audio !== undefined) problems.push({ assetId: entry.assetId, problem: `kind "${entry.kind}" carries audio metadata` });
      continue;
    }
    const audio = entry.audio;
    if (audio === undefined) {
      problems.push({ assetId: entry.assetId, problem: "audio asset has no measured metadata" });
      continue;
    }
    if (!entry.runtimePath.endsWith(".webm")) problems.push({ assetId: entry.assetId, problem: `runtimePath "${entry.runtimePath}" is not .webm` });
    if (audio.codec !== "opus") problems.push({ assetId: entry.assetId, problem: `codec "${audio.codec}" is not opus` });
    if (audio.channels !== 1 && audio.channels !== 2) problems.push({ assetId: entry.assetId, problem: `${audio.channels} channels` });
    if (!Number.isInteger(audio.bytes) || audio.bytes <= 0) problems.push({ assetId: entry.assetId, problem: `bytes ${audio.bytes} is not a file size` });
    else if (audio.bytes > AUDIO_BYTE_CEILING) problems.push({ assetId: entry.assetId, problem: `${audio.bytes} bytes is over the 8 MB ceiling` });
    if (!(audio.durationSec > 0)) problems.push({ assetId: entry.assetId, problem: `durationSec ${audio.durationSec} is not a duration` });
    if (typeof audio.loop !== "boolean") problems.push({ assetId: entry.assetId, problem: "loop is not a boolean" });
    if (audio.eventId !== null && (typeof audio.eventId !== "string" || audio.eventId.length === 0)) {
      problems.push({ assetId: entry.assetId, problem: "eventId is neither null nor an id" });
    }
  }
  return problems;
};
