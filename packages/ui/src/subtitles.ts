/**
 * Subtitle model (plan section 6.7). Arabic is the primary language and is
 * right-to-left; the model states that explicitly so renderers cannot guess.
 */
import type { DialogueLine, SpeakerId } from "@echo/shared-contracts";

export interface SubtitleCue {
  readonly lineId: string;
  readonly speaker: SpeakerId;
  readonly text: string;
  readonly direction: "rtl" | "ltr";
  readonly startMs: number;
  readonly endMs: number;
}

const SPEAKER_LABELS_AR: Readonly<Record<SpeakerId, string>> = {
  adam: "آدم",
  salma: "سلمى",
  hala: "هالة",
  ziad: "زياد",
  fareed: "فريد",
  mahmoud: "محمود",
  mona: "منى",
  archive_copy: "",
  station_announcement: "",
};

export const speakerLabelAr = (speaker: SpeakerId): string => SPEAKER_LABELS_AR[speaker];

/**
 * Builds the cue list for one dialogue document. Timing comes from the planned
 * duration until voice assets exist; the loader refuses a line with neither.
 */
export const buildSubtitleCues = (lines: readonly DialogueLine[], startAtMs = 0): readonly SubtitleCue[] => {
  let cursor = startAtMs;
  return lines.map((line) => {
    const duration = line.durationMs ?? Math.max(1200, line.subtitleAr.length * 55);
    const cue: SubtitleCue = {
      lineId: line.lineId,
      speaker: line.speakerId,
      text: line.subtitleAr,
      direction: "rtl",
      startMs: cursor,
      endMs: cursor + duration,
    };
    cursor += duration;
    return cue;
  });
};
