import { describe, it, expect } from "vitest";
import { readSource } from "./source";
import { marginToHoles } from "@/lib/domain/match";
import { onBoard } from "@/lib/domain/board-hold";
import { finishedPairingPoints, forfeitPoints, forfeitThatCounts, meetingPoints, pairingFinished, type LeaguePointsSystem } from "@/lib/domain/league-meeting";
import { teamMatchPairingFromRow, teamMatchStandings } from "@/lib/domain/team-match-standings";
import { NO_NINES, ninesToKeep, resultOnlyColumn, type NineResult, type ResultOnly } from "@/lib/domain/result-only";

/**
 * A PHONED-IN FINAL RESULT IS READ BACK, AND COUNTS IN A TABLE WHEN IT IS FINISHED
 * (#1659 rebuilt on the team-match train #1637, 9 Dec 2026).
 *
 * Two rulings meet here. The Golf Pro's QS2 ruling (8 Dec): a Final result is a
 * winner and a margin, not a card, so a Nassau's nines are the ones the caller
 * GAVE, or they wait. The train's ruling (8 Dec): a table counts a pairing only
 * once it is FINISHED (`pairingFinished`), every column at once — never a point
 * beside Played 0. Together: a phoned-in Nassau whose nines wait is not
 * finished and puts nothing in the table, not even its overall; one whose nines
 * are given, or a halve (which needs none), is finished at once.
 *
 * Every pairing here starts as the STORED ROW — the card `marginToHoles` writes
 * and the mark `resultOnlyColumn` writes beside it, both as strings — and is read
 * the way the pairs' table reads it on every load (`teamMatchPairingFromRow`), so
 * what is under test is the result as it reads back after a reload.
 *
 * Worked by hand from the Rules (3.2a: a match is won by a lead greater than the
 * holes left, or after the 18th; a Nassau is three matches, a point each, halves
 * split), not by running the code. Invented sides: zz-Ann's pair (t1, side A)
 * and zz-Bea's pair (t2, side B).
 */

/** The row the Final result form stores: its card and its mark, as text. */
function storedRow(winner: NineResult, margin: string, nines: ResultOnly = NO_NINES, scoreStatus = "final") {
  const card = marginToHoles(winner, margin, 18);
  return {
    teamAId: "t1",
    teamBId: "t2",
    holes: JSON.stringify(card),
    resultOnly: resultOnlyColumn(card, ninesToKeep(winner, 18, nines)),
    scoreStatus,
  };
}

/** Read back as on a reload: held off the board if disputed, then the table's reading. */
const readBack = (row: ReturnType<typeof storedRow>, roundClosed: boolean) => teamMatchPairingFromRow(onBoard(row), roundClosed);

function table(row: ReturnType<typeof storedRow>, system: LeaguePointsSystem, roundClosed: boolean) {
  const rows = teamMatchStandings(["t1", "t2"], [readBack(row, roundClosed)], system);
  const t1 = rows.find((r) => r.teamId === "t1")!;
  const t2 = rows.find((r) => r.teamId === "t2")!;
  return { t1, t2 };
}

/** The interclub meeting's total for the same pairing, through `meetingPoints`. */
function meeting(row: ReturnType<typeof storedRow>, system: LeaguePointsSystem, roundClosed: boolean): [number, number] {
  const p = readBack(row, roundClosed);
  const scored = meetingPoints([{ parentA: "t1", parentB: "t2", holes: p.holes, resultOnly: p.resultOnly }], system, roundClosed);
  const of = (id: string) => scored.find((s) => s.teamId === id)?.points ?? 0;
  return [of("t1"), of("t2")];
}

describe("a phoned-in win: zz-Ann's pair 2 UP", () => {
  it("reads back as a Final result after a reload: the mark is there, and the card is the margin written out", () => {
    const p = readBack(storedRow("A", "2 UP"), false);
    expect(p.resultOnly).toEqual({ front: null, back: null });
    // 18 holes played, 2 up: the margin readers keep their answer from the stored card.
    expect(p.holes.filter((h) => h !== null)).toHaveLength(18);
  });

  it('"match": decided at the 18th, so finished — 1-0, Played 1 each, a W and an L, holes +2 / -2', () => {
    const { t1, t2 } = table(storedRow("A", "2 UP"), "match", false);
    expect([t1.points, t2.points]).toEqual([1, 0]);
    expect([t1.played, t2.played]).toEqual([1, 1]);
    expect([t1.wins, t2.losses]).toEqual([1, 1]);
    expect([t1.holesDiff, t2.holesDiff]).toEqual([2, -2]);
    expect(t1.waiting).toEqual([]);
    expect(meeting(storedRow("A", "2 UP"), "match", false)).toEqual([1, 0]);
  });

  it('"holes": (18 + 2) / 2 = 10 and (18 - 2) / 2 = 8 — the margin and the holes played, nothing else', () => {
    const { t1, t2 } = table(storedRow("A", "2 UP"), "holes", false);
    expect([t1.points, t2.points]).toEqual([10, 8]);
    expect(meeting(storedRow("A", "2 UP"), "holes", false)).toEqual([10, 8]);
  });

  it('"nassau", no nines given, round open: not finished — nothing in the table, not even the overall, and the row says why', () => {
    const row = storedRow("A", "2 UP");
    const { t1, t2 } = table(row, "nassau", false);
    expect([t1.points, t2.points]).toEqual([0, 0]);
    expect([t1.played, t2.played]).toEqual([0, 0]);
    expect([t1.wins, t2.losses]).toEqual([0, 0]);
    expect(t1.holesDiff).toBe(0);
    expect(t1.waiting).toEqual(["Not in the table yet. Waiting on the front and back nine."]);
    expect(t2.waiting).toEqual(["Not in the table yet. Waiting on the front and back nine."]);
    expect(meeting(row, "nassau", false)).toEqual([0, 0]);
  });

  it('"nassau", no nines given, round CLOSED: still not finished — a nine nobody reported is not a walk-in, and is never halved', () => {
    const row = storedRow("A", "2 UP");
    const p = readBack(row, true);
    expect(pairingFinished(p.holes, "nassau", null, true, p.resultOnly)).toBe(false);
    expect(finishedPairingPoints(p.holes, "nassau", null, true, 2, p.resultOnly)).toEqual([0, 0]);
    const { t1 } = table(row, "nassau", true);
    expect([t1.points, t1.played]).toEqual([0, 0]);
    expect(meeting(row, "nassau", true)).toEqual([0, 0]);
  });

  it('"nassau", front nine zz-Bea, back nine zz-Ann: all three decided, so finished — 2-1, Played 1, zz-Ann\'s pair the W', () => {
    // Front B (1 to B), back A (1 to A), overall A (1 to A): A 2, B 1.
    const row = storedRow("A", "2 UP", { front: "B", back: "A" });
    const { t1, t2 } = table(row, "nassau", false);
    expect([t1.points, t2.points]).toEqual([2, 1]);
    expect([t1.played, t2.played]).toEqual([1, 1]);
    expect([t1.wins, t2.losses]).toEqual([1, 1]);
    expect(t1.waiting).toEqual([]);
    expect(meeting(row, "nassau", false)).toEqual([2, 1]);
  });

  it("the control: the same card TAPPED (no mark) is read as golf — front halved, back 2 up to A — all three decided, 2.5-0.5", () => {
    const tapped = { ...storedRow("A", "2 UP"), resultOnly: "" };
    expect(readBack(tapped, false).resultOnly).toBeNull();
    const { t1, t2 } = table(tapped, "nassau", false);
    expect([t1.points, t2.points]).toEqual([2.5, 0.5]);
  });

  it("the control: a result in dispute is held off the board — no holes, the mark lapses with them, nothing counts and nothing waits", () => {
    const held = storedRow("A", "2 UP", NO_NINES, "disputed");
    expect(readBack(held, false).resultOnly).toBeNull();
    const { t1 } = table(held, "nassau", true);
    expect([t1.points, t1.played]).toEqual([0, 0]);
    expect(t1.waiting).toEqual([]);
  });
});

describe("a phoned-in halve in a Nassau", () => {
  it("needs no nines: all square after 18 means both nines halved or one each, so it is finished at once at 1.5-1.5", () => {
    // Both nines halved: 0.5 + 0.5 + 0.5 each. One nine each: 1 + 0 + 0.5 each. Either way 1.5-1.5.
    const row = storedRow("H", "");
    const p = readBack(row, false);
    expect(p.resultOnly).toEqual({ front: null, back: null });
    expect(pairingFinished(p.holes, "nassau", null, false, p.resultOnly)).toBe(true);
    const { t1, t2 } = table(row, "nassau", false);
    expect([t1.points, t2.points]).toEqual([1.5, 1.5]);
    expect([t1.played, t2.played]).toEqual([1, 1]);
    expect([t1.halved, t2.halved]).toEqual([1, 1]);
    expect([t1.wins, t1.losses]).toEqual([0, 0]);
    expect(t1.holesDiff).toBe(0);
    expect(t1.waiting).toEqual([]);
    expect(meeting(row, "nassau", false)).toEqual([1.5, 1.5]);
  });

  it("nines sent with a halve are not kept (they net to nothing), and the round's close changes nothing", () => {
    const row = storedRow("H", "", { front: "A", back: "B" });
    expect(readBack(row, true).resultOnly).toEqual({ front: null, back: null });
    const { t1, t2 } = table(row, "nassau", true);
    expect([t1.points, t2.points]).toEqual([1.5, 1.5]);
    expect(meeting(row, "nassau", true)).toEqual([1.5, 1.5]);
  });
});

describe("a forfeit stored on a phoned-in Nassau (Golf Pro ruling, 9 Dec 2026: the nines WAIT, never dropped)", () => {
  it("is ignored: the result was decided and its nines were played, so nothing is conceded and nothing goes to the other side", () => {
    // Worked by hand: Rule 3.2b(1) allows a concession only before the match is decided. zz-Ann's pair won 2 UP, so a
    // forfeit by zz-Ann's pair later concedes nothing. Counting it would hand zz-Bea's pair the two waiting nines and
    // the overall (0-3), on golf nobody reported. The pairing still waits for its nines: 0-0, not finished.
    const p = readBack(storedRow("A", "2 UP"), true);
    expect(forfeitThatCounts(p.holes, "nassau", "A", p.resultOnly)).toBeNull();
    expect(forfeitThatCounts(p.holes, "nassau", "B", p.resultOnly)).toBeNull();
    expect(pairingFinished(p.holes, "nassau", "A", true, p.resultOnly)).toBe(false);
    expect(finishedPairingPoints(p.holes, "nassau", "A", true, 2, p.resultOnly)).toEqual([0, 0]);
    expect(forfeitPoints(p.holes, "nassau", "A", 2, p.resultOnly)).toEqual([1, 0]);
  });

  it("the control: the same forfeit on a TAPPED card with the back nine still live counts, and concedes what is undecided", () => {
    // 6&5 at the 13th on a tapped card (no mark): front A 3 up, back A 3 up with five to play (live), overall A. B forfeits:
    // the back nine, still undecided, is conceded to A: 3-0.
    const card: (string | null)[] = [..."AAAHHHHHHAAAH".split(""), null, null, null, null, null];
    const holes = card as Parameters<typeof forfeitThatCounts>[0];
    expect(forfeitThatCounts(holes, "nassau", "B", null)).toBe("B");
    expect(finishedPairingPoints(holes, "nassau", "B", false, 2, null)).toEqual([3, 0]);
  });
});

describe("resultOnly is REQUIRED wherever a table decides a pairing (QA MUST on #1659), as roundClosed is", () => {
  // A default of null compiles a caller that forgot it, and that caller reads the card `marginToHoles` invented (QS2).
  const src = readSource("src/lib/domain/league-meeting.ts");
  const params = (name: string) => {
    const at = src.indexOf(`export function ${name}(`);
    expect(at, `${name} is exported`).toBeGreaterThan(-1);
    return src.slice(at, src.indexOf("{", src.indexOf(")", src.indexOf("resultOnly", at))));
  };

  for (const name of ["pairingFinished", "finishedPairingPoints", "forfeitThatCounts", "forfeitPoints"]) {
    it(`${name} takes resultOnly with no default`, () => {
      const p = params(name);
      expect(p).toMatch(/resultOnly: ResultOnly \| null,?\s*\)/);
      expect(p).not.toMatch(/resultOnly[^,)]*=/);
    });
  }

  it("PairingResult and TeamMatchPairing carry it as a required field", () => {
    expect(src).toMatch(/\n  resultOnly: ResultOnly \| null;/);
    expect(readSource("src/lib/domain/team-match-standings.ts")).toMatch(/\n  resultOnly: ResultOnly \| null;/);
  });

  it("the control: pairingPoints, the arithmetic as it stands, keeps its default and the check sees it", () => {
    const at = src.indexOf("export function pairingPoints(");
    expect(src.slice(at, src.indexOf("): [number, number]", at))).toMatch(/resultOnly: ResultOnly \| null = null/);
  });
});
