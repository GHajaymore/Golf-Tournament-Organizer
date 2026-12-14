import { describe, it, expect } from "vitest";
import { roundIsFinished, roundsOfTheDay } from "../current-round";
import { currentDatedRoundIndex } from "../../services/tournament";

/**
 * WHICH ROUND OF A DAY IS BEING PLAYED (F-SAMEDAY-36), worked from how a club runs a 36-hole day: the rounds go out in the
 * order they are listed, and the next begins when the one before it is finished. Each cell states the day and, by hand,
 * the round a secretary at the desk would say is on. None of them reads the answer off the code.
 */

const SAT = "2026-06-13";
const SUN = "2026-06-14";
const at = (iso: string) => new Date(`${iso}T12:00:00`);

/** A round: its day, cards in of cards owed, and whether it is closed or waits for its cut. */
type R = { on: string; in?: number; of?: number; closed?: boolean; cutWaits?: boolean };
/** The round being played, 1 for the first. */
const playing = (today: string, rounds: R[], startOn = ""): number =>
  currentDatedRoundIndex(rounds.map((r) => ({ playedOn: r.on })), startOn, at(today), (i) =>
    roundIsFinished({ closed: rounds[i].closed ?? false, cardsIn: rounds[i].in ?? 0, owed: rounds[i].of ?? 4, cutWaits: rounds[i].cutWaits ?? false }),
  ) + 1;

describe("two rounds on one day", () => {
  it.each([
    ["nothing scored", { on: SAT }, { on: SAT }, 1],
    ["half of Round 1 in", { on: SAT, in: 2 }, { on: SAT }, 1],
    ["all but one of Round 1 in, and a score already on Round 2", { on: SAT, in: 3 }, { on: SAT, in: 1 }, 1],
    ["Round 1's cards all in, not closed", { on: SAT, in: 4 }, { on: SAT }, 2],
    ["Round 1 closed with a card missing", { on: SAT, in: 3, closed: true }, { on: SAT }, 2],
    ["Round 1 closed with nobody in it, rained off", { on: SAT, closed: true }, { on: SAT }, 2],
    ["Round 2 in play", { on: SAT, in: 4, closed: true }, { on: SAT, in: 2 }, 2],
    ["both finished", { on: SAT, in: 4, closed: true }, { on: SAT, in: 4, closed: true }, 2],
    ["Round 2 closed by mistake before Round 1 is", { on: SAT, in: 2 }, { on: SAT, closed: true }, 1],
    ["Round 1 all in, and it decides who plays Round 2", { on: SAT, in: 4, cutWaits: true }, { on: SAT }, 1],
    ["that cut made by closing Round 1", { on: SAT, in: 4, closed: true }, { on: SAT, of: 2 }, 2],
    ["Round 1 a round robin nobody has drawn", { on: SAT, of: 0 }, { on: SAT }, 1],
  ] as [string, R, R, number][])("%s", (_what, one, two, want) => {
    expect(playing(SAT, [one, two])).toBe(want);
    // The same day looked at on the Sunday, when the last cards are typed in: no round has begun since, so nothing moves.
    expect(playing(SUN, [one, two]), "the morning after").toBe(want);
  });

  it("is Round 1 before the day, whatever is on the cards", () => {
    expect(playing("2026-06-01", [{ on: SAT }, { on: SAT }])).toBe(1);
  });
});

describe("three rounds over a weekend, two of them on the Sunday", () => {
  const friday = "2026-06-12";
  const weekend = (over: Partial<Record<1 | 2 | 3, Partial<R>>> = {}): R[] => [
    { on: friday, in: 3, ...over[1] },
    { on: SUN, ...over[2] },
    { on: SUN, ...over[3] },
  ];
  it("stays on Friday's round until Sunday comes", () => {
    expect(playing(SAT, weekend())).toBe(1);
  });
  it("is the Sunday morning round on Sunday, though Friday's was never finished", () => {
    expect(playing(SUN, weekend())).toBe(2);
  });
  it("is the afternoon round once the morning's is finished", () => {
    expect(playing(SUN, weekend({ 2: { in: 4 } }))).toBe(3);
  });
});

describe("a first round with no day of its own is played on the event's first day", () => {
  it("is beside a second round dated that day", () => {
    expect(playing(SAT, [{ on: "" }, { on: SAT }], SAT)).toBe(1);
    expect(playing(SAT, [{ on: "", in: 4 }, { on: SAT }], SAT)).toBe(2);
  });
  it("CONTROL: with the event on another day, the dated round is alone on its day", () => {
    expect(playing(SAT, [{ on: "" }, { on: SAT }], "2026-06-12")).toBe(2);
    expect(playing(SAT, [{ on: "" }, { on: SAT }], "")).toBe(2);
  });
  it("an event nobody dated a round of is not dated by its first day", () => {
    expect(roundsOfTheDay([{ playedOn: "" }, { playedOn: "" }], SAT, SAT)).toEqual([]);
    expect(playing(SAT, [{ on: "" }, { on: "" }], SAT), "the cards decide an undated tournament").toBe(0);
  });
  it("a second round nobody dated is not lent a day", () => {
    expect(roundsOfTheDay([{ playedOn: SAT }, { playedOn: "" }], SAT, SAT)).toEqual([0]);
  });
});

describe("a round is finished", () => {
  const round = { closed: false, cardsIn: 0, owed: 4, cutWaits: false };
  it("when it is closed, or every card it is owed is in", () => {
    expect(roundIsFinished(round)).toBe(false);
    expect(roundIsFinished({ ...round, cardsIn: 4 })).toBe(true);
    // A withdrawal after a card came in leaves more cards than players owing one.
    expect(roundIsFinished({ ...round, cardsIn: 5 })).toBe(true);
    expect(roundIsFinished({ ...round, closed: true })).toBe(true);
  });
  it("never for owing nothing", () => {
    expect(roundIsFinished({ ...round, owed: 0 })).toBe(false);
  });
});
