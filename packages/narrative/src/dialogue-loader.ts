/**
 * Dialogue documents: schema validation plus the semantic rules the schema
 * cannot express (unique line IDs, conditions on flags that exist).
 */
import {
  STORY_FLAG_IDS,
  err,
  issue,
  ok,
  type ContractIssue,
  type DialogueDocument,
  type Result,
} from "@echo/shared-contracts";
import { validateAgainstSchema } from "@echo/level-loader";

const KNOWN_FLAGS: ReadonlySet<string> = new Set(STORY_FLAG_IDS);

export const checkDialogueSemantics = (doc: DialogueDocument): readonly ContractIssue[] => {
  const problems: ContractIssue[] = [];
  const seen = new Set<string>();

  doc.lines.forEach((line, index) => {
    if (seen.has(line.lineId)) {
      problems.push(issue(`lines[${index}].lineId`, "dialogue.duplicate_line", `line id "${line.lineId}" is used more than once`));
    }
    seen.add(line.lineId);

    for (const [conditionIndex, condition] of (line.conditions ?? []).entries()) {
      if (!KNOWN_FLAGS.has(condition.flag)) {
        problems.push(
          issue(
            `lines[${index}].conditions[${conditionIndex}].flag`,
            "dialogue.unknown_flag",
            `condition flag "${condition.flag}" is not a story flag (docs/STORY_BIBLE.md 10.8)`,
          ),
        );
      }
    }

    if (line.source === "echo" && line.speakerId === "station_announcement") {
      problems.push(
        issue(`lines[${index}].source`, "dialogue.echo_speaker", "station announcements are recorded, never Archive copies"),
      );
    }
  });

  return problems;
};

export const validateDialogueDocument = (raw: unknown): Result<DialogueDocument, readonly ContractIssue[]> => {
  const schemaIssues = validateAgainstSchema("dialogue", raw);
  if (schemaIssues.length > 0) return err(schemaIssues);
  const doc = raw as DialogueDocument;
  const semanticIssues = checkDialogueSemantics(doc);
  if (semanticIssues.length > 0) return err(semanticIssues);
  return ok(doc);
};
