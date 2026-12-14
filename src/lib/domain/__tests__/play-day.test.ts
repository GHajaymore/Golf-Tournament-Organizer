import { describe, expect, it } from "vitest";
import { clubToday } from "../club-clock";
import { ROUND_TODAY_WORDS, playDayOf, stillOpenWords, type PlayDayInput, type PlayDayRound } from "../play-day";

/**
 * WHAT AN EVENT IS CALLED TODAY, worked by hand from the days (the Golf Product Lead's cells, 11 Dec 2026). A round is played on the day the
 * Committee set for it, or on a day somebody put a score on one of its cards; a round nobody closed is not being played because of it.
 *
 * Saturday is 12 Dec 2026, Sunday the 13th, Monday the 14th.
 */
const SAT = "2026-12-12";
const SUN = "2026-12-13";
const MON = "2026-12-14";

const card = (over: Partial<PlayDayRound> = {}): PlayDayRound => ({
  id: "r1", label: "Round 1", closed: false, hasResult: false, playedOn: "", scoredOn: "", playBy: "", knockout: false, matches: 0, matchesOver: 0, ...over,
});
const on = (today: string, rounds: PlayDayRound[], over: Partial<PlayDayInput> = {}) =>
  playDayOf({ rounds, startOn: "", endOn: "", league: false, suspended: false, today, ...over });
const r2 = (over: Partial<PlayDayRound> = {}) => card({ id: "r2", label: "Round 2", ...over });

describe("a day of play, and the days after it", () => {
  it("cell 1: Round 1 of 2 played on Saturday and not closed is Live that day, and Between rounds on Sunday", () => {
    const rounds = [card({ playedOn: SAT, hasResult: true, scoredOn: SAT }), r2({ playedOn: "2026-12-19" })];
    expect(on(SAT, rounds).phase).toBe("live");
    const sunday = on(SUN, rounds);
    expect(sunday.phase).toBe("between-rounds");
    expect(sunday.stillOpen, "no line under Between rounds").toBe("");
    expect([sunday.rounds.get("r1"), sunday.rounds.get("r2")]).toEqual(["to-close", "upcoming"]);
    expect(on("2026-12-19", rounds).phase, "and Live again on Round 2's day").toBe("live");
  });

  it("cell 2: a one-round event the day after reads Play over, and names the round still open", () => {
    const sunday = on(SUN, [card({ playedOn: SAT, hasResult: true, scoredOn: SAT })]);
    expect([sunday.phase, sunday.stillOpen]).toEqual(["play-over", "Round 1 is still open"]);
  });

  it("cell 3: a card typed on Sunday makes Sunday Live, and Monday Play over", () => {
    const rounds = [card({ playedOn: SAT, hasResult: true, scoredOn: SUN })];
    expect(on(SUN, rounds).phase).toBe("live");
    expect(on(MON, rounds).phase).toBe("play-over");
  });

  it("cell 4: suspended on Saturday (Rule 5.7), Sunday is Live once scores go in, and the round is never waiting to be closed", () => {
    const rounds = [card({ playedOn: SAT, hasResult: true, scoredOn: SAT })];
    const early = on(SUN, rounds, { suspended: true });
    expect([early.phase, early.rounds.get("r1")]).toEqual(["between-rounds", "part-played"]);
    expect(on(SUN, [{ ...rounds[0], scoredOn: SUN }], { suspended: true }).phase).toBe("live");
  });

  it("cell 5: an undated knockout with a tie decided last week is Between rounds, and Live on a day a result goes in", () => {
    const tie = card({ knockout: true, hasResult: true, scoredOn: "2026-12-05", matches: 4, matchesOver: 1 });
    expect(on(SAT, [tie]).phase).toBe("between-rounds");
    expect(on(SAT, [tie]).rounds.get("r1")).toBe("part-played");
    expect(on(SAT, [{ ...tie, scoredOn: SAT }]).phase).toBe("live");
  });

  it("cell 6: the day changes at the CLUB's midnight, not the server's", () => {
    // 11:30 on Saturday night in New York is Sunday in Auckland, at the same instant.
    const instant = new Date("2026-12-13T04:30:00Z");
    const rounds = [card({ playedOn: SAT, hasResult: true, scoredOn: SAT })];
    expect([clubToday("America/New_York", instant), clubToday("Pacific/Auckland", instant)]).toEqual([SAT, SUN]);
    expect(on(clubToday("America/New_York", instant), rounds).phase).toBe("live");
    expect(on(clubToday("Pacific/Auckland", instant), rounds).phase).toBe("play-over");
  });
});

describe("before the first day, and days nobody set", () => {
  it("a launched event is Upcoming until its first day, and a card typed early does not start it", () => {
    expect(on("2026-12-09", [card({ playedOn: SAT })]).phase).toBe("upcoming");
    expect(on("2026-12-11", [card({ playedOn: SAT, hasResult: true, scoredOn: "2026-12-10" })]).phase).toBe("upcoming");
  });

  it("the event's first day is lent to the first round; its last day only to the round of a one-round event", () => {
    const two = [card(), r2()];
    const dates = { startOn: SAT, endOn: SUN };
    expect(on(SAT, two, dates).phase).toBe("live");
    expect(on(SUN, two, dates).phase, "Round 2 has no day, and Sunday was never said to be it").toBe("between-rounds");
    expect(on(SUN, [card()], dates).phase, "one round over two days").toBe("live");
    expect(on(SUN, [card()], { ...dates, league: true }).phase, "a league's last day ends its season").not.toBe("live");
    expect(on(MON, [card({ hasResult: true })], dates).phase).toBe("play-over");
  });

  it("no day anywhere and nothing played is Upcoming, never Live", () => {
    expect(on(SAT, [card()]).phase).toBe("upcoming");
    expect(on(SAT, []).phase).toBe("upcoming");
  });

  it("a round of cards whose day went by with no score in is not being played: Play over, and it says no scores", () => {
    const washed = on(SUN, [card({ playedOn: SAT })]);
    expect([washed.phase, washed.rounds.get("r1"), washed.stillOpen]).toEqual(["play-over", "no-scores", "Round 1 is still open"]);
  });
});

describe("a round of matches waits for its last match", () => {
  const matches = (over: Partial<PlayDayRound>) => card({ matches: 6, matchesOver: 4, hasResult: true, ...over });
  it("undated, or with days still to play in, it is part played; with every match over it waits to be closed", () => {
    expect(on(SUN, [matches({ scoredOn: SAT })]).rounds.get("r1")).toBe("part-played");
    expect(on(SUN, [matches({ playedOn: "2026-12-01", playBy: "2026-12-20" })]).rounds.get("r1")).toBe("part-played");
    expect(on(SUN, [matches({ matchesOver: 6 })]).rounds.get("r1")).toBe("to-close");
  });
  it("its set day gone by, or its play-by day, it waits to be closed", () => {
    expect(on(SUN, [matches({ playedOn: SAT })]).rounds.get("r1")).toBe("to-close");
    expect(on(SUN, [matches({ playBy: SAT })]).rounds.get("r1")).toBe("to-close");
  });
});

describe("closed rounds and the words", () => {
  it("closed rounds are behind it: the next one ahead is Between rounds, and only the open one is named", () => {
    const done = card({ closed: true, hasResult: true, playedOn: SAT });
    expect(on(SUN, [done, r2({ playedOn: MON })]).phase).toBe("between-rounds");
    expect(on("2026-12-15", [done, r2({ playedOn: MON, hasResult: true })]).stillOpen).toBe("Round 2 is still open");
    // A knockout closed before its Final has golf to come; the machine says when it is over.
    expect(on(SUN, [card({ closed: true, knockout: true, hasResult: true })]).phase).toBe("between-rounds");
  });
  it("names one round, or several", () => {
    expect(stillOpenWords(["Round 1", "Round 2"])).toBe("Round 1 and Round 2 are still open");
    expect(stillOpenWords([])).toBe("");
  });
  it("no round word says Live, and each is said once", () => {
    const words = Object.values(ROUND_TODAY_WORDS);
    expect(new Set(words).size).toBe(words.length);
    for (const w of words) expect(w).not.toMatch(/live/i);
  });
});
