/**
 * Story flags and ending resolution.
 *
 * The variable table and the ending conditions are fixed by
 * docs/STORY_BIBLE.md section 10.8 ("the following variables are the source of
 * truth for narrative state"). Nothing else may add hidden narrative variables.
 */
import { err, issue, ok, type ContractIssue, type Result } from "./result.js";

export const STORY_FLAG_IDS = [
  "trust_salma",
  "evidence_mahmoud",
  "echo_responses",
  "helped_ziad",
  "helped_hala",
  "archive_kept",
  "final_pulse",
] as const;

export type StoryFlagId = (typeof STORY_FLAG_IDS)[number];

export type FinalPulse = "close" | "preserve" | "open";

export const TRUST_SALMA_MAX = 3;
export const EVIDENCE_MAHMOUD_MAX = 4;

export interface StoryState {
  /** 0-3. Found her notes, trusted her warnings, did not ignore her. */
  readonly trust_salma: number;
  /** 0-4. Father's core tapes collected. */
  readonly evidence_mahmoud: number;
  /** How many times the player answered or followed a copied voice. */
  readonly echo_responses: number;
  readonly helped_ziad: boolean;
  readonly helped_hala: boolean;
  readonly archive_kept: boolean;
  readonly final_pulse: FinalPulse | null;
}

export const createInitialStoryState = (): StoryState => ({
  trust_salma: 0,
  evidence_mahmoud: 0,
  echo_responses: 0,
  helped_ziad: false,
  helped_hala: false,
  archive_kept: false,
  final_pulse: null,
});

export type StoryEvent =
  | { readonly type: "trust_salma.add"; readonly amount: number }
  | { readonly type: "evidence_mahmoud.add"; readonly amount: number }
  | { readonly type: "echo.responded" }
  | { readonly type: "helped_ziad.set"; readonly value: boolean }
  | { readonly type: "helped_hala.set"; readonly value: boolean }
  | { readonly type: "archive_kept.set"; readonly value: boolean }
  | { readonly type: "final_pulse.set"; readonly value: FinalPulse };

const bounded = (
  current: number,
  delta: number,
  min: number,
  max: number,
  flag: string,
): Result<number, ContractIssue> => {
  if (!Number.isInteger(delta)) {
    return err(issue(flag, "flag.non_integer_delta", `${flag} changes by whole steps, received ${delta}`));
  }
  const next = current + delta;
  if (next < min || next > max) {
    return err(issue(flag, "flag.out_of_range", `${flag} would become ${next}, outside ${min}..${max}`));
  }
  return ok(next);
};

/**
 * Pure reducer. Returns a new state or the first contract violation; a rejected
 * event never leaves a half-applied state behind.
 */
export const applyStoryEvent = (state: StoryState, event: StoryEvent): Result<StoryState, ContractIssue> => {
  switch (event.type) {
    case "trust_salma.add": {
      const next = bounded(state.trust_salma, event.amount, 0, TRUST_SALMA_MAX, "trust_salma");
      return next.ok ? ok({ ...state, trust_salma: next.value }) : next;
    }
    case "evidence_mahmoud.add": {
      const next = bounded(state.evidence_mahmoud, event.amount, 0, EVIDENCE_MAHMOUD_MAX, "evidence_mahmoud");
      return next.ok ? ok({ ...state, evidence_mahmoud: next.value }) : next;
    }
    case "echo.responded": {
      const next = bounded(state.echo_responses, 1, 0, Number.MAX_SAFE_INTEGER, "echo_responses");
      return next.ok ? ok({ ...state, echo_responses: next.value }) : next;
    }
    case "helped_ziad.set":
      return ok({ ...state, helped_ziad: event.value });
    case "helped_hala.set":
      return ok({ ...state, helped_hala: event.value });
    case "archive_kept.set":
      return ok({ ...state, archive_kept: event.value });
    case "final_pulse.set":
      return ok({ ...state, final_pulse: event.value });
  }
};

export const ENDING_IDS = ["A_SILENCE", "B_RETENTION", "C_ECHO"] as const;
export type EndingId = (typeof ENDING_IDS)[number];

/**
 * Ending precedence from docs/STORY_BIBLE.md section 10.8:
 *   C "الصدى"     - the final pulse was opened, whatever else is true.
 *   B "الاحتفاظ"  - the pulse was preserved, or the partial-archive path was kept.
 *   A "الصمت"     - the pulse was closed and nothing was kept.
 * A missing pulse is an incomplete story, not an ending.
 */
export const resolveEnding = (state: StoryState): Result<EndingId, ContractIssue> => {
  if (state.final_pulse === null) {
    return err(issue("final_pulse", "ending.pulse_unset", "final_pulse must be chosen before an ending can resolve"));
  }
  if (state.final_pulse === "open") return ok("C_ECHO");
  if (state.final_pulse === "preserve" || state.archive_kept) return ok("B_RETENTION");
  return ok("A_SILENCE");
};
