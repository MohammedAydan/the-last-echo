import { describe, expect, it } from "vitest";
import { validateDialogueDocument } from "@echo/narrative";
import { clone, readJson } from "../helpers/repo.js";

const prologue = (): Record<string, unknown> =>
  clone(readJson<Record<string, unknown>>("levels/prologue/DLG_PROLOGUE_RECORDER.dialogue.json"));

const issuesFor = (mutate: (doc: Record<string, unknown>) => void) => {
  const doc = prologue();
  mutate(doc);
  const result = validateDialogueDocument(doc);
  return result.ok ? [] : result.error;
};

describe("dialogue contract", () => {
  it("accepts the prologue recording (REC-000)", () => {
    const result = validateDialogueDocument(prologue());
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.recordingId).toBe("REC-000");
      expect(result.value.lines).toHaveLength(3);
      expect(result.value.lines[2]?.source).toBe("echo");
    }
  });

  it("requires a subtitle for every line", () => {
    const issues = issuesFor((doc) => {
      const lines = doc["lines"] as Record<string, unknown>[];
      delete lines[0]!["subtitleAr"];
    });
    expect(issues[0]).toMatchObject({ path: "lines[0].subtitleAr", code: "schema.required" });
  });

  it("rejects a duplicate line id", () => {
    const issues = issuesFor((doc) => {
      const lines = doc["lines"] as Record<string, unknown>[];
      lines[1]!["lineId"] = lines[0]!["lineId"];
    });
    expect(issues[0]).toMatchObject({ path: "lines[1].lineId", code: "dialogue.duplicate_line" });
  });

  it("rejects a condition on a flag that does not exist", () => {
    const issues = issuesFor((doc) => {
      const lines = doc["lines"] as Record<string, unknown>[];
      lines[0]!["conditions"] = [{ flag: "invented_flag", op: "gte", value: 1 }];
    });
    expect(issues[0]).toMatchObject({ path: "lines[0].conditions[0].flag", code: "dialogue.unknown_flag" });
  });

  it("rejects an echo take from the station announcement", () => {
    const issues = issuesFor((doc) => {
      const lines = doc["lines"] as Record<string, unknown>[];
      lines[0]!["speakerId"] = "station_announcement";
      lines[0]!["source"] = "echo";
    });
    expect(issues[0]).toMatchObject({ code: "dialogue.echo_speaker" });
  });

  it("rejects an unknown speaker", () => {
    const issues = issuesFor((doc) => {
      const lines = doc["lines"] as Record<string, unknown>[];
      lines[0]!["speakerId"] = "stranger";
    });
    expect(issues[0]).toMatchObject({ path: "lines[0].speakerId", code: "schema.enum" });
  });
});
