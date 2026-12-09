import { describe, it, expect } from "vitest";
import { PLAYER_HELP_TOPICS, helpLineText, type PlayerHelpTopic } from "../player-help";
import { HELP_FILLER_WORDS, matchHelp, type HelpSaid } from "../help-match";
import { readSource } from "./source";

/**
 * ONE MATCHING RULE FOR BOTH HELP SEARCHES (row 11). Real questions a golfer types, each with the topic it must find,
 * worked against the player's real topics. The two searches do not call it yet (a later row); this pins the rule.
 */
const read = (t: PlayerHelpTopic) => ({ question: t.question, body: t.steps.map(helpLineText).join(" ") });
// The pairs the player's Help already treats as one (and the one-way row #1622 adds for the guide).
const SAID: readonly HelpSaid[] = [
  { said: "offline", means: "no signal" },
  { said: "no signal", means: "offline" },
  { said: "tee off", means: "tee time" },
  { said: "pull out", means: "withdraw" },
  { said: "scorecard", means: "card" },
  { said: "wrong score", means: "wrong" },
  { said: "rain", means: "suspended" },
];
const ids = (q: string, said: readonly HelpSaid[] = SAID) =>
  matchHelp(PLAYER_HELP_TOPICS, q, read, said).map((t) => t.id);

describe("a question as a golfer says it finds the topic", () => {
  it.each([
    ["how do I withdraw scores", "withdraw"],
    ["how do i withdraw", "withdraw"],
    ["I can't play, how do I pull out", "withdraw"],
    ["how do I flag a card", "wrong"],
    ["where is my tee time", "tee-time"],
    ["what time do I tee off", "tee-time"],
    ["how many strokes do I get with my handicap", "strokes"],
    ["where is my scorecard", "card"],
  ])("%s -> %s first", (q, first) => {
    expect(ids(q)[0]).toBe(first);
  });

  it("no signal finds the topics that say it (the card and the sent marks both do)", () => {
    expect(ids("what if I have no signal").slice(0, 3)).toContain("sent");
    expect(ids("is the course offline").slice(0, 3)).toContain("sent");
  });

  it("the old rule's miss: a word the topic lacks no longer empties the list", () => {
    // Every-word matching returned [] here, because no topic says both "withdraw" and "scores".
    const every = (q: string) =>
      PLAYER_HELP_TOPICS.filter((t) => {
        const hay = `${t.question} ${t.steps.join(" ")}`.toLowerCase();
        return q.split(" ").every((w) => hay.includes(w));
      });
    expect(every("withdraw scores")).toHaveLength(0);
    expect(ids("withdraw scores")).toContain("withdraw");
  });

  it("a topic holding every word ranks above one holding some", () => {
    expect(ids("tee time")[0]).toBe("tee-time");
  });

  it("a hit found only through a synonym row ranks below one on the query's own words", () => {
    const topics = [
      { question: "Other thing", body: "talks about the waitlist" },
      { question: "The waiting list", body: "how it works" },
    ];
    const r = (t: (typeof topics)[number]) => t;
    const out = matchHelp(topics, "waiting list", r, [{ said: "waiting list", means: "waitlist" }]);
    expect(out[0].question).toBe("The waiting list");
    expect(out).toHaveLength(2);
  });
});

describe("what returns nothing", () => {
  it("a nonsense query", () => {
    expect(ids("zzqx plorb wumble")).toEqual([]);
  });
  it("a query of only filler words", () => {
    expect(ids("how do I")).toEqual([]);
    expect(ids("where is the")).toEqual([]);
  });
  it("under two characters, and empty", () => {
    expect(ids("a")).toEqual([]);
    expect(ids("   ")).toEqual([]);
  });
  it("a word is found where a word starts, not inside another", () => {
    const topics = [{ question: "Withdrawals", body: "leaving the field" }];
    expect(matchHelp(topics, "draw", (t) => t, [])).toEqual([]);
  });
});

describe("the rule is whole", () => {
  it("the filler list never swallows a golf word", () => {
    for (const w of ["withdraw", "score", "card", "tee", "time", "play", "no", "not", "signal", "handicap", "flag"]) {
      expect(HELP_FILLER_WORDS.has(w)).toBe(false);
    }
  });
  it("is a pure file: no database, no clock", () => {
    const src = readSource("src/lib/help-match.ts");
    expect(src).not.toMatch(/prisma|new Date|Date\.now/);
  });
});
