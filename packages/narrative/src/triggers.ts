/**
 * Registered story triggers. A level manifest may only name triggers that exist
 * here (plan section 5.4). Effects are story-flag events, so narrative state has
 * exactly one write path.
 */
import type { StoryEvent, StoryTriggerId } from "@echo/shared-contracts";

export interface StoryTriggerDefinition {
  readonly id: StoryTriggerId;
  /** Where and why it fires, in the words of the story bible. */
  readonly summaryAr: string;
  readonly effects: readonly StoryEvent[];
}

export const STORY_TRIGGERS: readonly StoryTriggerDefinition[] = [
  {
    id: "prologue_tape_played" as StoryTriggerId,
    summaryAr: "تشغيل شريط REC-000 في شقة آدم: أول دليل على صوت الأب.",
    effects: [{ type: "evidence_mahmoud.add", amount: 1 }],
  },
  {
    id: "prologue_box_opened" as StoryTriggerId,
    summaryAr: "فتح الصندوق الذي أرسلته سلمى (جهاز التسجيل وبطاقة الذاكرة).",
    effects: [{ type: "trust_salma.add", amount: 1 }],
  },
  {
    id: "giza_arrival" as StoryTriggerId,
    summaryAr: "وصول آدم إلى منطقة المسح في الجيزة ولقاء هالة وزياد.",
    effects: [],
  },
  {
    id: "first_echo_test" as StoryTriggerId,
    summaryAr: "أول اختبار للجدار ذي الانعكاس المتأخر في غرفة الأجهزة.",
    effects: [{ type: "evidence_mahmoud.add", amount: 1 }],
  },
];

const TRIGGER_INDEX: ReadonlyMap<string, StoryTriggerDefinition> = new Map(
  STORY_TRIGGERS.map((trigger) => [trigger.id as string, trigger]),
);

export const knownStoryTriggerIds: ReadonlySet<string> = new Set(TRIGGER_INDEX.keys());

export const getStoryTrigger = (id: string): StoryTriggerDefinition | undefined => TRIGGER_INDEX.get(id);
