import { describe, expect, it } from "vitest";
import { cardRoundFor, earlierCard, otherRoundWords, type CardRound } from "../my-card-round";
import { DRAWN_FOR_ANOTHER_ROUND, drawnForAnother } from "../card-drawn-for";

/**
 * WHICH ROUND'S CARD "MY CARD" SHOWS (H9 F1, 13 Dec 2026).
 *
 * A card is the player's to check until they have signed it (Rule 3.3b), so the next round being ready does not take it
 * off the screen, on the day it is played. A card left over from another day never takes the screen: it is named over this
 * week's (the review of #1777). Each case is a real weekend: what is on their cards, and which one they must be looking at.
 */
const round = (id: string, is: Partial<CardRound> = {}): CardRound => ({ id, open: true, ownCard: true, begun: false, signed: false, finished: false, playedToday: false, alsoToday: false, ...is });
/** Nine holes of it. */
const part = { begun: true };
const begun = { begun: true, finished: true };
const signed = { ...begun, signed: true };
const today = { playedToday: true };
/** One of several rounds today, and theirs to play now. */
const sameDay = { ...today, alsoToday: true };
const all = (rounds: CardRound[], current: string, asked?: string) => cardRoundFor({ rounds, current, asked });
/** Without the way back, which only a day with several rounds has: asserted null here. */
const at = (rounds: CardRound[], current: string, asked?: string) => {
  const { back, ...rest } = all(rounds, current, asked);
  expect(back).toBeNull();
  return rest;
};

describe("which card My card shows", () => {
  it("Saturday evening, the card full and not signed, and Sunday's sheet is out: Saturday's, with Sunday's offered", () => {
    expect(at([round("sat", { ...begun, ...today }), round("sun")], "sun")).toEqual({ shown: "sat", onward: "sun", unsigned: null });
  });
  it("Sunday morning, Saturday's still not signed: Sunday's blank card, with Saturday's named over it", () => {
    expect(at([round("sat", begun), round("sun", today)], "sun")).toEqual({ shown: "sun", onward: null, unsigned: "sat" });
  });
  it("36 holes in a day: Round 1 until it is signed, then Round 2", () => {
    expect(at([round("r1", { ...begun, ...today }), round("r2", today)], "r2")).toEqual({ shown: "r1", onward: "r2", unsigned: null });
    expect(at([round("r1", { ...signed, ...today }), round("r2", today)], "r2")).toEqual({ shown: "r2", onward: null, unsigned: null });
  });
  it("the save of Saturday's 18th draws the page again, its round in the address: Saturday's, whatever day that round has", () => {
    expect(at([round("sat", begun), round("sun")], "sun", "sat")).toEqual({ shown: "sat", onward: "sun", unsigned: null });
  });
  it("Saturday's is signed: Sunday's", () => {
    expect(at([round("sat", signed), round("sun")], "sun")).toEqual({ shown: "sun", onward: null, unsigned: null });
  });
  it("signed a moment ago, the address still naming Saturday: Saturday's stays, with Sunday's offered", () => {
    expect(at([round("sat", signed), round("sun")], "sun", "sat")).toEqual({ shown: "sat", onward: "sun", unsigned: null });
  });
  it("the player presses for Sunday with Saturday's not signed: Sunday's, and Saturday's is not forgotten", () => {
    expect(at([round("sat", begun), round("sun")], "sun", "sun")).toEqual({ shown: "sun", onward: null, unsigned: "sat" });
  });
  it("Sunday's is begun: Sunday's, named in the address or not", () => {
    for (const asked of [undefined, "sun"]) {
      expect(at([round("sat", begun), round("sun", begun)], "sun", asked)).toEqual({ shown: "sun", onward: null, unsigned: "sat" });
    }
  });
  it("the committee has closed Saturday: nothing is left to sign there, so Sunday's", () => {
    expect(at([round("sat", { ...begun, ...today, open: false }), round("sun")], "sun")).toEqual({ shown: "sun", onward: null, unsigned: null });
  });
  it("never begun Saturday's: there is no card to stay on", () => {
    expect(at([round("sat", today), round("sun")], "sun")).toEqual({ shown: "sun", onward: null, unsigned: null });
  });
  it("Saturday was played as a pair, or kept by the organizer: no card of theirs to stay on", () => {
    expect(at([round("sat", { ...begun, ...today, ownCard: false }), round("sun")], "sun")).toEqual({ shown: "sun", onward: null, unsigned: null });
  });
  it("a round the tournament has not reached is never opened by its address", () => {
    expect(at([round("sat", begun), round("sun")], "sat", "sun")).toEqual({ shown: "sat", onward: null, unsigned: null });
  });
  it("an address that names nothing of this tournament's is read as no address", () => {
    expect(at([round("sat", signed), round("sun")], "sun", "nonsense").shown).toBe("sun");
  });
  it("a league, week 4: this week's card, the last one not signed named; that one's, asked for, with this week's offered", () => {
    const weeks = [round("w1", signed), round("w2", begun), round("w3", begun), round("w4", today)];
    expect(at(weeks, "w4")).toEqual({ shown: "w4", onward: null, unsigned: "w3" });
    expect(at(weeks, "w4", "w2")).toEqual({ shown: "w2", onward: "w4", unsigned: null });
  });
  it("nine holes in week 2, weeks 3 and 4 missed: week 5's card, so its scores go on week 5, with week 2 named", () => {
    const weeks = [round("w1", signed), round("w2", part), round("w3"), round("w4"), round("w5", today)];
    expect(at(weeks, "w5")).toEqual({ shown: "w5", onward: null, unsigned: "w2" });
  });
  it("a player who never signs opens this week's every week, begun or not, and last week's is named", () => {
    const weeks = (n: number, now: Partial<CardRound>) => [1, 2, 3, 4, 5].slice(0, n).map((w) => round(`w${w}`, w === n ? { ...now, ...today } : begun));
    for (const n of [2, 3, 4, 5]) {
      for (const now of [{}, part, begun]) expect(at(weeks(n, now), `w${n}`)).toEqual({ shown: `w${n}`, onward: null, unsigned: `w${n - 1}` });
    }
  });
  it("a qualifier never signed, and a knockout match waiting: the knockout, with the qualifier named", () => {
    expect(at([round("q", begun), round("ko", { ownCard: false, ...today })], "ko")).toEqual({ shown: "ko", onward: null, unsigned: "q" });
  });
  it("the card named is one that can be signed, before a later one with holes missing", () => {
    expect(at([round("w1", begun), round("w2", part), round("w3", today)], "w3").unsigned).toBe("w1");
  });
});

/**
 * 36 HOLES IN A DAY: each round is one press from the other, whatever is on either card (the review of #1785).
 */
describe("two rounds today, each one press from the other", () => {
  const day = (one: Partial<CardRound> = {}, two: Partial<CardRound> = {}) => [round("r1", { ...sameDay, ...one }), round("r2", { ...sameDay, ...two })];
  it("seventeen holes of Round 1 in: Round 1, with Round 2 offered, and Round 2 when he presses for it", () => {
    expect(all(day(part), "r1")).toEqual({ shown: "r1", onward: "r2", unsigned: null, back: null });
    expect(all(day(part), "r1", "r2")).toEqual({ shown: "r2", onward: null, unsigned: "r1", back: null });
  });
  it("he never came for Round 1: whichever he is on, the other is one press away", () => {
    expect(all(day(), "r1")).toEqual({ shown: "r1", onward: "r2", unsigned: null, back: null });
    expect(all(day(), "r1", "r2")).toEqual({ shown: "r2", onward: null, unsigned: null, back: "r1" });
    expect(all(day(), "r2")).toEqual({ shown: "r2", onward: null, unsigned: null, back: "r1" });
    expect(all(day(), "r2", "r1")).toEqual({ shown: "r1", onward: "r2", unsigned: null, back: null });
  });
  it("Round 1 signed, nothing is owed there: no way back is drawn, and its address still opens it", () => {
    expect(all(day(signed), "r2")).toEqual({ shown: "r2", onward: null, unsigned: null, back: null });
    expect(all(day(signed), "r2", "r1").shown).toBe("r1");
  });
  it("beaten in a knockout at ten o'clock: the afternoon's medal is offered, and opens", () => {
    expect(all(day({ ownCard: false, finished: true }), "r1")).toEqual({ shown: "r1", onward: "r2", unsigned: null, back: null });
    expect(all(day({ ownCard: false, finished: true }), "r1", "r2").shown).toBe("r2");
  });
  it("a match of the morning still in play is named from the afternoon's round, and one that is over is not", () => {
    expect(all(day({ ownCard: false }), "r2").back).toBe("r1");
    expect(all(day({ ownCard: false, finished: true }), "r2").back).toBeNull();
  });
  it("never a round he is not in, whose field is not settled, or that is closed: not offered, and its address opens nothing", () => {
    for (const not of [{ alsoToday: false }, { open: false }]) {
      expect(all(day({}, not), "r1", "r2")).toEqual({ shown: "r1", onward: null, unsigned: null, back: null });
      expect(all(day(not), "r2", "r1")).toEqual({ shown: "r2", onward: null, unsigned: null, back: null });
    }
  });
  it("CONTROL: the same two rounds looked at on another day are as they always were", () => {
    const past = day({ playedToday: false }, { playedToday: false });
    expect(all(past, "r1", "r2")).toEqual({ shown: "r1", onward: null, unsigned: null, back: null });
    expect(all(past, "r2", "r1")).toEqual({ shown: "r2", onward: null, unsigned: null, back: null });
  });
  it("three in a day, from the middle one: the one before and the one after", () => {
    expect(all([...day(), round("r3", sameDay)], "r2")).toEqual({ shown: "r2", onward: "r3", unsigned: null, back: "r1" });
  });
});

describe("the words", () => {
  const say = (kind: "onward" | "unsigned" | "back", shownSigned: boolean, signs = true, finished = true, ready = true, otherCard = true) =>
    otherRoundWords(kind, { shown: "Round 1", other: kind === "onward" ? "Round 2" : "Round 1", shownSigned, finished, signs, ready, otherCard }).text;
  it("say Round 2 is ready only when it is, and never that a match has a card", () => {
    expect(say("onward", false, true, false, false)).toBe("This is your Round 1 card, and it isn't finished yet. Round 2 is also today.");
    expect(say("onward", true, true, true, false)).toBe("Round 2 is also today.");
    expect(say("back", false)).toBe("You have no Round 1 card in.");
    expect(say("back", false, true, true, true, false)).toBe("Round 1 is also today.");
    const press = (otherCard: boolean) => otherRoundWords("onward", { shown: "Round 1", other: "Round 2", shownSigned: true, finished: true, signs: true, ready: true, otherCard }).press;
    expect([press(true), press(false)]).toEqual(["Open the Round 2 card", "Open Round 2"]);
  });
  it("say a card is not signed only where it is not, and never on a casual round", () => {
    expect(say("onward", false)).toBe("This is your Round 1 card, and it isn't signed yet. Round 2 is ready.");
    expect(say("onward", true)).toBe("Round 2 is ready.");
    expect(say("unsigned", false)).toBe("Round 1: your card isn't signed yet.");
    // Nine holes of it: there is nothing to sign yet, so nobody is asked to.
    expect(say("unsigned", false, true, false)).toBe("Round 1: your card isn't finished yet.");
    expect(say("onward", false, true, false)).toBe("This is your Round 1 card, and it isn't finished yet. Round 2 is ready.");
    expect(say("onward", false, false)).not.toMatch(/sign/);
    expect(say("unsigned", false, false)).not.toMatch(/sign/);
  });
});

describe("an earlier card not signed", () => {
  const left = (finished: boolean) => ({ stageId: "w 2", name: "Week 2", finished });
  it("Today asks for it only with every hole in: one with a hole missing cannot be signed, so the player is not asked", () => {
    expect(earlierCard(left(true), "today", true)).toEqual({ text: "Week 2: your card isn't signed yet.", press: "Check it and sign it", href: "/me/card?round=w%202" });
    expect([earlierCard(left(false), "today", true), earlierCard(left(true), "today", false), earlierCard(null, "today", true)]).toEqual([null, null, null]);
  });
  it("My card names either, in words that are true of it", () => {
    expect(earlierCard(left(true), "my card", true)).toMatchObject({ text: "Week 2: your card isn't signed yet.", press: "Open the Week 2 card" });
    expect(earlierCard(left(false), "my card", true)).toMatchObject({ text: "Week 2: your card isn't finished yet.", press: "Open the Week 2 card" });
  });
});

describe("a card drawn for one round and sent for another", () => {
  const sat = { stageId: "sat", playerId: "ann" };
  it("is refused, in words, whichever of the two differs, and whatever was posted", () => {
    for (const sent of [{ stageId: "sun", playerId: "ann" }, { stageId: "sat", playerId: "ben" }, {}, "sat", { stageId: "sat" }]) {
      expect(drawnForAnother(sent, sat)).toBe(DRAWN_FOR_ANOTHER_ROUND);
    }
  });
  it("CONTROL: its own round is taken, and so is a page from before this, which says nothing", () => {
    expect([drawnForAnother({ ...sat }, sat), drawnForAnother(undefined, sat), drawnForAnother(null, sat)]).toEqual([null, null, null]);
  });
});
