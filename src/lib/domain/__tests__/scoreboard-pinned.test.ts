/**
 * `scoreboard.ts` pinned for the mutation run (2026-12-08, slice 3). Tests only.
 *
 * What a hand-hung board prints is worked from how a printed board reads: a
 * surname in capitals, "T3" for a shared third, "F" once the card is in, "–"
 * before a shot, red/ringed under par and boxed over par. Names are invented.
 *
 * SURVIVORS NAMED EQUIVALENT (Stryker, 2026-12-08; 184 mutants):
 *  - L37 `n.trim().split(/\s+/).filter(Boolean)` losing the `.filter(Boolean)`, the `.trim()` or the `+`:
 *    each of the three is covered by another (an empty piece left by a stray space is dropped by the filter;
 *    the trim only exists to avoid that empty piece), so no input changes. The mutant that drops all of them
 *    (`n`) is killed.
 *  - L178 `rows.length > 0` becoming `true` or `>= 0`: with no rows, `every` is true and returns `[]`, which
 *    is also what the rest of the function returns for no rows.
 *  - L155 `row.roundHoles > 0` becoming `>= 0`: guarded by `row.roundHoles &&`, so 0 never reaches it and a
 *    negative one fails `>= 0` as it fails `> 0`.
 */
import { describe, it, expect } from "vitest";
import {
  boardNames,
  heroHeadline,
  leadersWithYou,
  positionLabel,
  thruTile,
  tileMark,
  todaysThru,
} from "../scoreboard";

describe("surnames as painted on a board", () => {
  it("is the last word, upper-cased", () => {
    expect(boardNames(["Ann Zzmarsh", "bo zzquill"])).toEqual(["ZZMARSH", "ZZQUILL"]);
  });
  it("tells two of one surname apart by first initial, and only those two", () => {
    expect(boardNames(["sam Zzkim", "Jo Zzkim", "Ann Zzmarsh"])).toEqual(["S. ZZKIM", "J. ZZKIM", "ZZMARSH"]);
  });
  it("a three-part name still shows its last word and the first initial", () => {
    expect(boardNames(["Ann Marie Zzkim", "Bo Zzkim"])).toEqual(["A. ZZKIM", "B. ZZKIM"]);
  });
  it("a single name keeps itself, even when shared", () => {
    expect(boardNames(["Zzcher", "Zzcher"])).toEqual(["ZZCHER", "ZZCHER"]);
    expect(boardNames(["zzcher"])).toEqual(["ZZCHER"]);
  });
  it("trims and tolerates extra spaces; a blank name is a dash", () => {
    expect(boardNames(["  Ann   Zzmarsh  ", "", "   "])).toEqual(["ZZMARSH", "—", "—"]);
  });
  it("two blanks do not make a shared surname", () => {
    expect(boardNames(["", ""])).toEqual(["—", "—"]);
  });
});

describe("the big number's headline", () => {
  it("is YOUR CARD over one round, in capitals", () => {
    expect(heroHeadline({ scoreLabel: "Final · +2", holesOwed: 18, roundHoles: 18 })).toBe("YOUR CARD · FINAL · +2");
    expect(heroHeadline({ scoreLabel: "thru 9", holesOwed: 18, roundHoles: 18 })).toBe("YOUR CARD · THRU 9");
  });
  it("falls back to holes in, or Not started, when there is no label", () => {
    expect(heroHeadline({ filled: 7, holesOwed: 18, roundHoles: 18 })).toBe("YOUR CARD · 7 IN");
    expect(heroHeadline({ filled: 0, holesOwed: 18, roundHoles: 18 })).toBe("YOUR CARD · 0 IN");
    expect(heroHeadline({ holesOwed: 18, roundHoles: 18 })).toBe("YOUR CARD · NOT STARTED");
    expect(heroHeadline({ scoreLabel: null, holesOwed: 18, roundHoles: 18 })).toBe("YOUR CARD · NOT STARTED");
  });
  it("a label wins over the filled count", () => {
    expect(heroHeadline({ scoreLabel: "E", filled: 3, holesOwed: 18, roundHoles: 18 })).toBe("YOUR CARD · E");
  });
  it("is YOUR TOTAL only when the standing covers MORE holes than the round has", () => {
    expect(heroHeadline({ scoreLabel: "Final · 132", holesOwed: 72, roundHoles: 18, thru: 36, tournamentOver: true })).toBe(
      "YOUR TOTAL · 72 HOLES · FINAL · 132",
    );
    // equal holes: still a card
    expect(heroHeadline({ scoreLabel: "Final · 70", holesOwed: 18, roundHoles: 18 })).toBe("YOUR CARD · FINAL · 70");
    // a round with no holes known cannot be called a total
    expect(heroHeadline({ scoreLabel: "Final · 70", holesOwed: 36, roundHoles: 0 })).toBe("YOUR CARD · FINAL · 70");
  });
  it("a complete total in a tournament not yet over says SO FAR, keeping what follows the first word", () => {
    expect(heroHeadline({ scoreLabel: "Final · 132", holesOwed: 36, roundHoles: 18, thru: 36 })).toBe(
      "YOUR TOTAL · 36 HOLES · SO FAR · 132",
    );
    expect(heroHeadline({ scoreLabel: "Final · +4 · gross", holesOwed: 36, roundHoles: 18, thru: 36 })).toBe(
      "YOUR TOTAL · 36 HOLES · SO FAR · +4 · GROSS",
    );
  });
  it("thru exactly equal to the holes owed counts as complete; one short does not", () => {
    expect(heroHeadline({ scoreLabel: "Final · 50", holesOwed: 36, roundHoles: 18, thru: 36 })).toContain("SO FAR");
    expect(heroHeadline({ scoreLabel: "Final · 50", holesOwed: 36, roundHoles: 18, thru: 35 })).toBe(
      "YOUR TOTAL · 36 HOLES · FINAL · 50",
    );
    expect(heroHeadline({ scoreLabel: "Final · 50", holesOwed: 36, roundHoles: 18 })).toBe("YOUR TOTAL · 36 HOLES · FINAL · 50");
  });
  it("once the tournament is over the label stands as it is", () => {
    expect(heroHeadline({ scoreLabel: "Final · 50", holesOwed: 36, roundHoles: 18, thru: 36, tournamentOver: true })).toBe(
      "YOUR TOTAL · 36 HOLES · FINAL · 50",
    );
    expect(heroHeadline({ scoreLabel: "Final · 50", holesOwed: 36, roundHoles: 18, thru: 36, tournamentOver: false })).toContain("SO FAR");
  });
  it("a one-word label that is complete so far becomes just SO FAR", () => {
    expect(heroHeadline({ scoreLabel: "Final", holesOwed: 36, roundHoles: 18, thru: 36 })).toBe("YOUR TOTAL · 36 HOLES · SO FAR");
  });
});

describe("a position, with its T", () => {
  const field = [
    { rank: 1, ranked: true, started: true },
    { rank: 3, ranked: true, started: true },
    { rank: 3, ranked: true, started: true },
    { rank: 5, ranked: true, started: false },
    { rank: 5, ranked: true, started: false },
    { rank: 0, ranked: true, started: true },
    { rank: 0, ranked: true, started: true },
    { rank: 7, ranked: false, started: true },
  ];
  it("a solo place is bare, a shared one has the T", () => {
    expect(positionLabel(field[0], field)).toBe("1");
    expect(positionLabel(field[1], field)).toBe("T3");
  });
  it("has a dash without a position: not started, not ranked, or no rank", () => {
    expect(positionLabel(field[3], field)).toBe("–");
    expect(positionLabel(field[5], field)).toBe("–");
    expect(positionLabel(field[7], field)).toBe("–");
    expect(positionLabel({ rank: -1, ranked: true, started: true }, field)).toBe("–");
  });
  it("two who have not started are not level with each other", () => {
    expect(positionLabel({ rank: 5, ranked: true, started: true }, field)).toBe("5");
  });
});

describe("today's thru", () => {
  it("is the tournament count for a one-round row", () => {
    expect(todaysThru({ thru: 14, holesOwed: 18 }, 18)).toEqual({ thru: 14, owed: 18 });
  });
  it("is the round's own count where the row carries it", () => {
    expect(todaysThru({ thru: 27, holesOwed: 36, roundThru: 9, roundHoles: 18 }, 18)).toEqual({ thru: 9, owed: 18 });
  });
  it("owes the round's holes if known, else the board's holes", () => {
    expect(todaysThru({ thru: 27, holesOwed: 36, roundThru: 9, roundHoles: 9 }, 18)).toEqual({ thru: 9, owed: 9 });
    expect(todaysThru({ thru: 27, holesOwed: 36, roundThru: 9 }, 18)).toEqual({ thru: 9, owed: 18 });
    expect(todaysThru({ thru: 27, holesOwed: 36, roundThru: 9, roundHoles: 0 }, 18)).toEqual({ thru: 9, owed: 18 });
  });
  it("a round with nothing on today's card is thru 0 of the round, not the tournament", () => {
    expect(todaysThru({ thru: 18, holesOwed: 36, roundThru: 0, roundHoles: 18 }, 18)).toEqual({ thru: 0, owed: 18 });
  });
  it("a player out of the round keeps the tournament count: cut, withdrew, disqualified", () => {
    const base = { thru: 36, holesOwed: 72, roundThru: 0, roundHoles: 18 };
    expect(todaysThru({ ...base, missedCut: "cut" }, 18)).toEqual({ thru: 36, owed: 72 });
    expect(todaysThru({ ...base, withdrew: true }, 18)).toEqual({ thru: 36, owed: 72 });
    expect(todaysThru({ ...base, disqualified: true }, 18)).toEqual({ thru: 36, owed: 72 });
  });
  it("a missed closed round is out of today only when today's card is empty too", () => {
    expect(todaysThru({ thru: 18, holesOwed: 27, roundThru: 0, roundHoles: 9, missedRound: "2" }, 9)).toEqual({ thru: 18, owed: 27 });
    expect(todaysThru({ thru: 18, holesOwed: 27, roundThru: 9, roundHoles: 9, missedRound: "2" }, 9)).toEqual({ thru: 9, owed: 9 });
    // missed a round with no round count at all: tournament count
    expect(todaysThru({ thru: 18, holesOwed: 27, missedRound: "2" }, 9)).toEqual({ thru: 18, owed: 27 });
  });
  it("a round with a negative or missing hole count owes the board's holes", () => {
    expect(todaysThru({ thru: 27, holesOwed: 36, roundThru: 9, roundHoles: -5 }, 18)).toEqual({ thru: 9, owed: 18 });
  });
  it("owes the board's holes when the row's holesOwed is zero", () => {
    expect(todaysThru({ thru: 4, holesOwed: 0 }, 18)).toEqual({ thru: 4, owed: 18 });
    expect(todaysThru({ thru: 4, holesOwed: -1 }, 18)).toEqual({ thru: 4, owed: 18 });
  });
});

describe("the THRU tile", () => {
  it("is a dash before a shot, or for an absent player", () => {
    expect(thruTile({ thru: 0, holesOwed: 18 }, 18)).toBe("–");
    expect(thruTile({ thru: 12, holesOwed: 18, absent: true }, 18)).toBe("–");
  });
  it("is the holes played, then F the moment the card is in", () => {
    expect(thruTile({ thru: 1, holesOwed: 18 }, 18)).toBe("1");
    expect(thruTile({ thru: 17, holesOwed: 18 }, 18)).toBe("17");
    expect(thruTile({ thru: 18, holesOwed: 18 }, 18)).toBe("F");
  });
  it("reads today's round, not the tournament: a player on the 9th of round 2 is thru 9", () => {
    expect(thruTile({ thru: 27, holesOwed: 36, roundThru: 9, roundHoles: 18 }, 18)).toBe("9");
    expect(thruTile({ thru: 36, holesOwed: 36, roundThru: 18, roundHoles: 18 }, 18)).toBe("F");
  });
  it("nothing returned in the tournament is a dash whatever the round count says", () => {
    expect(thruTile({ thru: 0, holesOwed: 36, roundThru: 5, roundHoles: 18 }, 18)).toBe("–");
    expect(thruTile({ thru: -1, holesOwed: 36, roundThru: 5, roundHoles: 18 }, 18)).toBe("–");
  });
  it("a player yet to start round 2 is a dash although they finished round 1", () => {
    expect(thruTile({ thru: 18, holesOwed: 36, roundThru: 0, roundHoles: 18 }, 18)).toBe("–");
  });
  it("a withdrawn player reads against the tournament count", () => {
    expect(thruTile({ thru: 14, holesOwed: 18, roundThru: 14, roundHoles: 18, withdrew: true }, 18)).toBe("14");
    expect(thruTile({ thru: 18, holesOwed: 18, roundThru: 0, roundHoles: 18, missedCut: "cut" }, 18)).toBe("F");
  });
});

describe("who hangs on the small board", () => {
  const rows = [
    { id: "zz-1" },
    { id: "zz-2" },
    { id: "zz-3" },
    { id: "zz-4" },
    { id: "zz-5" },
  ];
  it("is the top N in board order, with no gap, when you are among them", () => {
    expect(leadersWithYou(rows, "zz-2", 3)).toEqual([
      { row: rows[0], gap: false },
      { row: rows[1], gap: false },
      { row: rows[2], gap: false },
    ]);
    expect(leadersWithYou(rows, "zz-3", 3).map((t) => t.row.id)).toEqual(["zz-1", "zz-2", "zz-3"]);
  });
  it("adds you at the end with a gap when you are further down", () => {
    expect(leadersWithYou(rows, "zz-5", 3)).toEqual([
      { row: rows[0], gap: false },
      { row: rows[1], gap: false },
      { row: rows[2], gap: false },
      { row: rows[4], gap: true },
    ]);
    expect(leadersWithYou(rows, "zz-4", 3).at(-1)).toEqual({ row: rows[3], gap: true });
  });
  it("is just the leaders when you are not on the board, or you are nobody", () => {
    expect(leadersWithYou(rows, "zz-nobody", 2).map((t) => t.row.id)).toEqual(["zz-1", "zz-2"]);
    expect(leadersWithYou(rows, "", 2).map((t) => t.row.id)).toEqual(["zz-1", "zz-2"]);
  });
  it("is nobody while every row is unranked, but is taken as it comes when rows do not say", () => {
    const unranked = rows.map((r) => ({ ...r, ranked: false }));
    expect(leadersWithYou(unranked, "zz-1", 3)).toEqual([]);
    const some = [{ id: "zz-1", ranked: false }, { id: "zz-2", ranked: true }];
    expect(leadersWithYou(some, "zz-9", 3).map((t) => t.row.id)).toEqual(["zz-1", "zz-2"]);
    expect(leadersWithYou(rows, "zz-9", 3)).toHaveLength(3);
    expect(leadersWithYou([], "zz-1", 3)).toEqual([]);
  });
  it("a limit of 0 hangs only you", () => {
    expect(leadersWithYou(rows, "zz-2", 0)).toEqual([{ row: rows[1], gap: true }]);
  });
});

describe("how a hole's tile is marked", () => {
  it("is under for a birdie or better, over for a bogey or worse, par on par", () => {
    expect(tileMark(3, 4)).toBe("under");
    expect(tileMark(2, 4)).toBe("under");
    expect(tileMark(5, 4)).toBe("over");
    expect(tileMark(4, 4)).toBe("par");
  });
  it("is blank without a score, and 0 is a score", () => {
    expect(tileMark(null, 4)).toBe("blank");
    expect(tileMark(undefined, 4)).toBe("blank");
    expect(tileMark(0, 4)).toBe("under");
  });
  it("is never called a birdie against a par the round does not have", () => {
    expect(tileMark(3, undefined)).toBe("par");
    expect(tileMark(3, 0)).toBe("par");
    expect(tileMark(7, 0)).toBe("par");
  });
});
