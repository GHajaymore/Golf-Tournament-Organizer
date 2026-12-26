import { describe, it, expect } from "vitest";
import { marginToHoles, resolveMatch } from "@/lib/domain/match";
import { nassauNets, matchBetNets } from "@/lib/domain/derived-games";
import { nassauIsDecided, playNassau } from "@/lib/domain/nassau";
import { pairingPoints, nassauPointsWaiting } from "@/lib/domain/league-meeting";
import { teamMatchStandings } from "@/lib/domain/team-match-standings";
import { breakMatchTie, STANDARD_COUNTBACK } from "@/lib/domain/match-tiebreak";
import { aggregateStats, computeStandings, decidedOutcome, matchTableNotes } from "@/lib/domain/standings";
import { holesDiffOf } from "@/lib/domain/holes-diff";
import { DEFAULT_SCORING, DEFAULT_TIEBREAKERS, type HoleResult, type Match, type Player, type TiebreakerKey } from "@/lib/domain/types";
import {
  NO_NINES,
  RESULT_ONLY_COUNTBACK,
  asksForNines,
  hasTypedResultMark,
  nassauPointsWaitingWords,
  ninesRefusal,
  ninesToKeep,
  readResultOnly,
  resultOnlyColumn,
  ninesStoodWords,
  savedWithNinesWords,
  type NineResult,
  type ResultOnly,
} from "@/lib/domain/result-only";
import { pairingCard } from "./pairing-card";
import { roundMoneyFinality } from "@/lib/services/expenses";
import { AS_PLAYED } from "./match-endings";

/**
 * A PHONED-IN RESULT HAS NO HOLES (QS2, QS3, QG2) — every worked case of the
 * Golf Pro's ruling of 8 Dec 2026, worked from the Rules and not from the code.
 *
 * Rule 3.2a: a match is won by a lead greater than the holes left, or after
 * the final hole. A "Final result" is that winner and that margin, and nothing
 * about any one hole. A Nassau is three matches (front nine, back nine, the
 * eighteen), each worth the stake; a nine is won by whoever leads on it.
 * Invented names only (zz-Ann, zz-Bea, zz-Cat, zz-Dot). $10 a segment = 1000.
 *
 * Every phoned-in match here is built the way the app stores it: the card
 * `marginToHoles` writes, and the mark `resultOnlyColumn` writes beside it, read
 * back through `readResultOnly` — so the round trip is under test too.
 */

const STAKE = 1000;
const names = { a: "zz-Ann", b: "zz-Bea" };

/** A match phoned in: the stored card and its mark, read back as the app reads it. */
function phoned(winner: NineResult, margin: string, total: number, nines: ResultOnly = NO_NINES) {
  const holes = marginToHoles(winner, margin, total);
  const kept = ninesToKeep(winner, total, nines);
  const resultOnly = readResultOnly({ holes: JSON.stringify(holes), resultOnly: resultOnlyColumn(holes, kept) });
  expect(resultOnly).not.toBeNull();
  return { holes, resultOnly };
}

/** The same, as a table reads it. */
const asPairing = (p: ReturnType<typeof phoned>) => pairingCard(p.holes, { resultOnly: p.resultOnly });

const card = (s: string): HoleResult[] => [...s].map((c) => (c === "A" || c === "B" || c === "H" ? c : null));
const sum = (nets: Array<{ netCents: number }>) => nets.reduce((n, x) => n + x.netCents, 0);
const net = (nets: Array<{ playerId: string; netCents: number }>, id: string) => nets.find((n) => n.playerId === id)?.netCents ?? 0;
const nassau = (p: ReturnType<typeof phoned>, a = ["ann"], b = ["bea"]) =>
  nassauNets({ matchId: "m", sideA: a, sideB: b, holes: p.holes, resultOnly: p.resultOnly, startHole: 1, ending: AS_PLAYED, stakeCents: STAKE });

describe("whether a final result was ever typed is asked of the mark by name (19 Dec 2026)", () => {
  const holes = marginToHoles("A", "2 UP", 18);
  it.each([
    ["the mark a final result writes", resultOnlyColumn(holes, NO_NINES), true],
    ["no mark", "", false],
    ["a mark of another kind", JSON.stringify({ worked: holes }), false],
    ["a mark that cannot be read", "{", false],
    ["null", "null", false],
  ])("%s", (_what, resultOnly, typed) => {
    expect(hasTypedResultMark({ resultOnly })).toBe(typed);
  });
  it("and it still says so once holes have replaced the result, when the result no longer stands", () => {
    const row = { holes: JSON.stringify(card("A.................")), resultOnly: resultOnlyColumn(holes, NO_NINES) };
    expect([hasTypedResultMark(row), readResultOnly(row)]).toEqual([true, null]);
  });
});

describe("QS2: a Nassau on a phoned-in match pays only what was declared (cases 1-8)", () => {
  it("1. Ann 2 UP, no nines: the overall pays now, the nines wait; league 1-0, and the table says what waits", () => {
    const p = phoned("A", "2 UP", 18);
    const nets = nassau(p);
    expect(net(nets, "ann")).toBe(1000);
    expect(net(nets, "bea")).toBe(-1000);
    expect(sum(nets)).toBe(0);
    const o = playNassau(p.holes, 1, p.resultOnly);
    expect(o.segments.map((s) => s.source)).toEqual(["waiting", "waiting", "card"]);
    expect(pairingPoints(asPairing(p), "nassau")).toEqual([1, 0]);
    const waits = nassauPointsWaiting(asPairing(p), "nassau");
    expect(waits).toEqual({ front: true, back: true });
    // The match is over, so its overall point is in the table at once (the Golf Pro, 25 Dec 2026).
    expect(nassauPointsWaitingWords(waits, "open")).toBe("Overall counted. Waiting on the front and back nine.");
    expect(savedWithNinesWords(NO_NINES, "A", names)).toBe("Result saved. Nassau: overall recorded. Front nine and back nine waiting.");
    // Where the club has other nines under this result, they are the ones named (ruling d3, 25 Dec 2026), in each screen's own words.
    expect(ninesStoodWords({ front: "A", back: "H" }, names, "desk", "A")).toBe(
      "the result was already saved. The nines typed here were not: the club holds front nine zz-Ann, back nine halved, entered since. Add the nines again if yours are right.",
    );
    expect(ninesStoodWords({ front: "A", back: "H" }, names, "phone", "A")).toBe(
      "Result already saved. The nines here were not. The club has front nine zz-Ann, back nine halved. Enter them again if yours are right.",
    );
    expect(ninesStoodWords({ front: "A", back: null }, names, "phone", "A")).toContain("front nine zz-Ann, back nine waiting.");
    // Ann won the match, so a front that is Bea's makes the back hers: it pays, so it is not said to wait.
    expect(ninesStoodWords({ front: "B", back: null }, names, "phone", "A")).toContain("front nine zz-Bea, back nine zz-Ann.");
    // A waiting nine is not a decided Nassau, but it holds up nothing else (below).
    expect(nassauIsDecided(p.holes, 1, p.resultOnly)).toBe(false);
  });

  it("2. Ann 2 UP, front Bea, back Ann: -10 +10 +10 = Ann +$10.00; league 2-1, nothing waiting", () => {
    const p = phoned("A", "2 UP", 18, { front: "B", back: "A" });
    const nets = nassau(p);
    expect(net(nets, "ann")).toBe(1000);
    expect(net(nets, "bea")).toBe(-1000);
    expect(sum(nets)).toBe(0);
    expect(pairingPoints(asPairing(p), "nassau")).toEqual([2, 1]);
    expect(nassauPointsWaiting(asPairing(p), "nassau")).toEqual({ front: false, back: false });
    expect(nassauIsDecided(p.holes, 1, p.resultOnly)).toBe(true);
  });

  it("3. Ann 5&4, front Ann, back Ann: Ann +$30.00; league 3-0", () => {
    const p = phoned("A", "5&4", 18, { front: "A", back: "A" });
    expect(net(nassau(p), "ann")).toBe(3000);
    expect(net(nassau(p), "bea")).toBe(-3000);
    expect(pairingPoints(asPairing(p), "nassau")).toEqual([3, 0]);
  });

  it("4. Ann 3&2, front Ann, back halved: Ann +$20.00; league 2.5-0.5", () => {
    const p = phoned("A", "3&2", 18, { front: "A", back: "H" });
    expect(net(nassau(p), "ann")).toBe(2000);
    expect(net(nassau(p), "bea")).toBe(-2000);
    expect(pairingPoints(asPairing(p), "nassau")).toEqual([2.5, 0.5]);
  });

  it("5. Halved, no nines: settled at once, $0.00 each, league 1.5-1.5, nothing waiting", () => {
    const p = phoned("H", "", 18);
    expect(nassau(p)).toEqual([]);
    expect(pairingPoints(asPairing(p), "nassau")).toEqual([1.5, 1.5]);
    expect(nassauPointsWaiting(asPairing(p), "nassau")).toEqual({ front: false, back: false });
    expect(nassauIsDecided(p.holes, 1, p.resultOnly)).toBe(true);
    // Nothing asked of a halve, and nines sent with one are not kept.
    expect(ninesToKeep("H", 18, { front: "A", back: "B" })).toEqual(NO_NINES);
  });

  it("6. three results that cannot all be true are refused, in words", () => {
    expect(ninesRefusal("A", { front: "B", back: "B" }, names, "2 UP", "players")).toBe(
      "zz-Bea can't win both nines and lose the match. Check the three results. If the match was conceded, the organizer records it under Not played out on Score entry.",
    );
    expect(ninesRefusal("B", { front: "A", back: "H" }, names, "2 UP", "players")).toMatch(/^zz-Ann won a nine and halved one\. That can't lose the match\./);
    expect(ninesRefusal("A", { front: "H", back: "H" }, names, "2 UP", "players")).toBe(
      "A halved front and a halved back is an all-square match. Check the three results.",
    );
    // The table's other rows are allowed: one each fits anything; one nine alone fits anything.
    for (const overall of ["A", "B", "H"] as const) {
      expect(ninesRefusal(overall, { front: "A", back: "B" }, names, "1 UP", "players")).toBeNull();
      expect(ninesRefusal(overall, { front: "B", back: null }, names, "1 UP", "players")).toBeNull();
    }
    expect(ninesRefusal("A", { front: "A", back: "A" }, names, "2 UP", "players")).toBeNull();
    expect(ninesRefusal("A", { front: "A", back: "H" }, names, "1 UP", "players")).toBeNull();
    expect(ninesRefusal("H", { front: "H", back: "H" }, names, "", "players")).toBeNull();
  });

  it("7. four-ball at $10 a player, side A 3&2, front A, back B: each +$10.00 / -$10.00, sum 0", () => {
    const p = phoned("A", "3&2", 18, { front: "A", back: "B" });
    const nets = nassau(p, ["ann", "cat"], ["bea", "dot"]);
    expect(net(nets, "ann")).toBe(1000);
    expect(net(nets, "cat")).toBe(1000);
    expect(net(nets, "bea")).toBe(-1000);
    expect(net(nets, "dot")).toBe(-1000);
    expect(sum(nets)).toBe(0);
  });

  it("8. a nine-hole match is one segment: Ann 2&1 is +$10.00, league 1-0, nothing asked or waiting", () => {
    expect(asksForNines({ holeCount: 9, nassauReadsIt: true })).toBe(false);
    expect(asksForNines({ holeCount: 18, nassauReadsIt: true })).toBe(true);
    expect(asksForNines({ holeCount: 18, nassauReadsIt: false })).toBe(false);
    const p = phoned("A", "2&1", 9, { front: "B", back: "B" });
    expect(p.resultOnly).toEqual(NO_NINES);
    expect(net(nassau(p), "ann")).toBe(1000);
    expect(pairingPoints(asPairing(p), "nassau")).toEqual([1, 0]);
    expect(nassauPointsWaiting(asPairing(p), "nassau")).toEqual({ front: false, back: false });
  });

  it("control: a card TAPPED in exactly the invented shape pays on its holes, as it always has", () => {
    // Sixteen halves and 17, 18 to Ann, played: the back nine and the match are Ann's.
    const tapped = card("HHHHHHHHHHHHHHHHAA");
    const nets = nassauNets({ matchId: "m", sideA: ["ann"], sideB: ["bea"], holes: tapped, startHole: 1, ending: AS_PLAYED, stakeCents: STAKE });
    expect(net(nets, "ann")).toBe(2000);
    expect(pairingPoints(pairingCard(tapped), "nassau")).toEqual([2.5, 0.5]);
  });

  it("the round's money is NOT final while a nine waits: a nine given later moves the Nassau (9 Dec; the rest in a-waiting-nine-keeps-the-round-money-open)", () => {
    const p = phoned("A", "2 UP", 18);
    const row = { stageId: "s", holes: JSON.stringify(p.holes), startHole: 1, scoreStatus: "confirmed", forfeitedBy: "", resultOnly: resultOnlyColumn(p.holes, NO_NINES) };
    const final = roundMoneyFinality({ cardsSigned: true, stageId: "s", holeCount: 18, cards: [], matches: [row], eventCompleted: false, nassau: true });
    // The match is over (the result stands at once); the money waits on the nines.
    expect([final.matchesOver, final.matchesTotal, final.ninesWaiting]).toEqual([1, 1, 1]);
    expect(final.final).toBe(false);
  });
});

describe("the mark: a result can be told from a card for ever, and the card clears it", () => {
  it("entering the card hole by hole lapses the mark, and the Nassau then reads the card", () => {
    const p = phoned("A", "2 UP", 18, { front: "B", back: "A" });
    const column = resultOnlyColumn(p.holes, { front: "B", back: "A" });
    const tapped = card("AAHHHHHHHHHHHHHHHH");
    expect(readResultOnly({ holes: JSON.stringify(tapped), resultOnly: column })).toBeNull();
    // The nines typed earlier are dropped in favour of the card: front and overall Ann, back halved.
    const nets = nassauNets({ matchId: "m", sideA: ["ann"], sideB: ["bea"], holes: tapped, resultOnly: readResultOnly({ holes: tapped, resultOnly: column }), startHole: 1, ending: AS_PLAYED, stakeCents: STAKE });
    expect(net(nets, "ann")).toBe(2000);
  });

  it("an empty mark, an unreadable one, and a match held in dispute (blanked) are cards", () => {
    const p = phoned("A", "2 UP", 18);
    expect(readResultOnly({ holes: JSON.stringify(p.holes), resultOnly: "" })).toBeNull();
    expect(readResultOnly({ holes: JSON.stringify(p.holes), resultOnly: "{not json" })).toBeNull();
    expect(readResultOnly({ holes: "[]", resultOnly: resultOnlyColumn(p.holes, NO_NINES) })).toBeNull();
  });
});

/* ── QS3: round-robin tie-breaks that count holes ─────────────────────────── */

const ann: Player = { id: "ann", name: "zz-Ann", handicap: 10, seed: 1 };
const bea: Player = { id: "bea", name: "zz-Bea", handicap: 10, seed: 2 };
const cat: Player = { id: "cat", name: "zz-Cat", handicap: 10, seed: 3 };
const dot: Player = { id: "dot", name: "zz-Dot", handicap: 10, seed: 4 };
const nameOf = (id: string) => [ann, bea, cat, dot].find((p) => p.id === id)?.name ?? id;

let n = 0;
const m = (a: string, b: string, holes: HoleResult[], resultOnly: ResultOnly | null = null): Match => ({
  id: `m${(n += 1)}`,
  stageId: "s",
  groupId: "g",
  round: 1,
  playerAId: a,
  playerBId: b,
  holes,
  resultOnly,
});

// Ann and Bea halve, tapped: one hole won each (Ann the 1st, Bea the 2nd).
const halve = card("ABHHHHHHHHHHHHHHHH");
// 2&1 tapped: 6 won, 4 lost, 7 halved — level after 8, halves to 15, wins 16 and 17.
const annWin = card("ABABABABHHHHHHHAA ");
// 2&1 tapped the other way: 5 won, 3 lost, 9 halved.
const beaWinTapped = card("ABABABHHHHHHHHHAA ");

function field(beaWins: "phoned" | "tapped", beaCard: HoleResult[] = beaWinTapped): Match[] {
  const p = phoned("A", "2&1", 18);
  return [
    m("ann", "bea", halve),
    m("ann", "cat", annWin),
    m("ann", "dot", annWin),
    beaWins === "phoned" ? m("bea", "cat", p.holes, p.resultOnly) : m("bea", "cat", beaCard),
    beaWins === "phoned" ? m("bea", "dot", p.holes, p.resultOnly) : m("bea", "dot", beaCard),
    m("cat", "dot", card("HHHHHHHHHHHHHHHHHH")),
  ];
}

const scoring = (tiebreakers: TiebreakerKey[]) => ({ ...DEFAULT_SCORING, winPts: 2, tiePts: 1, lossPts: 0, holeRatioPts: 0, bonusPts: 0, playPts: 0, maxPerMatch: 0, tiebreakers });
const rankOf = (ranked: ReturnType<typeof computeStandings>, id: string) => ranked.find((r) => r.player.id === id)!.rank;

describe("QS3: a step that counts holes is not used on a group with a result-only match (cases 9-12)", () => {
  it("the fixture is what the case says: both on 5 points, won less lost +4 each", () => {
    expect(resolveMatch(annWin)).toMatchObject({ complete: true, winner: "A", resultText: "2&1", holesWonA: 6, holesWonB: 4 });
    expect(resolveMatch(beaWinTapped)).toMatchObject({ complete: true, winner: "A", resultText: "2&1", holesWonA: 5, holesWonB: 3 });
    const stats = aggregateStats([ann, bea, cat, dot], field("phoned"), scoring(DEFAULT_TIEBREAKERS));
    expect(stats.get("ann")!.points).toBe(5);
    expect(stats.get("bea")!.points).toBe(5);
    expect(holesDiffOf(stats.get("ann")!)).toBe(4);
    expect(holesDiffOf(stats.get("bea")!)).toBe(4);
    // Bea's holes on the table are her tapped card only; her two results hold none.
    expect(stats.get("bea")).toMatchObject({ holesWon: 1, holesLost: 1, resultOnlyMatches: 2, resultOnlyLead: 4 });
    expect(stats.get("ann")).toMatchObject({ holesWon: 13, holesLost: 9, resultOnlyMatches: 0 });
  });

  it("9. fewest holes lost is not used; lower handicap level: tied 1st, and the note names the step and Bea's matches", () => {
    const matches = field("phoned");
    const ranked = computeStandings([ann, bea, cat, dot], matches, scoring(DEFAULT_TIEBREAKERS));
    expect(rankOf(ranked, "ann")).toBe(1);
    expect(rankOf(ranked, "bea")).toBe(1);
    expect(matchTableNotes([ranked], matches, scoring(DEFAULT_TIEBREAKERS), nameOf)).toEqual([
      "Fewest holes lost was not used to separate zz-Ann and zz-Bea. zz-Bea's matches with zz-Cat and zz-Dot came in as a final result, with no hole-by-hole card. Enter those cards to use this step.",
      // Cat and Dot are level too (1 point each), and each lost a phoned-in match to Bea.
      "Fewest holes lost was not used to separate zz-Cat and zz-Dot. zz-Cat's match with zz-Bea came in as a final result, with no hole-by-hole card. zz-Dot's match with zz-Bea came in as a final result, with no hole-by-hole card. Enter those cards to use this step.",
    ]);
  });

  it("10. Ann 9.4, Bea 10.0: the step is still not used, and lower handicap puts Ann 1st", () => {
    const annLow = { ...ann, handicap: 9.4 };
    // The case's chain as a committee sets it (any change makes it theirs, and then
    // the handicap separates): the same four steps, won less lost asked first.
    const chain: TiebreakerKey[] = ["holes-won-ratio", "head-to-head", "fewest-holes-lost", "lower-handicap"];
    const ranked = computeStandings([annLow, bea, cat, dot], field("phoned"), scoring(chain));
    expect(rankOf(ranked, "ann")).toBe(1);
    expect(rankOf(ranked, "bea")).toBe(2);
    expect(ranked[0].stepsNotUsed?.map((s) => s.key)).toEqual(["fewest-holes-lost"]);
    // On the untouched default chain a handicap orders the list and decides nothing:
    // Ann is listed first, and the place is shared.
    const untouched = computeStandings([annLow, bea, cat, dot], field("phoned"), scoring(DEFAULT_TIEBREAKERS));
    expect(untouched[0].player.id).toBe("ann");
    expect(rankOf(untouched, "bea")).toBe(1);
  });

  it("11. control: Bea's wins tapped (5 won, 3 lost): fewest holes lost decides, Ann 9 v Bea 7, Bea 1st, no note", () => {
    const matches = field("tapped");
    const stats = aggregateStats([ann, bea, cat, dot], matches, scoring(DEFAULT_TIEBREAKERS));
    expect(stats.get("ann")!.holesLost).toBe(9);
    expect(stats.get("bea")!.holesLost).toBe(7);
    const ranked = computeStandings([ann, bea, cat, dot], matches, scoring(DEFAULT_TIEBREAKERS));
    expect(rankOf(ranked, "bea")).toBe(1);
    expect(rankOf(ranked, "ann")).toBe(2);
    expect(matchTableNotes([ranked], matches, scoring(DEFAULT_TIEBREAKERS), nameOf)).toEqual([]);
  });

  it("12. toughest 6 in place of fewest holes lost: not used, with its own name; every card tapped decides as today", () => {
    // The six hardest: holes 2, 4, 6, 8 (where Ann's wins lost holes) and 16, 17 (where a
    // phoned-in 2&1 is written as two wins). Rule-wise Bea's results hold no hole at all.
    const si = [7, 1, 8, 2, 9, 3, 10, 4, 11, 12, 13, 14, 15, 16, 17, 5, 6, 18];
    const chain: TiebreakerKey[] = ["head-to-head", "holes-won-ratio", "toughest-6", "lower-handicap"];
    const matches = field("phoned");
    const ranked = computeStandings([ann, bea, cat, dot], matches, scoring(chain), {}, si);
    expect(rankOf(ranked, "ann")).toBe(1);
    expect(rankOf(ranked, "bea")).toBe(1);
    expect(matchTableNotes([ranked], matches, scoring(chain), nameOf)[0]).toBe(
      "Toughest 6 holes was not used to separate zz-Ann and zz-Bea. zz-Bea's matches with zz-Cat and zz-Dot came in as a final result, with no hole-by-hole card. Enter those cards to use this step.",
    );
    // Control, every card tapped: Ann -5 on the six, Bea -1, so Bea, decided by the step.
    const all = field("tapped");
    const control = computeStandings([ann, bea, cat, dot], all, scoring(chain), {}, si);
    expect(rankOf(control, "bea")).toBe(1);
    expect(rankOf(control, "ann")).toBe(2);
    expect(matchTableNotes([control], all, scoring(chain), nameOf)).toEqual([]);
  });

  it("per-hole points: a Final result carries its outcome points only, and the table says so", () => {
    const perHole = { ...scoring(DEFAULT_TIEBREAKERS), holeRatioPts: 1 };
    const p = phoned("A", "2&1", 18);
    const phonedMatch = m("bea", "cat", p.holes, p.resultOnly);
    const stats = aggregateStats([bea, cat], [phonedMatch], perHole);
    expect(stats.get("bea")!.points).toBe(2);
    expect(stats.get("cat")!.points).toBe(0);
    // The same result tapped pays per hole won, as it always has.
    const tapped = aggregateStats([bea, cat], [m("bea", "cat", beaWinTapped)], perHole);
    expect(tapped.get("bea")!.points).toBe(2 + 5);
    expect(matchTableNotes([], [phonedMatch], perHole, nameOf)).toEqual([
      "zz-Bea v zz-Cat came in as a final result, so it carries the points for the result only, not points per hole won.",
    ]);
  });
});

/* ── QG2: the all-square countback on a phoned-in halve ───────────────────── */

describe("QG2: a phoned-in halve has nothing to count back (case 13)", () => {
  const si = Array.from({ length: 18 }, (_, i) => i + 1);

  it("13. last 9, 6, 3, 1 on a result-only halve: halved, to the Committee, in the ruling's words", () => {
    const p = phoned("H", "", 18);
    const out = breakMatchTie(p.holes, si, STANDARD_COUNTBACK, true);
    expect(out).toEqual({ winner: null, decidedBy: null, needsManualResult: true, detail: RESULT_ONLY_COUNTBACK });
    expect(RESULT_ONLY_COUNTBACK).toBe(
      "All square. This match came in as a final result, so there are no holes to count back. Enter the card hole by hole, or record the winner the Committee decides.",
    );
    // The standings read it as halved, never as a countback win.
    const mm = m("ann", "bea", p.holes, p.resultOnly);
    expect(decidedOutcome(mm, { sequence: STANDARD_COUNTBACK, strokeIndex: si })).toBe("H");
  });

  it("13, control: the same halve TAPPED with the back nine 3-2 to Ann is decided on the last 9, as today", () => {
    const tapped = card("BHHHHHHHHAAABBHHHH");
    expect(resolveMatch(tapped)).toMatchObject({ complete: true, winner: "H" });
    expect(breakMatchTie(tapped, si, STANDARD_COUNTBACK)).toMatchObject({ winner: "A", decidedBy: "last-9", needsManualResult: false });
    expect(decidedOutcome(m("ann", "bea", tapped), { sequence: STANDARD_COUNTBACK, strokeIndex: si })).toBe("A");
    // And a tapped card level all the way down keeps the old sentence.
    expect(breakMatchTie(card("HHHHHHHHHHHHHHHHHH"), si, STANDARD_COUNTBACK).detail).toBe(
      "All square — nothing in the countback separated them.",
    );
  });

  it("a play-off reads as a play-off; a round left halved is untouched", () => {
    const p = phoned("H", "", 18);
    expect(breakMatchTie(p.holes, si, ["last-9", "sudden-death"], true)).toMatchObject({
      decidedBy: "sudden-death",
      needsManualResult: true,
      detail: "All square — play off on the course, then record the winner here.",
    });
    const leftHalved = { winner: null, decidedBy: null, needsManualResult: false, detail: "All square — nothing in the countback separated them." };
    expect(breakMatchTie(p.holes, si, ["halved"], true)).toEqual(leftHalved);
    // "Leave it halved" ENDS the sequence: a countback listed after it is never reached, so nothing goes to the Committee.
    expect(breakMatchTie(p.holes, si, ["halved", "last-9", "sudden-death"], true)).toEqual(leftHalved);
    // No steps at all is a halve left halved, too.
    expect(breakMatchTie(p.holes, si, [], true)).toEqual(leftHalved);
    // A play-off reached after a skipped countback is still the play-off, in full.
    expect(breakMatchTie(p.holes, si, ["sudden-death"], true)).toEqual({
      winner: null,
      decidedBy: "sudden-death",
      needsManualResult: true,
      detail: "All square — play off on the course, then record the winner here.",
    });
  });
});

/* ── Section 4: the margin readers hold ───────────────────────────────────── */

describe("the margin readers keep the margin (case 14)", () => {
  it("14. league holes points 9.5 / 6.5; won less lost +2 both ways; the match side game +$10.00", () => {
    const p = phoned("A", "3&2", 18);
    expect(pairingPoints(asPairing(p), "holes")).toEqual([(16 + 3) / 2, (16 - 3) / 2]);
    const two = phoned("A", "2&1", 18);
    const s1 = aggregateStats([ann, bea], [m("ann", "bea", two.holes, two.resultOnly)], scoring(DEFAULT_TIEBREAKERS));
    const s2 = aggregateStats([ann, bea], [m("ann", "bea", annWin)], scoring(DEFAULT_TIEBREAKERS));
    expect(holesDiffOf(s1.get("ann")!)).toBe(2);
    expect(holesDiffOf(s2.get("ann")!)).toBe(2);
    expect(holesDiffOf(s1.get("bea")!)).toBe(-2);
    expect(holesDiffOf(s2.get("bea")!)).toBe(-2);
    expect(net(matchBetNets({ matchId: "m", sideA: ["ann"], sideB: ["bea"], holes: p.holes, startHole: 1, ending: AS_PLAYED, stakeCents: STAKE }), "ann")).toBe(1000);
  });

  it("a team table counted in Nassau points marks the pairing whose nines wait, and counts its overall", () => {
    const p = phoned("A", "2 UP", 18);
    const rows = teamMatchStandings(
      ["t1", "t2"],
      [{ teamAId: "t1", teamBId: "t2", ...asPairing(p) }],
      [],
      "nassau",
    );
    const t1 = rows.find((r) => r.teamId === "t1")!;
    // The match is over (`pairingFinished`): every column counts it together, and only the nines wait.
    expect(t1.points).toBe(1);
    expect(t1.played).toBe(1);
    expect(t1.waiting).toEqual(["Overall counted. Waiting on the front and back nine."]);
    expect(t1.holesDiff).toBe(2);
  });
});
