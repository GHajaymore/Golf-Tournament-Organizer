import { describe, it, expect } from "vitest";
import { readSource } from "./source";
import { marginToHoles } from "@/lib/domain/match";
import { onBoard } from "@/lib/domain/board-hold";
import { finishedPairingPoints, meetingPoints, pairingFinished, pairingWinner, storedNineUnfinished, type LeaguePointsSystem } from "@/lib/domain/league-meeting";
import { teamMatchPairingFromRow, teamMatchStandings } from "@/lib/domain/team-match-standings";
import { NO_NINES, ninesToKeep, resultOnlyColumn, type NineResult, type ResultOnly } from "@/lib/domain/result-only";
import { pairingCard } from "./pairing-card";

/**
 * A PHONED-IN FINAL RESULT IS READ BACK, AND COUNTS IN A TABLE WHEN IT IS FINISHED
 * (#1659 rebuilt on the team-match train #1637, 9 Dec 2026).
 *
 * Two rulings meet here. The Golf Pro's QS2 ruling (8 Dec): a Final result is a
 * winner and a margin, not a card, so a Nassau's nines are the ones the caller
 * GAVE, or they wait. The train's ruling (8 Dec): a table counts a pairing only
 * once it is FINISHED (`pairingFinished`), every column at once — never a point
 * beside Played 0. Together, until 25 Dec: a phoned-in Nassau whose nines waited
 * put nothing in the table. The Golf Pro's ruling of 25 Dec 2026 replaced that: the
 * match is over, so it is finished at once and its overall point counts; each nine
 * counts when it is given, or when the result proves it. The whole of that ruling is
 * `a-nine-nobody-gave-is-nobodys.test.ts`.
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
function storedRow(winner: NineResult, margin: string, nines: ResultOnly = NO_NINES, scoreStatus = "final", forfeitedBy = "") {
  const card = marginToHoles(winner, margin, 18);
  return {
    teamAId: "t1",
    teamBId: "t2",
    holes: JSON.stringify(card),
    resultOnly: resultOnlyColumn(card, ninesToKeep(winner, 18, nines)),
    scoreStatus,
    forfeitedBy,
    absentSide: "",
  };
}

/** Read back as on a reload: held off the board if disputed, then the table's reading. */
const readBack = (row: ReturnType<typeof storedRow>, roundClosed: boolean, wentOff = 1) =>
  teamMatchPairingFromRow(onBoard(row), { wentOff, roundClosed, rule: "to-the-closeout", weekHoles: 18, event: { status: "live", completedAt: null } });

function table(row: ReturnType<typeof storedRow>, system: LeaguePointsSystem, roundClosed: boolean, wentOff = 1) {
  const rows = teamMatchStandings(["t1", "t2"], [readBack(row, roundClosed, wentOff)], [], system);
  const t1 = rows.find((r) => r.teamId === "t1")!;
  const t2 = rows.find((r) => r.teamId === "t2")!;
  return { t1, t2 };
}

/** The interclub meeting's total for the same pairing, through `meetingPoints`. */
function meeting(row: ReturnType<typeof storedRow>, system: LeaguePointsSystem, roundClosed: boolean, wentOff = 1): [number, number] {
  const scored = meetingPoints([{ ...readBack(row, roundClosed, wentOff), parentA: "t1", parentB: "t2" }], system);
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

  it('"nassau", no nines given, round open: the match is over, so the overall counts in every column, and the row says what waits', () => {
    const row = storedRow("A", "2 UP");
    const { t1, t2 } = table(row, "nassau", false);
    expect([t1.points, t2.points]).toEqual([1, 0]);
    expect([t1.played, t2.played]).toEqual([1, 1]);
    expect([t1.wins, t2.losses]).toEqual([1, 1]);
    expect([t1.holesDiff, t2.holesDiff]).toEqual([2, -2]);
    expect(t1.waiting).toEqual(["Overall counted. Waiting on the front and back nine."]);
    expect(t2.waiting).toEqual(["Overall counted. Waiting on the front and back nine."]);
    expect(meeting(row, "nassau", false)).toEqual([1, 0]);
  });

  it('"nassau", no nines given, round CLOSED: the same — a nine nobody reported is not a walk-in, and is never halved', () => {
    const row = storedRow("A", "2 UP");
    const p = readBack(row, true);
    expect(pairingFinished(p, "nassau")).toBe(true);
    expect(finishedPairingPoints(p, "nassau")).toEqual([1, 0]);
    const { t1 } = table(row, "nassau", true);
    expect([t1.points, t1.played]).toEqual([1, 1]);
    expect(t1.waiting).toEqual(["Overall counted. Waiting on the front and back nine."]);
    expect(meeting(row, "nassau", true)).toEqual([1, 0]);
  });

  it("the question asked before a round is closed does not count it: closing halves nothing here, so it may not say so", () => {
    expect(storedNineUnfinished(storedRow("A", "6&5"), 1)).toBe(false);
    // CONTROL: the same result tapped to the 13th and left there. Its back nine IS halved by the close.
    expect(storedNineUnfinished({ ...storedRow("A", "6&5"), resultOnly: "" }, 1)).toBe(true);
  });

  it("a group that went off the 10th: the result is the result, 5&4, whatever hole it was finished on", () => {
    // Off the 10th, five up with four to play is after 14 holes. The stored card is written out from the 1st; read from
    // the 10th its blanks would be in the middle and the match would look unfinished.
    for (const system of ["match", "holes", "holes-and-match"] as const) {
      const off = (hole: number) => [table(storedRow("A", "5&4"), system, false, hole), meeting(storedRow("A", "5&4"), system, false, hole)];
      expect(off(10), system).toEqual(off(1));
      expect(table(storedRow("A", "5&4"), system, false, 10).t1.played, system).toBe(1);
    }
    expect(meeting(storedRow("A", "5&4"), "holes", false, 10)).toEqual([9.5, 4.5]);
    // And so for a caller that hands on the group's own tee beside the mark: 5&4 is still over, after fourteen holes.
    const raw = pairingCard(marginToHoles("A", "5&4", 18), { startHole: 10, resultOnly: NO_NINES });
    expect(finishedPairingPoints(raw, "holes")).toEqual([9.5, 4.5]);
    expect(meeting(storedRow("A", "5&4", { front: "H", back: "A" }), "nassau", false, 10)).toEqual([2.5, 0.5]);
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
    expect(pairingFinished(p, "nassau")).toBe(true);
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

describe("a forfeit stored on a phoned-in Nassau (Golf Pro ruling, 9 Dec 2026: the nines WAIT, never conceded)", () => {
  it("is ignored: the result was decided and its nines were played, so nothing is conceded and nothing goes to the other side", () => {
    // Worked by hand: Rule 3.2b(1) allows a concession only before the match is decided. zz-Ann's pair won 2 UP, so a
    // forfeit by zz-Ann's pair later concedes nothing. Counting it would hand zz-Bea's pair the two waiting nines and
    // the overall (0-3), on golf nobody reported. The overall is zz-Ann's pair's, 1-0, and the nines wait.
    for (const gone of ["t1", "t2"]) {
      const p = readBack(storedRow("A", "2 UP", NO_NINES, "final", gone), true);
      expect(p.forfeitedBy, "the forfeit is on the row").toBe(gone === "t1" ? "A" : "B");
      expect(pairingFinished(p, "nassau")).toBe(true);
      expect(finishedPairingPoints(p, "nassau")).toEqual([1, 0]);
      expect(finishedPairingPoints(p, "match")).toEqual([1, 0]);
      expect(pairingWinner(p, "match")).toBe("A");
    }
  });

  it("the control: the same forfeit on a TAPPED card with the back nine still live counts, and concedes what is undecided", () => {
    // 6&5 at the 13th on a tapped card (no mark): front A 3 up, back A 3 up with five to play (live), overall A. B forfeits:
    // the back nine, still undecided, is conceded to A: 3-0.
    const card: (string | null)[] = [..."AAAHHHHHHAAAH".split(""), null, null, null, null, null];
    const p = pairingCard(card as Parameters<typeof pairingCard>[0], { forfeitedBy: "B" });
    expect(finishedPairingPoints(p, "nassau")).toEqual([3, 0]);
    expect(finishedPairingPoints({ ...p, forfeitedBy: null }, "nassau"), "still live without it").toEqual([0, 0]);
  });
});

describe("what decides a pairing is REQUIRED, so a table written later cannot read the invented card (QA MUST on #1659)", () => {
  it("PairingCard asks for every one of them, with no optional field", () => {
    const src = readSource("src/lib/domain/league-meeting.ts");
    const at = src.indexOf("export interface PairingCard {");
    const body = src.slice(at, src.indexOf("\n}", at));
    for (const field of ["holes", "startHole", "rule", "roundClosed", "forfeitedBy", "weekHoles", "resultOnly", "resultsFinal"]) expect(body).toContain(`\n  ${field}: `);
    expect(body).not.toMatch(/\w\?:/);
    // CONTROL: the check sees an optional field.
    expect("  resultOnly?: ResultOnly | null;").toMatch(/\w\?:/);
  });
});
