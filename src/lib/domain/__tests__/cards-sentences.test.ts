import { describe, it, expect } from "vitest";
import { cardsSentences, roundCloseCheck, statusRequestOf, tournamentStatus, type CardsOfARound, type RoundFacts, type TournamentFacts } from "../tournament-status";
import { facts, launched, round as roundFacts } from "./tournament-facts-fixtures";

/**
 * THE SENTENCES ABOUT THE CARDS A CLOSE CLOSES OVER, held to the UX Writer's signed words of 28 Dec 2026 (section 1,
 * C1 to C4 and F1 to F11), each expectation typed from that paper and never built from the code's own pieces.
 *
 *   One, two or three cards are named, as the names arrive (A to Z); four or more are counted.
 *   A person is named once: the cost says "that player" or "those players".
 *   At Close the round is named in the cost; at Make results final every card sentence names its round.
 *   Make results final's string holds no question mark: its box's heading asks (the design's amendment A14).
 *   At Close the question is last (C14), and what may still be done with an unsigned card (C10 to C13) is said directly
 *   behind its card sentence (the design's amendment A15).
 */
const round = (o: Partial<CardsOfARound> = {}): CardsOfARound => ({ label: "Round 1", short: [], unsigned: [], staffApproves: false, ...o });
const times = (words: string, part: string) => words.split(part).length - 1;

describe("no card to name", () => {
  it("says nothing at either press, so a question with no card reads exactly as it did", () => {
    expect(cardsSentences([round()], "close")).toEqual({ facts: "", tail: "" });
    expect(cardsSentences([round(), round({ label: "Round 2" })], "final")).toEqual({ facts: "", tail: "" });
    expect(cardsSentences([], "final")).toEqual({ facts: "", tail: "" });
  });
});

describe("Close: a card with a hole with no score (C1 to C4)", () => {
  it("one", () => {
    expect(cardsSentences([round({ short: ["Cy Park"] })], "close")).toEqual({
      facts: "Cy Park’s card has a hole with no score, so that player will have no place in Round 1.",
      tail: "",
    });
  });

  it("two, and three", () => {
    expect(cardsSentences([round({ short: ["Bea Ode", "Cy Park"] })], "close").facts).toBe(
      "Bea Ode’s and Cy Park’s cards have holes with no score, so those players will have no place in Round 1.",
    );
    expect(cardsSentences([round({ short: ["Abe Hill", "Bea Ode", "Cy Park"] })], "close").facts).toBe(
      "Abe Hill’s, Bea Ode’s and Cy Park’s cards have holes with no score, so those players will have no place in Round 1.",
    );
  });

  it("four are counted, and nobody is named", () => {
    const said = cardsSentences([round({ short: ["Abe Hill", "Bea Ode", "Cy Park", "Di Roe"] })], "close").facts;
    expect(said).toBe("4 cards have holes with no score, so those players will have no place in Round 1.");
    expect(said).not.toMatch(/Abe|Bea|Cy|Di/);
  });

  it("the whole question: the fact, then the question, with nothing between (C1 then C14)", () => {
    const facts = { label: "Round 1", short: ["Cy Park"], unsigned: [], staffApproves: true, disputed: 0, played: true, halvedNines: 0, unfinishedMatches: { left: 0, total: 0 }, unwonContests: [], skinsShort: [], skinsNobodyScored: false as const, casual: false };
    expect(roundCloseCheck(facts)).toEqual({ ask: "Cy Park’s card has a hole with no score, so that player will have no place in Round 1. Close Round 1 anyway?" });
  });

  it("a week is named as a week", () => {
    expect(cardsSentences([round({ label: "Week 3", short: ["Cy Park"] })], "close").facts).toBe("Cy Park’s card has a hole with no score, so that player will have no place in Week 3.");
  });
});

describe("Close: short and unsigned together", () => {
  const both = { label: "Round 1", short: ["Cy Park"], unsigned: ["Abe Hill", "Bea Ode"], disputed: 0, played: true, halvedNines: 0, unfinishedMatches: { left: 0, total: 0 }, unwonContests: [], skinsShort: [], skinsNobodyScored: false as const, casual: false };

  it("the short card first, each person once, and a sentence of its own for each list", () => {
    const got = roundCloseCheck({ ...both, staffApproves: false });
    const said = got && "ask" in got ? got.ask : "";
    expect([times(said, "Cy Park"), times(said, "Abe Hill"), times(said, "Bea Ode")]).toEqual([1, 1, 1]);
    expect(said.indexOf("Cy Park")).toBeLessThan(said.indexOf("Abe Hill"));
    const sentences = said.split(/(?<=[.?])\s+/);
    expect(sentences.find((s) => s.includes("Cy Park")), "the short card shares a sentence with an unsigned one").not.toMatch(/Abe Hill|Bea Ode/);
    expect(times(said, "?"), "one question").toBe(1);
  });

  it("box A of the signed words, whole: C1, C6, C11, C14 (players sign)", () => {
    expect(roundCloseCheck({ ...both, staffApproves: false })).toEqual({
      ask: "Cy Park’s card has a hole with no score, so that player will have no place in Round 1. Abe Hill’s and Bea Ode’s cards aren’t signed yet and will count as they stand. They can still be signed after Round 1 is closed. Close Round 1 anyway?",
    });
  });

  it("staff approve says “approved”, never “signed” (C9, C13)", () => {
    const got = roundCloseCheck({ ...both, staffApproves: true });
    const said = got && "ask" in got ? got.ask : "";
    expect(said).toContain("Abe Hill’s and Bea Ode’s cards aren’t approved yet and will count as they stand.");
    expect(said).toContain("You can still approve them after Round 1 is closed.");
    expect(said.endsWith("Close Round 1 anyway?"), "the question is not last").toBe(true);
    expect(said).not.toContain("signed");
  });
});

describe("Make results final: every sentence names its round (F1 to F11)", () => {
  it("short: one, two, three, and four counted", () => {
    const say = (short: string[]) => cardsSentences([round({ short })], "final").facts;
    expect(say(["Cy Park"])).toBe("Cy Park’s card for Round 1 has a hole with no score, so that player will have no place in it.");
    expect(say(["Bea Ode", "Cy Park"])).toBe("Bea Ode’s and Cy Park’s cards for Round 1 have holes with no score, so those players will have no place in it.");
    expect(say(["Abe Hill", "Bea Ode", "Cy Park"])).toBe("Abe Hill’s, Bea Ode’s and Cy Park’s cards for Round 1 have holes with no score, so those players will have no place in it.");
    expect(say(["Abe Hill", "Bea Ode", "Cy Park", "Di Roe"])).toBe("4 cards for Round 1 have holes with no score, so those players will have no place in it.");
  });

  it("unsigned, players sign: one, two, three, and five counted", () => {
    const say = (unsigned: string[]) => cardsSentences([round({ unsigned })], "final").facts;
    expect(say(["Abe Hill"])).toBe("Abe Hill’s card for Round 1 isn’t signed yet and will count as it stands.");
    expect(say(["Abe Hill", "Bea Ode"])).toBe("Abe Hill’s and Bea Ode’s cards for Round 1 aren’t signed yet and will count as they stand.");
    expect(say(["Abe Hill", "Bea Ode", "Cy Park"])).toBe("Abe Hill’s, Bea Ode’s and Cy Park’s cards for Round 1 aren’t signed yet and will count as they stand.");
    expect(say(["A", "B", "C", "D", "E"])).toBe("5 cards for Round 1 aren’t signed yet and will count as they stand.");
  });

  it("unsigned, staff approve: “approved” for “signed”, and never both", () => {
    const said = cardsSentences([round({ unsigned: ["Abe Hill"], staffApproves: true })], "final").facts;
    expect(said).toBe("Abe Hill’s card for Round 1 isn’t approved yet and will count as it stands.");
    expect(said).not.toContain("signed");
  });

  it("one round named: what the press does is a statement, with no question mark anywhere", () => {
    const got = cardsSentences([round({ unsigned: ["Abe Hill"] })], "final");
    expect(got.tail).toBe("Making the results final closes Round 1.");
    expect(`${got.facts} ${got.tail}`).not.toContain("?");
  });

  it("two rounds, round by round, its short cards then its unsigned: the signed box, less its question", () => {
    const got = cardsSentences(
      [round({ short: ["Cy Park"], unsigned: ["Abe Hill"] }), round({ label: "Round 2", unsigned: ["Bea Ode"] })],
      "final",
    );
    expect(got.facts).toBe(
      "Cy Park’s card for Round 1 has a hole with no score, so that player will have no place in it. Abe Hill’s card for Round 1 isn’t signed yet and will count as it stands. Bea Ode’s card for Round 2 isn’t signed yet and will count as it stands.",
    );
    expect(got.tail).toBe("Making the results final closes Rounds 1 and 2.");
  });

  it("a round with no card to name is not said to be closed by this sentence", () => {
    const got = cardsSentences([round(), round({ label: "Round 2", unsigned: ["Bea Ode"] }), round({ label: "Round 3" })], "final");
    expect(got.tail).toBe("Making the results final closes Round 2.");
  });

  it("weeks are said as weeks, and rounds with their own names are listed", () => {
    expect(cardsSentences([round({ label: "Week 3", unsigned: ["A"] }), round({ label: "Week 4", unsigned: ["B"] })], "final").tail).toBe("Making the results final closes Weeks 3 and 4.");
    expect(cardsSentences([round({ label: "The medal", unsigned: ["A"] }), round({ label: "Round 2", unsigned: ["B"] })], "final").tail).toBe("Making the results final closes The medal and Round 2.");
  });

  it("each round's sentence uses its own round's word where one is approved by staff and the other signed by players", () => {
    const said = cardsSentences([round({ unsigned: ["Abe Hill"], staffApproves: true }), round({ label: "Round 2", unsigned: ["Bea Ode"] })], "final").facts;
    expect(said).toBe("Abe Hill’s card for Round 1 isn’t approved yet and will count as it stands. Bea Ode’s card for Round 2 isn’t signed yet and will count as it stands.");
  });
});

/**
 * THE WHOLE QUESTION AT MAKE RESULTS FINAL (the design's amendments A3, A13 and A14). The cards' facts come before the golf
 * sentence, which stays word for word; what the press does to the cards' rounds is said only when the golf gave no sentence;
 * and with no card to name the question is the string it was.
 */
describe("Make results final: the cards join the question it already asks", () => {
  const open = (rounds: RoundFacts[], more: Partial<TournamentFacts> = {}) => tournamentStatus(launched(facts({ rounds, ...more })));
  const ONE_OPEN = [roundFacts({ id: "r1", position: 0, hasResult: true })];
  const NO_SCORES = "Round 2 has no scores. Completing will close it as not played, and results will be decided on the rounds played.";

  it("one open round, one unsigned card: the fact, then what the press closes, and no question mark", () => {
    const st = open(ONE_OPEN, { openCards: [{ label: "Round 1", short: [], unsigned: ["Abe Hill"], staffApproves: false }] });
    expect(st.refusals.complete).toBeNull();
    expect(st.asks.complete).toBe("Abe Hill’s card for Round 1 isn’t signed yet and will count as it stands. Making the results final closes Round 1.");
    expect(statusRequestOf(st, "live", "completed")).toEqual({ kind: "complete", asks: st.asks.complete });
  });

  it("with a round nobody played: the cards first, then that round's sentence word for word, and the cards' own act is not said twice", () => {
    const rounds = [...ONE_OPEN, roundFacts({ id: "r2", position: 1 })];
    const st = open(rounds, { openCards: [{ label: "Round 1", short: ["Cy Park"], unsigned: ["Abe Hill", "Bea Ode"], staffApproves: false }] });
    expect(st.asks.complete).toBe(
      `Cy Park’s card for Round 1 has a hole with no score, so that player will have no place in it. Abe Hill’s and Bea Ode’s cards for Round 1 aren’t signed yet and will count as they stand. ${NO_SCORES}`,
    );
    expect(st.asks.complete).not.toContain("Making the results final closes");
  });

  it("CONTROL: no card to name, and the older questions are the strings they were", () => {
    expect(open([...ONE_OPEN, roundFacts({ id: "r2", position: 1 })]).asks.complete).toBe(NO_SCORES);
    expect(open(ONE_OPEN).asks.complete).toBeNull();
    expect(open(ONE_OPEN, { openCards: [{ label: "Round 1", short: [], unsigned: [], staffApproves: true }] }).asks.complete).toBeNull();
  });

  it("a contest nobody won is said after the cards and what the press closes, with its own last sentence", () => {
    const st = open(ONE_OPEN, { openCards: [{ label: "Round 1", short: [], unsigned: ["Abe Hill"], staffApproves: true }], unwonContests: ["Long drive"] });
    expect(st.asks.complete).toBe(
      "Abe Hill’s card for Round 1 isn’t approved yet and will count as it stands. Making the results final closes Round 1. Nobody is named as the winner of Long drive, so every stake in it goes back. You can still name a winner afterwards.",
    );
  });

  it("a dispute is still refused, and nothing is asked", () => {
    const st = open(ONE_OPEN, { openCards: [{ label: "Round 1", short: [], unsigned: ["Abe Hill"], staffApproves: false }], review: { pendingConfirmations: 0, disputed: 1 } });
    expect(st.refusals.complete).not.toBeNull();
    expect(st.asks.complete).toBeNull();
  });
});
