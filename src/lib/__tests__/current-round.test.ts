import { describe, it, expect } from "vitest";
import {
  currentDatedRoundIndex,
  currentPlayedRoundIndex,
  currentRoundIndex,
  hasAnyHole,
  roundIndexAsPublished,
} from "../services/tournament";

/**
 * Which round the console thinks is being played.
 *
 * One number that the dashboard, score entry, the tee sheet, the leaderboard
 * and the printed standings all read. It was "the latest round that has
 * matches", which is right only if rounds are scheduled one at a time — and
 * they are not: every round robin without a cut line is drawn up front, in one
 * pass. So a two-round series pointed at Round 2 from the moment it was
 * created. Round 1 could be played to the last putt and the leaderboard still
 * showed a table of zeroes, because it was showing Round 2.
 */

const empty = JSON.stringify(new Array(18).fill(null));
const played = JSON.stringify([...new Array(17).fill(null), "A"]);
/** Won 10&8: ten up with eight to play (Rule 3.2a(3)), and nothing more is written on it. */
const over = JSON.stringify([...new Array(10).fill("A"), ...new Array(8).fill(null)]);

const m = (stageId: string, holes: string, more: { forfeitedBy?: string; absentSide?: string; startHole?: number } = {}) => ({ stageId, holes, startHole: 1, ...more });
const stages = (...ids: string[]) => ids.map((id) => ({ id, closedAt: null as Date | null, playedOn: "" }));
/** The club's day in every one of these but the ones that name another. */
const TODAY = "2027-01-04";
/** The round it is on, for a series nobody dated unless `day` names the round whose own day came last. */
const roundOf = (rr: ReturnType<typeof stages>, matches: ReturnType<typeof m>[], day: string | null = null, today = TODAY) => currentRoundIndex(rr, matches, day, today);

describe("hasAnyHole", () => {
  it("is true once a single hole is recorded", () => {
    expect(hasAnyHole(empty)).toBe(false);
    expect(hasAnyHole(played)).toBe(true);
  });

  it("treats an unreadable card as unplayed rather than throwing", () => {
    expect(hasAnyHole("not json")).toBe(false);
    expect(hasAnyHole("")).toBe(false);
  });
});

describe("currentRoundIndex", () => {
  it("opens on Round 1 when a whole series is scheduled up front", () => {
    // The regression. Both rounds exist and are empty from creation; the
    // round being played is the first one, not the last one drawn.
    const rr = stages("r1", "r2");
    const matches = [m("r1", empty), m("r1", empty), m("r2", empty), m("r2", empty)];
    expect(roundOf(rr, matches)).toBe(0);
  });

  it("stays on Round 1 while any of its matches is unplayed", () => {
    const rr = stages("r1", "r2");
    const matches = [m("r1", over), m("r1", empty), m("r2", empty)];
    expect(roundOf(rr, matches)).toBe(0);
  });

  it("stays on Round 1 with a hole in every match of it, and while one is still out", () => {
    // F-RR-NEXT: this answered Round 2 as soon as the last match of Round 1 had its first hole in.
    const rr = stages("r1", "r2");
    expect(roundOf(rr, [m("r1", played), m("r1", played), m("r2", empty), m("r2", empty)])).toBe(0);
    expect(roundOf(rr, [m("r1", over), m("r1", played), m("r2", empty), m("r2", empty)])).toBe(0);
  });

  it("moves on once every match in the round is over", () => {
    const rr = stages("r1", "r2");
    const matches = [m("r1", over), m("r1", over), m("r2", empty)];
    expect(roundOf(rr, matches)).toBe(1);
  });

  it("holds Round 1 for a match level or dormie with holes to play, and lets it go when the last match is halved", () => {
    // Worked from Rule 3.2a, not from the code: a match is won when one side leads by MORE holes than are left (3.2a(3)), and
    // halved when the sides are level after the last hole (a round robin gives each a half; no play-off, 3.2a(4)).
    const rr = stages("r1", "r2");
    const next = [m("r2", empty), m("r2", empty)];
    const card = (...h: Array<"A" | "B" | "H">) => JSON.stringify([...h, ...new Array(18 - h.length).fill(null)]);
    const level9 = card("A", "B", ...new Array<"H">(7).fill("H"));
    const level17 = card("A", "B", ...new Array<"H">(15).fill("H"));
    const dormie = card("A", "A", ...new Array<"H">(14).fill("H"));
    const halved = card("A", "A", "A", "B", "B", "B", ...new Array<"H">(12).fill("H"));
    expect(roundOf(rr, [m("r1", over), m("r1", level9), ...next]), "level after 9, nine to play").toBe(0);
    expect(roundOf(rr, [m("r1", over), m("r1", level17), ...next]), "level after 17, one to play").toBe(0);
    expect(roundOf(rr, [m("r1", over), m("r1", dormie), ...next]), "2 up with 2 to play").toBe(0);
    expect(roundOf(rr, [m("r1", over), m("r1", halved), ...next]), "halved after the 18th").toBe(1);
    // CONTROL: the dormie match won on the 17th (3 up with 1 to play) is over, so the same field moves on.
    expect(roundOf(rr, [m("r1", over), m("r1", card("A", "A", ...new Array<"H">(14).fill("H"), "A")), ...next]), "won 3&1").toBe(1);
  });

  it("counts a conceded match, and one neither pair came to, as over", () => {
    const rr = stages("r1", "r2");
    const next = m("r2", empty);
    expect(roundOf(rr, [m("r1", over), m("r1", empty, { forfeitedBy: "pa" }), next])).toBe(1);
    expect(roundOf(rr, [m("r1", over), m("r1", empty, { absentSide: "both" }), next])).toBe(1);
    // CONTROL: one pair not there, and the match still to be played.
    expect(roundOf(rr, [m("r1", over), m("r1", empty, { absentSide: "pa" }), next])).toBe(0);
  });

  it("goes with the field when a match is never finished: more than half out on Round 2", () => {
    const rr = stages("r1", "r2");
    const first = [m("r1", over), m("r1", played)];
    expect(roundOf(rr, [...first, m("r2", played), m("r2", empty)]), "exactly half").toBe(0);
    expect(roundOf(rr, [...first, m("r2", played), m("r2", played)])).toBe(1);
    // Never touched holds nobody either, and it used to hold the tournament for good.
    expect(roundOf(rr, [m("r1", over), m("r1", empty), m("r2", played), m("r2", played)])).toBe(1);
  });

  it("moves on when the committee closes Round 1 with a match unfinished", () => {
    const rr = stages("r1", "r2");
    rr[0].closedAt = new Date("2026-06-13T18:00:00Z");
    expect(roundOf(rr, [m("r1", over), m("r1", played), m("r2", empty)])).toBe(1);
  });

  it("goes one round at a time through a series of three", () => {
    const rr = stages("r1", "r2", "r3");
    expect(roundOf(rr, [m("r1", over), m("r2", empty), m("r3", empty)])).toBe(1);
    expect(roundOf(rr, [m("r1", over), m("r2", played), m("r3", empty)])).toBe(1);
    expect(roundOf(rr, [m("r1", over), m("r2", over), m("r3", empty)])).toBe(2);
  });

  it("rests on the last generated round when the tournament is finished", () => {
    // Nothing left to play: a completed event must still show its final
    // standings rather than falling back to Round 1.
    const rr = stages("r1", "r2");
    const matches = [m("r1", over), m("r2", over)];
    expect(roundOf(rr, matches)).toBe(1);
  });

  it("skips a round that has not been drawn yet", () => {
    // A cut-gated round has no matches until the cut is taken. It is not the
    // round being played, and landing on it is what "No matches yet" was.
    const rr = stages("r1", "r2", "r3");
    expect(roundOf(rr, [m("r1", over), m("r2", empty)])).toBe(1);
    // Nothing drawn after it: the round just finished is still the one shown.
    expect(roundOf(rr, [m("r1", over)])).toBe(0);
  });

  it("reports no round at all when nothing has been generated", () => {
    expect(roundOf(stages("r1", "r2"), [])).toBe(-1);
    expect(roundOf([], [])).toBe(-1);
  });

  /** The ruling's six counts, Round 1 with a match still out: how many of Round 2 have begun, of how many, and the round. */
  it.each([
    [1, 2, 1],
    [2, 2, 2],
    [1, 1, 2],
    [2, 4, 1],
    [3, 4, 2],
    [2, 3, 2],
  ])("with %i of %i begun on the next round it is on Round %i", (out, of, want) => {
    const next = Array.from({ length: of }, (_, i) => m("r2", i < out ? played : empty));
    expect(roundOf(stages("r1", "r2"), [m("r1", over), m("r1", empty), ...next]) + 1).toBe(want);
  });

  it("reads a match off the 10th in the order it was played", () => {
    const rr = stages("r1", "r2");
    // Ten won in a row from the 10th: 10 to 18, then the 1st. Ten up with eight to play (Rule 3.2a(3)).
    const offTheTenth = JSON.stringify(["A", ...new Array(8).fill(null), ...new Array(9).fill("A")]);
    expect(roundOf(rr, [m("r1", offTheTenth, { startHole: 10 }), m("r2", empty)])).toBe(1);
    // CONTROL: the same holes of a match off the 1st, where 2 to 9 are missing. Nobody knows who won it.
    expect(roundOf(rr, [m("r1", offTheTenth), m("r2", empty)])).toBe(0);
  });

  it("reads a nine-hole match over nine holes", () => {
    const rr = stages("r1", "r2");
    const nine = (won: number) => JSON.stringify([...new Array(won).fill("A"), ...new Array(9 - won).fill(null)]);
    // Five up with four to play is won 5&4; four up with five to play is not over.
    expect(roundOf(rr, [m("r1", nine(5)), m("r2", nine(0))])).toBe(1);
    expect(roundOf(rr, [m("r1", nine(4)), m("r2", nine(0))])).toBe(0);
  });
});

/** The ruling of 18 Dec 2026, (a): league night is the calendar. `day` is the drawn round whose own day came last. */
describe("a round robin whose own day has come", () => {
  const late = [m("r1", over), m("r1", played)];
  const two = [m("r2", empty), m("r2", empty)];

  it("is the round it is on, with nothing scored on it and a match of the round before still out", () => {
    expect(roundOf(stages("r1", "r2"), [...late, ...two], "r2")).toBe(1);
    // CONTROL: the same two rounds before that day.
    expect(roundOf(stages("r1", "r2"), [...late, ...two], "r1")).toBe(0);
    expect(roundOf(stages("r1", "r2"), [...late, ...two])).toBe(0);
  });

  it("is Round 3 on the third day, with matches open in both rounds before it", () => {
    expect(roundOf(stages("r1", "r2", "r3"), [...late, m("r2", over), m("r2", empty), m("r3", empty)], "r3")).toBe(2);
  });

  it("holds no finished round back: past it already, it stays past", () => {
    // Round 1's day, and all of Round 1 is in.
    expect(roundOf(stages("r1", "r2"), [m("r1", over), ...two], "r1")).toBe(1);
  });
});

/**
 * The second ruling of 18 Dec 2026: with every match of Round 1 over and the round not closed, the league stays on it until
 * Round 2's own day, the close, or more than half of Round 2 begun. Round 1 was Thu 31 Dec, Round 2 is Thu 7 Jan.
 */
describe("a round with every match over, and the next round's day still to come", () => {
  const dated = (...days: string[]) => days.map((playedOn, i) => ({ id: `r${i + 1}`, closedAt: null as Date | null, playedOn }));
  const CLOSED = new Date("2027-01-01T09:00:00Z");
  const all = [m("r1", over), m("r1", over)];
  const blank = (id: string) => [m(id, empty), m(id, empty), m(id, empty), m(id, empty)];
  const out = (n: number) => blank("r2").map((x, i) => (i < n ? { ...x, holes: played } : x));

  it("stays on Round 1, on the night itself and in the days after", () => {
    const week = dated("2026-12-31", "2027-01-07");
    for (const today of ["2026-12-31", "2027-01-01", "2027-01-06"]) {
      expect(roundOf(week, [...all, ...blank("r2")], "r1", today), today).toBe(0);
    }
  });

  it("goes to Round 2 on Round 2's own day, and not a day before", () => {
    const week = dated("2026-12-31", "2027-01-07");
    expect(roundOf(week, [...all, ...blank("r2")], "r1", "2027-01-06")).toBe(0);
    expect(roundOf(week, [...all, ...blank("r2")], "r2", "2027-01-07")).toBe(1);
    // That day may hold another round too, and then it names no round of its own: every match of Round 1 is over all the same.
    expect(roundOf(week, [...all, ...blank("r2")], null, "2027-01-07")).toBe(1);
  });

  it("goes to Round 2 when the committee closes Round 1, and comes back when it is opened again", () => {
    const week = dated("2026-12-31", "2027-01-07");
    week[0].closedAt = CLOSED;
    expect(roundOf(week, [...all, ...blank("r2")], "r1")).toBe(1);
    week[0].closedAt = null;
    expect(roundOf(week, [...all, ...blank("r2")], "r1")).toBe(0);
  });

  it("goes to Round 2 before its day once more than half of it has begun, and not at exactly half", () => {
    const week = dated("2026-12-31", "2027-01-07");
    expect(roundOf(week, [...all, ...out(2)], "r1"), "two of four").toBe(0);
    expect(roundOf(week, [...all, ...out(3)], "r1"), "three of four").toBe(1);
  });

  it("waits for no day nobody has set", () => {
    expect(roundOf(dated("2026-12-31", ""), [...all, ...blank("r2")], "r1")).toBe(1);
  });

  it("asks the next round that is drawn and not closed for its day", () => {
    // Round 2 called off before its day and closed, and Round 3 the week after.
    const week = dated("2026-12-31", "2027-01-07", "2027-01-14");
    week[1].closedAt = CLOSED;
    expect(roundOf(week, [...all, ...blank("r2"), ...blank("r3")], "r1", "2027-01-08")).toBe(0);
    week[2].playedOn = "";
    expect(roundOf(week, [...all, ...blank("r2"), ...blank("r3")], "r1"), "Round 3 with no day").toBe(2);
    // Round 2 not drawn is no round to wait for, and Round 3 not drawn either: Round 1 is the one there is.
    expect(roundOf(dated("2026-12-31", "2027-01-07"), all, "r1")).toBe(0);
  });

  it("holds each round in turn, and never one behind the round it is on", () => {
    const week = dated("2026-12-24", "2026-12-31", "2027-01-07");
    const two = blank("r2").map((x) => ({ ...x, holes: over }));
    expect(roundOf(week, [...all, ...two, ...blank("r3")], "r2"), "both over, Round 3 to come").toBe(1);
    expect(roundOf(week, [...all, ...out(1), ...blank("r3")], "r2"), "Round 2 under way on its own day").toBe(1);
  });
});

describe("a series with nothing left to play", () => {
  const closed = (...ids: string[]) => stages(...ids).map((s) => ({ ...s, closedAt: new Date("2026-06-13T18:00:00Z") }));

  it("stopped after Round 2 finished on Round 2, though completing it closed a Round 3 nobody played", () => {
    expect(roundOf(closed("r1", "r2", "r3"), [m("r1", over), m("r2", over), m("r3", empty)])).toBe(1);
  });

  it("with no hole played in any of them, is the last one drawn", () => {
    expect(roundOf(closed("r1", "r2"), [m("r1", empty), m("r2", empty)])).toBe(1);
  });
});

/**
 * A tournament completed before the rule began keeps the round its table was read out on: the first holding a match nobody
 * had touched, else the last drawn. One hole was enough to let a round go, which is what the ruling corrected.
 */
describe("the round a tournament completed before the rule began finished on", () => {
  it.each([
    ["a match of Round 1 never touched, and Round 2 played", [m("r1", over), m("r1", empty), m("r2", over)], 1],
    ["a match of Round 1 one hole old, and Round 2 not begun", [m("r1", over), m("r1", played), m("r2", empty)], 2],
    ["a match of Round 1 conceded, and Round 2 played", [m("r1", empty, { forfeitedBy: "pa" }), m("r2", over)], 2],
  ])("%s", (_what, matches, want) => {
    expect(roundIndexAsPublished(stages("r1", "r2"), matches) + 1).toBe(want);
  });

  it("is no round at all with nothing drawn", () => {
    expect(roundIndexAsPublished(stages("r1", "r2"), [])).toBe(-1);
  });
});

describe("which round a dated league is on", () => {
  const at = (iso: string) => new Date(`${iso}T12:00:00`);
  const season = (...days: string[]) => days.map((playedOn) => ({ playedOn }));
  // One round to a day: how its cards stand changes nothing, so they are not read.
  const onItsOwnDay = (rounds: { playedOn: string }[], now: Date) => {
    const asked = () => {
      throw new Error("a day with one round asked about its cards");
    };
    return currentDatedRoundIndex(rounds, "", now, asked);
  };

  it("is the round most recently played, not the last on the calendar", () => {
    // The bug: with no Round Robin stages to reason about, the fallback was
    // simply "the last playing round". A twelve-week league in week two
    // opened every screen on week twelve — an empty tee sheet, an empty card,
    // and standings drawn from a round nobody had played.
    const weeks = season("2026-05-05", "2026-05-12", "2026-05-19", "2026-05-26");
    expect(onItsOwnDay(weeks, at("2026-05-14"))).toBe(1);
  });

  it("counts today as played, from the moment the round starts", () => {
    const weeks = season("2026-05-05", "2026-05-12", "2026-05-19");
    expect(onItsOwnDay(weeks, at("2026-05-12"))).toBe(1);
  });

  it("stays on the round just played the morning after", () => {
    // The day after a league night is when scores are entered and cards are
    // finished. Moving on to next week would put an unreturned card out of
    // reach of the person who has to return it.
    const weeks = season("2026-05-05", "2026-05-12", "2026-05-19");
    expect(onItsOwnDay(weeks, at("2026-05-13"))).toBe(1);
  });

  it("points at the FIRST round before a season has started", () => {
    // Never the last: nothing has been played, and the round everyone is
    // preparing for is round one.
    const weeks = season("2026-05-05", "2026-05-12", "2026-05-19");
    expect(onItsOwnDay(weeks, at("2026-04-20"))).toBe(0);
  });

  it("rests on the final round once the season is over", () => {
    const weeks = season("2026-05-05", "2026-05-12", "2026-05-19");
    expect(onItsOwnDay(weeks, at("2026-07-01"))).toBe(2);
  });

  it("says -1 when no round carries a date", () => {
    // Which hands the question to `currentPlayedRoundIndex` below, rather than
    // to the old "last playing round" it used to fall through to.
    expect(onItsOwnDay(season("", "", ""), at("2026-05-14"))).toBe(-1);
    expect(onItsOwnDay([], at("2026-05-14"))).toBe(-1);
  });

  it("ignores undated rounds rather than letting them decide", () => {
    const weeks = season("2026-05-05", "", "2026-05-19");
    expect(onItsOwnDay(weeks, at("2026-05-14"))).toBe(0);
  });

  it("does not skip an undated first round for a dated one still to come", () => {
    // Walked 2026-10-16: an undated Round 1, then Rounds 2 and 3 on 7 and 14
    // November, nothing played. This said Round 2, and Rounds & formats chipped
    // Round 1 "Played". No date has come, so the dates decide nothing (-1) and
    // the cards — none yet — fall back to the first round.
    const unplayed = season("", "2026-11-07", "2026-11-14");
    expect(onItsOwnDay(unplayed, at("2026-10-16"))).toBe(-1);
    // CONTROL: once a dated round's day has come, the dates decide again.
    expect(onItsOwnDay(unplayed, at("2026-11-08"))).toBe(1);
  });

  it("is unmoved by a single-round tournament", () => {
    expect(onItsOwnDay(season("2026-05-05"), at("2026-05-14"))).toBe(0);
    expect(onItsOwnDay(season("2026-05-05"), at("2026-04-01"))).toBe(0);
  });
});

describe("which round an undated tournament is on", () => {
  const rounds = (...ids: string[]) => ids.map((id) => ({ id }));
  const card = (stageId: string | null, strokes: string) => ({ stageId, strokes });
  const blank = JSON.stringify(new Array(18).fill(null));
  const started18 = JSON.stringify([4, ...new Array(17).fill(null)]);

  it("opens on Round 1 on the morning of Round 1", () => {
    /**
     * The defect. A two-round club championship carries no dates and no
     * matches, so both rules above declined and the fallback said "the last
     * playing round" — Round 2, before a ball had been struck. Every screen
     * reading this number believed it, and a player opening the app was shown
     * Round 2's tee sheet: unpublished on Saturday for most, and the wrong tee
     * time with the wrong partners for a club that had drawn both rounds.
     */
    expect(currentPlayedRoundIndex(rounds("r1", "r2"), [], [])).toBe(0);
  });

  it("stays on Round 1 while Round 1 is being played", () => {
    const cards = [card("r1", started18)];
    expect(currentPlayedRoundIndex(rounds("r1", "r2"), cards, [])).toBe(0);
  });

  it("moves on once a card is opened on the next round", () => {
    const cards = [card("r1", started18), card("r2", started18)];
    expect(currentPlayedRoundIndex(rounds("r1", "r2"), cards, [])).toBe(1);
  });

  it("is not moved by a card row with no strokes on it", () => {
    // A scorecard row can exist before anyone has written on it. An empty one
    // is not evidence a round has started, and treating it as such would put
    // the answer straight back on the last round.
    const cards = [card("r1", started18), card("r2", blank)];
    expect(currentPlayedRoundIndex(rounds("r1", "r2"), cards, [])).toBe(0);
  });

  it("reads a bracket off its matches, which carry no scorecard", () => {
    // `currentRoundIndex` only looks at round-robin stages, so a knockout
    // falls through to here. The holes are on the match.
    const matches = [{ stageId: "r1", holes: JSON.stringify(["A", null]) }];
    expect(currentPlayedRoundIndex(rounds("r1", "r2"), [], matches)).toBe(0);
    expect(
      currentPlayedRoundIndex(rounds("r1", "r2"), [], [...matches, { stageId: "r2", holes: JSON.stringify(["B"]) }]),
    ).toBe(1);
  });

  it("rests on the final round once every round has been played", () => {
    const cards = [card("r1", started18), card("r2", started18), card("r3", started18)];
    expect(currentPlayedRoundIndex(rounds("r1", "r2", "r3"), cards, [])).toBe(2);
  });

  it("is unmoved by a single-round tournament", () => {
    expect(currentPlayedRoundIndex(rounds("r1"), [], [])).toBe(0);
    expect(currentPlayedRoundIndex(rounds("r1"), [card("r1", started18)], [])).toBe(0);
  });

  it("reports no round at all when the tournament has none", () => {
    expect(currentPlayedRoundIndex([], [], [])).toBe(-1);
  });

  it("ignores a card that belongs to no round", () => {
    // A side game's card carries no stageId. It says nothing about which round
    // the field is on, and must not be read as if it did.
    expect(currentPlayedRoundIndex(rounds("r1", "r2"), [card(null, started18)], [])).toBe(0);
  });

  it("ignores an unreadable card rather than throwing", () => {
    expect(currentPlayedRoundIndex(rounds("r1", "r2"), [card("r2", "not json")], [])).toBe(0);
  });
});
