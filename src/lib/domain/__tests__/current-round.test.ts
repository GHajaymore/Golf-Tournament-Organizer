import { describe, it, expect } from "vitest";
import { drawnRoundRobinOfItsDay, ownRoundOfTheDay, roundIsFinished, roundIsUnderWay, roundsOfTheDay } from "../current-round";
import { currentDatedRoundIndex } from "../../services/tournament";

/**
 * WHICH ROUND OF A DAY IS BEING PLAYED (F-SAMEDAY-36), worked from how a club runs a 36-hole day: the rounds go out in the
 * order they are listed, and the next begins when the one before it is finished, or when most of the field has gone out on
 * it with a card of the one before still missing. Each cell states the day and, by hand, the round a secretary at the desk
 * would say is on, or the one a player would say he is playing. None of them reads the answer off the code.
 */

const SAT = "2026-06-13";
const SUN = "2026-06-14";
const at = (iso: string) => new Date(`${iso}T12:00:00`);

/** A round: its day, cards in of cards owed, how many have begun (at least those in), and whether it is closed or waits for its cut. */
type R = { on: string; in?: number; begun?: number; of?: number; closed?: boolean; cutWaits?: boolean };
/** The round being played, 1 for the first. */
const playing = (today: string, rounds: R[], startOn = ""): number =>
  currentDatedRoundIndex(rounds.map((r) => ({ playedOn: r.on })), startOn, at(today), (i) => ({
    finished: roundIsFinished({ closed: rounds[i].closed ?? false, cardsIn: rounds[i].in ?? 0, owed: rounds[i].of ?? 4, cutWaits: rounds[i].cutWaits ?? false }),
    underWay: roundIsUnderWay({ started: rounds[i].begun ?? rounds[i].in ?? 0, total: rounds[i].of ?? 4 }),
  })) + 1;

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
    // One player never came, and nobody has closed Round 1.
    ["a no-show, and nobody out on Round 2 yet", { on: SAT, in: 3 }, { on: SAT }, 1],
    ["a no-show, and exactly half the field out on Round 2", { on: SAT, in: 3 }, { on: SAT, begun: 2 }, 1],
    ["a no-show, and one more than half out on Round 2", { on: SAT, in: 3 }, { on: SAT, begun: 3 }, 2],
    ["a no-show, and every Round 2 card in but his", { on: SAT, in: 3 }, { on: SAT, in: 3 }, 2],
    ["a no-show, and Round 2 all in", { on: SAT, in: 3 }, { on: SAT, in: 4 }, 2],
    ["his Round 1 card typed in after Round 2 began", { on: SAT, in: 4 }, { on: SAT, begun: 3 }, 2],
    ["a card with holes missing, and Round 2 under way", { on: SAT, in: 3, begun: 4 }, { on: SAT, begun: 3 }, 2],
    ["Round 1 on paper, never typed, and Round 2 under way", { on: SAT }, { on: SAT, begun: 3 }, 2],
    ["the cut made on paper, and most of the field out on Round 2", { on: SAT, in: 4, cutWaits: true }, { on: SAT, begun: 3 }, 2],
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
  it("is the afternoon round once most of the field is out on it, the morning's still short of a card", () => {
    expect(playing(SUN, weekend({ 2: { in: 3 }, 3: { begun: 2 } }))).toBe(2);
    expect(playing(SUN, weekend({ 2: { in: 3 }, 3: { begun: 3 } }))).toBe(3);
  });
});

describe("three rounds on one day", () => {
  it("is the third once its field is out, though the first is short and the second was never begun", () => {
    expect(playing(SAT, [{ on: SAT, in: 3 }, { on: SAT }, { on: SAT, begun: 3 }])).toBe(3);
  });
  it("is the third when the second is all in, whatever the first is short of", () => {
    expect(playing(SAT, [{ on: SAT, in: 3 }, { on: SAT, in: 4 }, { on: SAT }])).toBe(3);
  });
});

describe("a round is under way", () => {
  it("when more than half its field has a score, and never for a field of none", () => {
    const cells: [number, number, boolean][] = [[0, 4, false], [1, 4, false], [2, 4, false], [3, 4, true], [1, 3, false], [2, 3, true], [1, 1, true], [0, 0, false]];
    for (const [started, total, want] of cells) expect(roundIsUnderWay({ started, total }), `${started} of ${total}`).toBe(want);
  });
});

/**
 * ONE PLAYER'S ROUND. His own part of each round of the day, and the round the field is on; the answer is the round he would
 * name if somebody stopped him between the clubhouse and the tee.
 */
describe("the round a player is on, of two on one day", () => {
  type Mine = { open?: boolean; his?: boolean; begun?: boolean; done?: boolean; waits?: boolean; timeCome?: boolean; reached?: boolean };
  const his = (field: number, ...rounds: Mine[]): number =>
    ownRoundOfTheDay(rounds.map((r) => ({ open: true, his: true, begun: !!r.done, done: false, waits: false, timeCome: false, reached: true, ...r })), field - 1) + 1;
  const blank = {};
  it.each([
    ["nothing played: Round 1", 1, blank, blank, 1],
    ["his Round 1 in, with no Round 2 sheet ever published: Round 2", 1, { done: true }, blank, 2],
    ["he never came for Round 1, and his Round 2 time has come: Round 2", 1, blank, { timeCome: true }, 2],
    ["he never came for Round 1, and his Round 2 time is still to come: Round 1", 1, blank, blank, 1],
    ["he never came for Round 1, no sheet, and most of the field is out on Round 2: Round 2", 2, blank, blank, 2],
    ["in a slow group on the 16th, his Round 2 time gone and the field out on it: Round 1", 2, { begun: true }, { timeCome: true }, 1],
    ["he gave up at the 17th and has begun Round 2: Round 2", 1, { begun: true }, { begun: true }, 2],
    ["he never came for Round 1 and has begun Round 2, with no sheet: Round 2", 1, blank, { begun: true }, 2],
    ["at breakfast, a stray score of his on Round 2 and nobody out yet: Round 1", 1, blank, { begun: true, reached: false }, 1],
    ["his Round 1 in, and the cut into Round 2 still to be made: Round 1", 1, { done: true }, { waits: true }, 1],
    ["his Round 1 in, and the cut has left him out: Round 1", 1, { done: true }, { his: false }, 1],
    ["not drawn in Round 1: Round 2", 1, { his: false }, blank, 2],
    ["Round 1 closed without him: Round 2", 2, { open: false }, blank, 2],
    ["both in: Round 2", 2, { done: true }, { done: true }, 2],
    ["his late Round 1 card typed for him with Round 2 in play: Round 2", 2, { done: true }, { begun: true }, 2],
    ["neither is his: no answer", 1, { his: false }, { his: false }, 0],
  ] as [string, number, Mine, Mine, number][])("%s", (_what, field, one, two, want) => {
    expect(his(field, one, two)).toBe(want);
  });
  it("goes past a round he sits out, to the next that is his", () => {
    expect(his(1, { done: true }, { his: false }, blank)).toBe(3);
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

/** The ruling of 18 Dec 2026, (a): which drawn round robin's own day came last. 0 is none; `medal` is a round that is not one, or not drawn. */
describe("the drawn round robin whose own day came last", () => {
  const FRI = "2026-06-12";
  const drawn = (playedOn: string) => ({ playedOn, drawn: true });
  const medal = (playedOn: string) => ({ playedOn, drawn: false });
  const last = (today: string, rounds: { playedOn: string; drawn: boolean }[], startOn = "") => drawnRoundRobinOfItsDay(rounds, startOn, today) + 1;

  it("is Round 2 from its own day on, and never back", () => {
    const weeks = [drawn(FRI), drawn(SAT)];
    expect(last("2026-06-11", weeks), "before either").toBe(0);
    expect(last(FRI, weeks)).toBe(1);
    expect(last(SAT, weeks)).toBe(2);
    expect(last(SUN, weeks), "the day after").toBe(2);
  });
  it("is not a round nobody has drawn, nor one that is no round robin", () => {
    expect(last(SAT, [drawn(FRI), medal(SAT)])).toBe(1);
    expect(last(SUN, [drawn(FRI), drawn(SAT), medal(SUN)])).toBe(2);
  });
  it("is none on a day two rounds share: the field's own rule answers there", () => {
    expect(last(SAT, [drawn(SAT), drawn(SAT)])).toBe(0);
    expect(last(SAT, [drawn(SAT), medal(SAT)])).toBe(0);
    // Round 2 is beside a Round 1 that has only the event's first day.
    expect(last(SAT, [drawn(""), drawn(SAT)], SAT)).toBe(0);
  });
  it("is none for rounds nobody dated", () => {
    expect(last(SUN, [drawn(""), drawn("")])).toBe(0);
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
