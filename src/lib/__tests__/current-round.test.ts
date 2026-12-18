import { describe, it, expect } from "vitest";
import {
  currentDatedRoundIndex,
  currentPlayedRoundIndex,
  currentRoundIndex,
  hasAnyHole,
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

const m = (stageId: string, holes: string, more: { forfeitedBy?: string; absentSide?: string } = {}) => ({ stageId, holes, startHole: 1, ...more });
const stages = (...ids: string[]) => ids.map((id) => ({ id, closedAt: null as Date | null }));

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
    expect(currentRoundIndex(rr, matches)).toBe(0);
  });

  it("stays on Round 1 while any of its matches is unplayed", () => {
    const rr = stages("r1", "r2");
    const matches = [m("r1", over), m("r1", empty), m("r2", empty)];
    expect(currentRoundIndex(rr, matches)).toBe(0);
  });

  it("stays on Round 1 with a hole in every match of it, and while one is still out", () => {
    // F-RR-NEXT: this answered Round 2 as soon as the last match of Round 1 had its first hole in.
    const rr = stages("r1", "r2");
    expect(currentRoundIndex(rr, [m("r1", played), m("r1", played), m("r2", empty), m("r2", empty)])).toBe(0);
    expect(currentRoundIndex(rr, [m("r1", over), m("r1", played), m("r2", empty), m("r2", empty)])).toBe(0);
  });

  it("moves on once every match in the round is over", () => {
    const rr = stages("r1", "r2");
    const matches = [m("r1", over), m("r1", over), m("r2", empty)];
    expect(currentRoundIndex(rr, matches)).toBe(1);
  });

  it("counts a conceded match, and one neither pair came to, as over", () => {
    const rr = stages("r1", "r2");
    const next = m("r2", empty);
    expect(currentRoundIndex(rr, [m("r1", over), m("r1", empty, { forfeitedBy: "pa" }), next])).toBe(1);
    expect(currentRoundIndex(rr, [m("r1", over), m("r1", empty, { absentSide: "both" }), next])).toBe(1);
    // CONTROL: one pair not there, and the match still to be played.
    expect(currentRoundIndex(rr, [m("r1", over), m("r1", empty, { absentSide: "pa" }), next])).toBe(0);
  });

  it("goes with the field when a match is never finished: more than half out on Round 2", () => {
    const rr = stages("r1", "r2");
    const first = [m("r1", over), m("r1", played)];
    expect(currentRoundIndex(rr, [...first, m("r2", played), m("r2", empty)]), "exactly half").toBe(0);
    expect(currentRoundIndex(rr, [...first, m("r2", played), m("r2", played)])).toBe(1);
    // Never touched holds nobody either, and it used to hold the tournament for good.
    expect(currentRoundIndex(rr, [m("r1", over), m("r1", empty), m("r2", played), m("r2", played)])).toBe(1);
  });

  it("moves on when the committee closes Round 1 with a match unfinished", () => {
    const rr = stages("r1", "r2");
    rr[0].closedAt = new Date("2026-06-13T18:00:00Z");
    expect(currentRoundIndex(rr, [m("r1", over), m("r1", played), m("r2", empty)])).toBe(1);
  });

  it("goes one round at a time through a series of three", () => {
    const rr = stages("r1", "r2", "r3");
    expect(currentRoundIndex(rr, [m("r1", over), m("r2", empty), m("r3", empty)])).toBe(1);
    expect(currentRoundIndex(rr, [m("r1", over), m("r2", played), m("r3", empty)])).toBe(1);
    expect(currentRoundIndex(rr, [m("r1", over), m("r2", over), m("r3", empty)])).toBe(2);
  });

  it("rests on the last generated round when the tournament is finished", () => {
    // Nothing left to play: a completed event must still show its final
    // standings rather than falling back to Round 1.
    const rr = stages("r1", "r2");
    const matches = [m("r1", over), m("r2", over)];
    expect(currentRoundIndex(rr, matches)).toBe(1);
  });

  it("skips a round that has not been drawn yet", () => {
    // A cut-gated round has no matches until the cut is taken. It is not the
    // round being played, and landing on it is what "No matches yet" was.
    const rr = stages("r1", "r2", "r3");
    expect(currentRoundIndex(rr, [m("r1", over), m("r2", empty)])).toBe(1);
    // Nothing drawn after it: the round just finished is still the one shown.
    expect(currentRoundIndex(rr, [m("r1", over)])).toBe(0);
  });

  it("reports no round at all when nothing has been generated", () => {
    expect(currentRoundIndex(stages("r1", "r2"), [])).toBe(-1);
    expect(currentRoundIndex([], [])).toBe(-1);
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
