import { describe, expect, it } from "vitest";
import { absenceWritten, BOTH_ABSENT } from "@/lib/domain/absent-pair";
import { nassauNets } from "@/lib/domain/derived-games";
import { leagueHolesRuleFor, pairingFinished, pairingSettled, pointsCorrectedLine } from "@/lib/domain/league-meeting";
import { marginToHoles } from "@/lib/domain/match";
import { legsEndingOf } from "@/lib/domain/match-ending";
import { ninesNobodyGave, type MatchOfTheRound } from "@/lib/domain/nines-the-close-halves";
import {
  nassauPointsWaitingWords,
  ninesKnown,
  ninesRefusal,
  ninesToKeep,
  readResultOnly,
  resultOnlyColumn,
  savedWithNinesWords,
  NO_NINES,
  type NineResult,
  type ResultOnly,
} from "@/lib/domain/result-only";
import { MATCH_ENDINGS_FROM, type CompletedOn } from "@/lib/domain/rule-dates";
import { teamMatchPairingFromRow, teamMatchStandings } from "@/lib/domain/team-match-standings";
import type { HoleResult } from "@/lib/domain/types";
import { endingWith } from "./match-endings";

/**
 * A NASSAU NINE NOBODY GAVE IS NOBODY'S, IN THE TABLE AND IN THE MONEY (the Golf Pro's ruling, 25 Dec 2026).
 *
 * THE FAULT: a match entered as a Final result without its nines scored 0-0 in a Nassau league's final table for good, though somebody had
 * won it. Its eighteen paid at once in the money, so the table and the money said two things of one match.
 *
 * The rows are the ruling's own table, numbered as it numbers them, and every figure is copied from it, none from the app. A beat B unless
 * said; a point a leg, shared where it is halved; ten a leg, so `money` is A's net. Each row starts as the match is STORED, and is read by
 * the pairs' table and by the settle-up. Row 9 is a refusal, and has its own test. Row 6 reads as row 1 does (the Golf Product Lead, 26 Dec 2026): see it below.
 */

const [A, B] = ["zz-pair-a", "zz-pair-b"];
const n = null;
const names = { a: "zz-Ann", b: "zz-Bea" };
const LIVE: CompletedOn = { status: "live", completedAt: null };
const FINAL: CompletedOn = { status: "completed", completedAt: new Date(MATCH_ENDINGS_FROM.getTime() + 3_600_000) };
/** Completed on 20 December, before the rule began. */
const BEFORE: CompletedOn = { status: "completed", completedAt: new Date("2026-12-20T18:00:00Z") };

const row = (over: { holes: string; resultOnly?: string; forfeitedBy?: string; absentSide?: string }) => ({
  playerAId: "", playerBId: "", teamAId: A, teamBId: B, resultOnly: "", forfeitedBy: "", absentSide: "", ...over,
});
type Row = ReturnType<typeof row>;
/** A Final result as the form stores it: the card it writes, and the nines beside it. */
const typed = (margin: string, nines: ResultOnly = NO_NINES, winner: NineResult = "A", total = 18): Row => {
  const card = marginToHoles(winner, margin, total);
  return row({ holes: JSON.stringify(card), resultOnly: resultOnlyColumn(card, ninesToKeep(winner, total, nines)) });
};
/** A card, hole 1 first: "." not played. */
const tapped = (s: string, over: { forfeitedBy?: string } = {}): Row =>
  row({ holes: JSON.stringify([...s].map((c): HoleResult => (c === "A" || c === "B" || c === "H" ? c : null))), ...over });
const weekOf = (r: Row) => (JSON.parse(r.holes) as unknown[]).length;

const pairingIn = (r: Row, event: CompletedOn, roundClosed: boolean) =>
  teamMatchPairingFromRow(r, { wentOff: 1, roundClosed, rule: leagueHolesRuleFor(event), weekHoles: weekOf(r), event });
/** The pairs' own table, side A's row and side B's. */
function table(r: Row, event: CompletedOn, roundClosed: boolean) {
  const rows = teamMatchStandings([A, B], [pairingIn(r, event, roundClosed)], [], "nassau");
  return [A, B].map((id) => rows.find((x) => x.teamId === id)!);
}
const points = (r: Row, event: CompletedOn, roundClosed: boolean) => table(r, event, roundClosed).map((x) => x.points);
/** What A's player wins of ten a leg, in whole money. */
function money(r: Row, event: CompletedOn, roundClosed: boolean): number {
  const nets = nassauNets({
    matchId: "zz-m", sideA: ["ann"], sideB: ["bea"], holes: JSON.parse(r.holes) as HoleResult[], resultOnly: readResultOnly(r), startHole: 1, stakeCents: 1000,
    ending: legsEndingOf(r, { type: "Round Robin", closedAt: roundClosed ? new Date("2026-12-20T18:00:00Z") : null }, { ...event, matchTiebreakers: "" }),
  });
  expect(nets.reduce((sum, x) => sum + x.netCents, 0), "it sums to nought").toBe(0);
  return (nets.find((x) => x.playerId === "ann")?.netCents ?? 0) / 100;
}

type Worked = { is: string; row: Row; points: [number, number]; money: number };
const ROWS: Worked[] = [
  { is: "1. 3&2, no nines", row: typed("3&2"), points: [1, 0], money: 10 },
  { is: "2. 3&2, front A", row: typed("3&2", { front: "A", back: n }), points: [2, 0], money: 20 },
  { is: "3. 3&2, front halved: the back is A's, proved", row: typed("3&2", { front: "H", back: n }), points: [2.5, 0.5], money: 20 },
  { is: "4. 3&2, front B: the back is A's, proved", row: typed("3&2", { front: "B", back: n }), points: [2, 1], money: 10 },
  { is: "5. 3&2, back B: the front is A's, proved", row: typed("3&2", { front: n, back: "B" }), points: [2, 1], money: 10 },
  { is: "7. 5&4, no nines", row: typed("5&4"), points: [1, 0], money: 10 },
  { is: "8. 1 UP, front A: the back stays nobody's", row: typed("1 UP", { front: "A", back: n }), points: [2, 0], money: 20 },
  { is: "10. halved, no nines", row: typed("", NO_NINES, "H"), points: [1.5, 1.5], money: 0 },
  { is: "10. halved, one nine sent", row: typed("", { front: "A", back: n }, "H"), points: [1.5, 1.5], money: 0 },
  // Seven holes played, A one up with two of the front to play: nothing decided, so B gives away all three.
  { is: "11. B concedes on the 8th tee, no nine decided", row: tapped("AHHHHHH...........", { forfeitedBy: B }), points: [3, 0], money: 30 },
  // B won 1 to 5, five up with four of the front to play. That nine stands; the back and the match go to A.
  { is: "12. the same, B had the front 5&4", row: tapped("BBBBBHH...........", { forfeitedBy: B }), points: [2, 1], money: 10 },
  { is: "13. B did not turn up, and loses", row: row(absenceWritten(B, "loses", 18)), points: [3, 0], money: 30 },
  { is: "14. B did not turn up, and it is halved", row: row(absenceWritten(B, "halve", 18)), points: [1.5, 1.5], money: 0 },
  { is: "15. neither turned up", row: row(absenceWritten(BOTH_ABSENT, "loses", 18)), points: [0, 0], money: 0 },
  { is: "16. nine holes, A won 3&2", row: typed("3&2", NO_NINES, "A", 9), points: [1, 0], money: 10 },
  { is: "16. nine holes, halved", row: typed("", NO_NINES, "H", 9), points: [0.5, 0.5], money: 0 },
  { is: "17. nine holes, B concedes", row: tapped(".........", { forfeitedBy: B }), points: [1, 0], money: 10 },
  { is: "17. nine holes, B did not turn up", row: row(absenceWritten(B, "loses", 9)), points: [1, 0], money: 10 },
];

describe("the ruling's table, points and money", () => {
  it.each(ROWS)("$is", ({ row: r, points: want, money: net }) => {
    // The same while the tournament is live, once its round is closed, and once its results are final: nothing waits to be counted.
    for (const [when, event, closed] of [["live", LIVE, false], ["round closed", LIVE, true], ["final", FINAL, true]] as const) {
      expect(points(r, event, closed), when).toEqual(want);
      expect(money(r, event, closed), when).toBe(net);
    }
  });

  it("18. a CARD, 3&2, front A, the back left unfinished: halved when the round is closed, and nothing before", () => {
    // A two up on the front; wins the 10th; level to the 16th: three up with two to play. The back, one up with two to play, is not over.
    const card = tapped("AAHHHHHHHAHHHHHH..");
    expect(points(card, LIVE, true)).toEqual([2.5, 0.5]);
    expect(money(card, LIVE, true)).toBe(20);
    expect(points(card, LIVE, false), "a card still being played keeps its rule").toEqual([0, 0]);
  });

  /**
   * ROW 6, AS DECIDED (the Golf Product Lead, 26 Dec 2026). Some nine is the winner's, as in every match won; which one is not known, so it is
   * nobody's until it is given. Paid for 6&4 and not for 3&2 it would be two answers to one fact. It is asked about as row 1 is.
   */
  it("6. 6&4, no nines: some nine is the winner's, as in every match won, and which is not known, so it is nobody's until it is given", () => {
    const r = typed("6&4");
    for (const [when, event, closed] of [["live", LIVE, false], ["round closed", LIVE, true], ["final", FINAL, true]] as const) {
      expect(points(r, event, closed), when).toEqual([1, 0]);
      expect(money(r, event, closed), when).toBe(10);
    }
    expect(ninesKnown("A", NO_NINES)).toEqual(NO_NINES);
  });

  it("6&4 with the front to the side that lost is taken as given: true off the 10th, and nobody has said where it began", () => {
    // Front 0-1, back 1-0 because no other result fits, the match 1-0: 2-1. Lost ten, won ten, won ten.
    expect(ninesRefusal("A", { front: "B", back: n }, names, "6&4", "players")).toBeNull();
    expect(ninesRefusal("A", { front: "B", back: "A" }, names, "6&4", "players"), "and with the back typed too").toBeNull();
    const r = typed("6&4", { front: "B", back: n });
    for (const [when, event, closed] of [["live", LIVE, false], ["round closed", LIVE, true], ["final", FINAL, true]] as const) {
      expect(points(r, event, closed), when).toEqual([2, 1]);
      expect(money(r, event, closed), when).toBe(10);
    }
  });

  it("9. 1 UP with both nines A's is refused, in words; 2 UP and up with both is not", () => {
    const both: ResultOnly = { front: "A", back: "A" };
    const CONCEDED = "If the match was conceded, the organizer records it under Not played out on Score entry.";
    for (const margin of ["1 UP", "1up", " 1 up "]) {
      expect(ninesRefusal("A", both, names, margin, "players"), margin).toBe(`zz-Ann can't win both nines and the match by only 1 up. Check the three results. ${CONCEDED}`);
    }
    expect(ninesRefusal("B", { front: "B", back: "B" }, names, "1 UP", "players")).toContain("zz-Bea can't win both nines");
    expect(ninesRefusal("B", both, names, "3&2", "players")).toBe(`zz-Ann can't win both nines and lose the match. Check the three results. ${CONCEDED}`);
    // A pairs' match has no Not played out on Score entry, so nobody is sent to it.
    expect(ninesRefusal("A", both, names, "1 UP", "sides")).toBe("zz-Ann can't win both nines and the match by only 1 up. Check the three results.");
    expect(ninesRefusal("B", both, names, "3&2", "sides")).toBe("zz-Ann can't win both nines and lose the match. Check the three results.");
    // The refusals no concession explains do not send anybody to look for one.
    for (const [overall, nines] of [["H", both], ["A", { front: "H", back: "H" }], ["B", { front: "A", back: "H" }]] as const) {
      const said = ninesRefusal(overall, nines, names, "2 UP", "players");
      expect(said, `${overall}: CONTROL, refused`).toMatch(/Check the three results\.$/);
    }
    for (const margin of ["2 UP", "2&1", "10&8"]) expect(ninesRefusal("A", both, names, margin, "players"), margin).toBeNull();
    expect(ninesRefusal("A", { front: "A", back: "H" }, names, "1 UP", "players"), "a nine won and a nine halved is 1 up").toBeNull();
  });
});

describe("which nine a result proves", () => {
  it("is the winner's where the one given is not, and nothing else", () => {
    // Whoever wins the match has won a nine. Worked over every answer the form can send, for a match A won.
    const known = (front: NineResult | null, back: NineResult | null) => Object.values(ninesKnown("A", { front, back }));
    expect([known("B", n), known(n, "B"), known("H", n), known(n, "H")]).toEqual([["B", "A"], ["A", "B"], ["H", "A"], ["A", "H"]]);
    expect([known("A", n), known(n, "A"), known(n, n), known("B", "A")]).toEqual([["A", n], [n, "A"], [n, n], ["B", "A"]]);
    // The same match the other way round.
    expect(ninesKnown("B", { front: "A", back: n })).toEqual({ front: "A", back: "B" });
    // A halved match: both nines were halved, or they won one each.
    expect([ninesKnown("H", { front: "A", back: n }), ninesKnown("H", { front: n, back: "H" })]).toEqual([{ front: "A", back: "B" }, { front: "H", back: "H" }]);
  });

  it("is said after the save, by name, and what still waits is said as it was", () => {
    const said = (nines: ResultOnly) => savedWithNinesWords(nines, "A", names);
    expect(said({ front: "B", back: n })).toBe("Result saved. Nassau: all three recorded. Back nine: zz-Ann. No other result fits.");
    expect(said({ front: n, back: "H" })).toBe("Result saved. Nassau: all three recorded. Front nine: zz-Ann. No other result fits.");
    expect(said({ front: "B", back: "A" })).toBe("Result saved. Nassau: all three recorded.");
    expect(said({ front: "A", back: n })).toBe("Result saved. Nassau: overall recorded. Back nine waiting.");
    expect(said(NO_NINES)).toBe("Result saved. Nassau: overall recorded. Front nine and back nine waiting.");
  });
});

describe("a result a concession has since overturned, as a team cup keeps the two together", () => {
  it("proves no nine: A won 3&2 with the front B's, then A conceded", () => {
    const annWins = (concededBy: "A" | null) => {
      const r = typed("3&2", { front: "B", back: n });
      const nets = nassauNets({
        matchId: "zz-m", sideA: ["ann"], sideB: ["bea"], holes: JSON.parse(r.holes) as HoleResult[], resultOnly: readResultOnly(r), startHole: 1, stakeCents: 1000,
        ending: endingWith({ concededBy }),
      });
      return nets.find((x) => x.playerId === "ann")?.netCents;
    };
    // The front -10 and the eighteen -10. The back is nobody's: A did not win the match, so nothing says it was A's.
    expect(annWins("A")).toBe(-2000);
    // CONTROL: row 4, with nobody conceding.
    expect(annWins(null)).toBe(1000);
  });
});

describe("what the table says beside it", () => {
  it("waiting: played, won, holes +3, one point, and the line; final: the same figures, and that the nines were not given", () => {
    for (const [event, waiting, notGiven] of [
      [LIVE, ["Overall counted. Waiting on the front and back nine."], []],
      [FINAL, [], ["Overall only. The front and back nine were not given."]],
    ] as const) {
      const [a, b] = table(typed("3&2"), event, event === FINAL);
      expect(a).toMatchObject({ played: 1, wins: 1, losses: 0, holesDiff: 3, points: 1, waiting, notGiven });
      expect(b).toMatchObject({ played: 1, wins: 0, losses: 1, holesDiff: -3, points: 0, waiting, notGiven });
    }
    const one = { front: false, back: true };
    expect(nassauPointsWaitingWords(one, "open")).toBe("Overall counted. Waiting on the back nine.");
    expect(nassauPointsWaitingWords(one, "final")).toBe("Overall only. The back nine was not given.");
    expect(table(typed("3&2", { front: "B", back: n }), LIVE, false)[0], "CONTROL: a proved nine waits for nobody").toMatchObject({ waiting: [], notGiven: [] });
  });

  it("the club meeting waits for the nines, or for the results to be final", () => {
    const settled = (r: Row, event: CompletedOn, closed: boolean) => {
      const p = pairingIn(r, event, closed);
      return [pairingFinished(p, "nassau"), pairingSettled(p, "nassau")];
    };
    expect(settled(typed("3&2"), LIVE, false)).toEqual([true, false]);
    expect(settled(typed("3&2"), LIVE, true), "closing the round does not end the wait").toEqual([true, false]);
    expect(settled(typed("3&2"), FINAL, true)).toEqual([true, true]);
    expect(settled(typed("3&2", { front: "B", back: n }), LIVE, false)).toEqual([true, true]);
    expect(settled(tapped("AAAAAHHHHHHHHH...."), LIVE, false), "CONTROL: a card with a nine live is neither").toEqual([false, false]);
  });
});

describe("a tournament made final before the day", () => {
  it.each<[string, Row, [number, number], number]>([
    ["no nines", typed("3&2"), [0, 0], 10],
    ["the winner's nine alone", typed("3&2", { front: "A", back: n }), [0, 0], 20],
    // A proved nine was paid to nobody: the front halved and the eighteen A's; then the front B's and the eighteen A's.
    ["a halved nine alone", typed("3&2", { front: "H", back: n }), [0, 0], 10],
    ["the loser's nine alone", typed("3&2", { front: "B", back: n }), [0, 0], 0],
    // CONTROL: with both given nothing was missing, then or now.
    ["both nines", typed("3&2", { front: "B", back: "A" }), [2, 1], 10],
  ])("keeps its points and its money: %s", (_, r, want, net) => {
    expect(points(r, BEFORE, true)).toEqual(want);
    expect(money(r, BEFORE, true)).toBe(net);
  });

  it("says what it always said, is not played by either, and opened again it follows the rule and says so", () => {
    const [a] = table(typed("3&2"), BEFORE, true);
    expect(a).toMatchObject({ played: 0, wins: 0, points: 0, waiting: ["Not in the table yet. Waiting on the front and back nine."], notGiven: [] });
    expect(points(typed("3&2"), LIVE, true)).toEqual([1, 0]);
    expect(pointsCorrectedLine(["final-result"])).toBe("Points corrected: a match entered as a final result scores its overall point.");
  });

  it("says which nine it waited for, a proved one too", () => {
    expect(table(typed("3&2", { front: "B", back: n }), BEFORE, true)[0].waiting).toEqual(["Not in the table yet. Waiting on the back nine."]);
  });

  it("one completed on 1 December, before points stopped at the closeout, keeps what its card paid and says nothing", () => {
    // Then the points were the whole stored card's, and the nine given was not read: a typed 3&2 is halves to the 13th and A's
    // 14, 15 and 16, so the front is halved and the back and the eighteen are A's. The money did read it: -10 and +10.
    const EARLIER: CompletedOn = { status: "completed", completedAt: new Date("2026-12-01T18:00:00Z") };
    const r = typed("3&2", { front: "B", back: n });
    expect(points(r, EARLIER, true)).toEqual([2.5, 0.5]);
    expect(money(r, EARLIER, true)).toBe(0);
    expect(table(r, EARLIER, true)[0]).toMatchObject({ played: 1, wins: 1, waiting: [], notGiven: [] });
  });

  it("the first moment of the day is the rule's", () => {
    const at = (ms: number): CompletedOn => ({ status: "completed", completedAt: new Date(MATCH_ENDINGS_FROM.getTime() + ms) });
    expect([points(typed("3&2"), at(-1), true), points(typed("3&2"), at(0), true)]).toEqual([[0, 0], [1, 0]]);
  });
});

/** The ruling's second table: opened again from row 1 (1-0 and +10), only the nines move. */
describe("the nines come in after the results were final, and it is made final again", () => {
  it.each<[string, ResultOnly, [number, number], number]>([
    ["front A, back B", { front: "A", back: "B" }, [2, 1], 10],
    ["front A, back halved", { front: "A", back: "H" }, [2.5, 0.5], 20],
    ["front A, back A", { front: "A", back: "A" }, [3, 0], 30],
  ])("%s", (_, nines, want, net) => {
    const [before, after] = [table(typed("3&2"), FINAL, true)[0], table(typed("3&2", nines), FINAL, true)[0]];
    expect([after.points, table(typed("3&2", nines), FINAL, true)[1].points]).toEqual(want);
    expect(money(typed("3&2", nines), FINAL, true)).toBe(net);
    // Never moves: who won, the match won and played, and the holes.
    for (const k of ["played", "wins", "losses", "halved", "holesDiff"] as const) expect(after[k], k).toBe(before[k]);
  });
});

describe("the matches Make results final asks about", () => {
  const count = (matches: Row[], leagueNassau = true) =>
    ninesNobodyGave<MatchOfTheRound>({ leagueNassau, nassaus: [], teeSheetJson: "", matches, playersOf: () => [] });

  it("counts each match once, after the proved nines are filled in, and says how many nines are missing", () => {
    expect(count([typed("3&2")])).toEqual({ matches: 1, nines: 2 });
    expect(count([typed("3&2", { front: "A", back: n })])).toEqual({ matches: 1, nines: 1 });
    expect(count([typed("3&2"), typed("3&2", { front: "A", back: n }), typed("3&2", { front: "B", back: n })])).toEqual({ matches: 2, nines: 3 });
  });

  it("rows 10 to 18 are never asked about, and nothing is where no Nassau reads the match", () => {
    expect(count(ROWS.filter((r) => Number.parseInt(r.is, 10) >= 10).map((r) => r.row).concat(tapped("AAHHHHHHHAHHHHHH..")))).toEqual({ matches: 0, nines: 0 });
    expect(count([typed("3&2")], false)).toEqual({ matches: 0, nines: 0 });
  });
});
