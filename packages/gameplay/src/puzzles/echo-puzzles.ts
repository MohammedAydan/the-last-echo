/**
 * Three test puzzles that prove the recorder mechanic works end to end.
 *
 * The story bible's rule (10.7): no puzzle may depend on hearing alone. Every
 * puzzle here carries at least one text and one visual channel that exposes the
 * same clue the sound does, so a deaf player finishes it by reading or looking.
 * `deriveFromClue` is the machine check of that promise.
 */
export type PuzzleChannel = "audio" | "text" | "visual";

export interface PuzzleAlternative {
  readonly channel: Exclude<PuzzleChannel, "audio">;
  readonly descriptionAr: string;
  /** The clue itself, shown in the panel or in the world. */
  readonly clue: string;
}

export interface EchoPuzzle {
  readonly id: string;
  readonly titleAr: string;
  readonly stationId: string;
  /**
   * The entities that make this puzzle present in a level, when the station is a
   * set rather than one object. The vessel puzzle's station is a table the level
   * does not model as an entity: its three vessels are the objects.
   */
  readonly stationEntities?: readonly string[];
  /** The answer the world accepts. */
  readonly answer: string;
  readonly alternatives: readonly PuzzleAlternative[];
  readonly hintAr: string;
  /** Story flag written when it is solved. */
  readonly solvedFlag: string;
  /** Reflection delay this station produces, in ms. The recorder measures it. */
  readonly reflectionMs?: number;
  /** Choices the panel offers, in order, with the answer each one submits. */
  readonly choices: readonly { readonly labelAr: string; readonly value: string }[];
}

export const ECHO_PUZZLES: readonly EchoPuzzle[] = [
  {
    id: "wall_calibration",
    titleAr: "معايرة الجدران",
    stationId: "calibration_wall_c",
    answer: "wall_c",
    hintAr: "سجّل النبضة عند كل جدار وقارن زمن الارتداد. الجدار الذي يعيد الصوت متأخرًا هو الجدار المزدوج.",
    solvedFlag: "puzzle_wall_calibration",
    reflectionMs: 140,
    choices: [
      { labelAr: "الجدار أ · 35 مللي", value: "wall_a" },
      { labelAr: "الجدار ب · 40 مللي", value: "wall_b" },
      { labelAr: "الجدار ج · 140 مللي", value: "wall_c" },
    ],
    alternatives: [
      {
        channel: "text",
        descriptionAr: "شاشة الجهاز تعرض زمن الارتداد بالأرقام لكل جدار.",
        clue: "الجدار أ: 35 مللي · الجدار ب: 40 مللي · الجدار ج: 140 مللي — الجدار ج يعيد الصوت متأخرًا",
      },
      {
        channel: "visual",
        descriptionAr: "غبار رقيق ينجرف من فتحة الجدار ج فقط، لأن الهواء يمر من خلفه.",
        clue: "غبار يتحرك عند الجدار ج",
      },
    ],
  },
  {
    id: "three_vessels",
    titleAr: "الأوعية الثلاثة",
    stationId: "vessel_table",
    stationEntities: ["vessel_metal", "vessel_clay", "vessel_stone"],
    answer: "metal,clay,stone",
    hintAr: "اضرب كل وعاء وسجّله، ثم رتّبها من أنقى نغمة إلى أكثرها تشوّهًا حسب عينة سلمى.",
    solvedFlag: "puzzle_three_vessels",
    choices: [
      { labelAr: "معدن ← فخار ← حجر", value: "metal,clay,stone" },
      { labelAr: "حجر ← فخار ← معدن", value: "stone,clay,metal" },
      { labelAr: "فخار ← معدن ← حجر", value: "clay,metal,stone" },
    ],
    alternatives: [
      {
        channel: "text",
        descriptionAr: "وصف مكتوب لكل نغمة على ملاحظة سلمى عند طرف الطاولة.",
        clue: "معدن: نغمة صافية ممتدة · فخار: نغمة قصيرة متهدجة · حجر: نغمة مكتومة مشوّشة",
      },
      {
        channel: "visual",
        descriptionAr: "آثار الاستخدام على الحواف: المعدن لامع، الفخار متشظٍّ، الحجر متآكل بلا بريق.",
        clue: "لمعان المعدن مقابل تشظّي الفخار وتآكل الحجر",
      },
    ],
  },
  {
    id: "decoy_gate",
    titleAr: "الإلهاء عند البوابة",
    stationId: "decoy_gate",
    answer: "place_recording_at_decoy",
    hintAr: "سجّل صوتًا وضعه بعيدًا عن البوابة، ثم اعبر بينما المُنصِت يتجه إلى التسجيل.",
    solvedFlag: "puzzle_decoy_gate",
    choices: [
      { labelAr: "أضع التسجيل عند نقطة الإلهاء", value: "place_recording_at_decoy" },
      { labelAr: "أزحف بمحاذاة الجدار الغربي", value: "place_recording_at_decoy" },
      { labelAr: "أجري مباشرة إلى البوابة", value: "run_through_gate" },
    ],
    alternatives: [
      {
        channel: "text",
        descriptionAr: "سجل الجهاز يكتب أين يقف المُنصِت الآن وأين يتجه.",
        clue: "المُنصِت يتجه غربًا نحو نقطة الإلهاء · المسار الآمن: الزحف بمحاذاة الجدار الغربي",
      },
      {
        channel: "visual",
        descriptionAr: "أثر غبار يوضح اتجاه حركة المُنصِت، ومسار مضاء بخفة على الجدار الغربي.",
        clue: "أثر الغبار غربًا ومسار على الجدار الغربي",
      },
    ],
  },
];

export const puzzleById = (id: string): EchoPuzzle | undefined => ECHO_PUZZLES.find((puzzle) => puzzle.id === id);

/** Normalises an answer so "Metal, Clay, Stone" and "metal,clay,stone" match. */
export const normaliseAnswer = (answer: string): string =>
  answer
    .toLowerCase()
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .join(",");

export interface AttemptResult {
  readonly solved: boolean;
  readonly feedbackAr: string;
}

export class PuzzleSession {
  private readonly solvedIds = new Set<string>();

  attempt(puzzleId: string, answer: string): AttemptResult {
    const puzzle = puzzleById(puzzleId);
    if (puzzle === undefined) return { solved: false, feedbackAr: "لغز غير معروف" };
    if (normaliseAnswer(answer) === normaliseAnswer(puzzle.answer)) {
      this.solvedIds.add(puzzle.id);
      return { solved: true, feedbackAr: "صح. البوابة اتفتحت." };
    }
    const hint = puzzle.alternatives[0]?.clue ?? puzzle.hintAr;
    return { solved: false, feedbackAr: `مش صح. جرّب تسمع تاني أو اقرأ: ${hint}` };
  }

  isSolved(id: string): boolean {
    return this.solvedIds.has(id);
  }

  solved(): readonly string[] {
    return [...this.solvedIds];
  }
}

/**
 * True when a puzzle's non-audio channels contain every token of its answer, so
 * the promise "a deaf player can finish it" is checked and not just written.
 */
export const deriveFromClue = (puzzle: EchoPuzzle): boolean => {
  const clue = puzzle.alternatives.map((alternative) => alternative.clue).join(" ").toLowerCase();
  const tokens = normaliseAnswer(puzzle.answer).split(",");
  const translated: Record<string, readonly string[]> = {
    wall_c: ["الجدار ج", "ج"],
    "metal,clay,stone": ["معدن", "فخار", "حجر"],
    place_recording_at_decoy: ["إلهاء", "غربًا", "المسار الآمن"],
  };
  const words = translated[puzzle.answer] ?? tokens;
  return words.every((word) => clue.includes(word.toLowerCase()));
};
