import { describe, it, expect } from "vitest";
import { PLAYER_HELP_TOPICS } from "../player-help";
import { answerHelp } from "../player-help-search";

const first = (q: string) => answerHelp(PLAYER_HELP_TOPICS, q).hits[0]?.id;

describe("the player's Help search", () => {
  it('"tee time" puts the tee-time topic first', () => {
    expect(first("tee time")).toBe("tee-time");
  });

  it('"wrong score" puts the wrong-card topic first', () => {
    expect(first("wrong score")).toBe("wrong");
  });

  it("answers in the player's other words", () => {
    expect(answerHelp(PLAYER_HELP_TOPICS, "offline").hits.map((t) => t.id)).toContain("sent");
    expect(first("pull out")).toBe("withdraw");
  });

  it("nothing found says so; the full list is then offered", () => {
    const a = answerHelp(PLAYER_HELP_TOPICS, "zzqx-nothing");
    expect(a).toMatchObject({ asked: true, none: true });
    expect(a.hits).toEqual([]);
  });

  it("CONTROL: an empty box or one letter has not asked, so is not 'nothing found'", () => {
    for (const q of ["", " ", "t"]) expect(answerHelp(PLAYER_HELP_TOPICS, q)).toEqual({ asked: false, hits: [], none: false });
  });

  it("every topic is found by its own question", () => {
    for (const t of PLAYER_HELP_TOPICS) {
      expect(answerHelp(PLAYER_HELP_TOPICS, t.question.replace(/[?.,]/g, "")).hits.map((h) => h.id), t.question).toContain(t.id);
    }
  });
});
