import { describe, it, expect } from "vitest";
import { boardRulesFor, type BoardRules } from "../board-rules";
import { BOARD_RULES_FROM } from "../rule-dates";
import { placesOnCountback, roundsOfTheCompetition } from "../round-competition";
import { countbackOnBoard, countbackRoundsOver } from "../stroke-countback";
import { ballsAHoleNeeds, sideCardState, sideHasNoScore, type SideRound } from "../side-card";
import { compareTeamRows } from "../week-basis";
import { aggregateTeamCard } from "../team";
import { pairTotals, type PairRoundRow } from "../pair-totals";

/**
 * AN EVENT COMPLETED BEFORE THE LINE KEEPS THE PLACES IT WAS PUBLISHED ON (ruling 1, 12 Dec 2026). Every corrected rule,
 * once on each side of the date, through the one question all of them are told the answer of. The corrected half is
 * worked from the Rules each rule's own file quotes; the published half from what that board printed.
 */
const at = (ms: number) => new Date(BOARD_RULES_FROM.getTime() + ms);
const BEFORE = boardRulesFor({ status: "completed", completedAt: at(-1) });
const SINCE = boardRulesFor({ status: "completed", completedAt: at(0) });
const onBoth = <T,>(f: (rules: BoardRules) => T): [T, T] => [f(BEFORE), f(SINCE)];

describe("which rules a board is read by", () => {
  it("is asked of the day the result became final, and of nothing else", () => {
    expect([BEFORE, SINCE]).toEqual(["as-published", "corrected"]);
    // Completed with no day kept is long before. In play, or reopened (which clears the day), is corrected.
    expect(boardRulesFor({ status: "completed", completedAt: null })).toBe("as-published");
    for (const status of ["draft", "live", "active"]) expect(boardRulesFor({ status, completedAt: null })).toBe("corrected");
    // A day left on an event that is no longer complete says nothing.
    expect(boardRulesFor({ status: "active", completedAt: at(-1) })).toBe("corrected");
  });
});

describe("each rule, completed the moment before the line and the moment after", () => {
  it("three level, one still out: the old neighbour comparison shared 1st with the player behind", () => {
    // Ann is ahead of Bea on the last nine; nobody can read Cal's card. Entered Ann, Cal, Bea.
    const nine: Record<string, number | null> = { ann: 35, cal: null, bea: 36 };
    const cb = (a: string, b: string) => (nine[a] === null || nine[b] === null ? 0 : nine[a]! - nine[b]!);
    const places = onBoth((rules) => placesOnCountback(["ann", "cal", "bea"], () => true, cb, rules).map((p) => `${p.row} ${p.place}`));
    expect(places).toEqual([["ann 1", "cal 1", "bea 1"], ["ann 1", "cal 1", "bea 3"]]);
  });

  it("finished cards the countback orders get the same places on both sides", () => {
    const by = (a: { n: number }, b: { n: number }) => a.n - b.n;
    const rows = [{ n: 37 }, { n: 35 }, { n: 36 }, { n: 35 }];
    const [old, now] = onBoth((rules) => placesOnCountback(rows, () => true, by, rules).map((p) => [p.row.n, p.place]));
    expect(old).toEqual([[35, 1], [35, 1], [36, 3], [37, 4]]);
    expect(now).toEqual(old);
  });

  it("the last round's score first, and a returned pick-up as no points, belong to the corrected ladder", () => {
    expect(onBoth((rules) => countbackRoundsOver(2, rules))).toEqual(["one round", "several rounds"]);
    expect(onBoth((rules) => countbackOnBoard({ basis: "stableford", modified: false, cardsReturned: true, rules }))).toEqual([
      "points, cards open",
      "points, cards returned",
    ]);
    // Strokes are read one way whatever the date.
    expect(onBoth((rules) => countbackOnBoard({ basis: "net", modified: false, cardsReturned: true, rules }))).toEqual(["strokes", "strokes"]);
  });

  it("a last round rained off is not the round a tie is counted back on", () => {
    const rounds = [
      { id: "sat", over: true, played: true },
      { id: "sun", over: true, played: false },
    ];
    expect(onBoth((rules) => roundsOfTheCompetition(rounds, rules).map((r) => r.id))).toEqual([["sat", "sun"], ["sat"]]);
  });

  it("a side a hole short in a closed medal kept its place", () => {
    const round: SideRound = { type: "Stroke Play Round", format: "Scramble", scoringBasis: "gross", scoreInput: "", countBest: 0, holes: 18 };
    const strokes = Array.from({ length: 18 }, (_, i) => (i === 4 ? null : 4));
    const side = sideCardState(round, [{ playerId: "a", left: false }], [{ playerId: "", strokes }]);
    expect(onBoth((rules) => sideHasNoScore(round, side, { cardsReturned: true, missedARoundPlayed: true, rules }))).toEqual([false, true]);
  });

  it("best two of four, one ball in at the 1st: four strokes of it were added, and nothing is", () => {
    const round: SideRound = { type: "Stroke Play Round", format: "Best Ball", scoringBasis: "gross", scoreInput: "", countBest: 2, holes: 9 };
    const ball = (first: number | null) => Array.from({ length: 9 }, (_, i) => (i === 0 ? first : 4));
    const members = [4, null, null, null].map((first, i) => ({ playerId: `zz-${i}`, courseHandicap: 0, strokes: ball(first) }));
    const si = [1, 2, 3, 4, 5, 6, 7, 8, 9];
    // Eight holes of two balls on fours is 64; the ninth has one ball.
    const gross = onBoth((rules) => aggregateTeamCard(members, si.map(() => 4), si, 100, 2, "gross", ballsAHoleNeeds(round, 4, rules)).grossTotal);
    expect(gross).toEqual([68, 64]);
  });

  it("two sides level against par, one of them through nine: the fewer strokes went first", () => {
    const round = { gross: 68, net: 68, points: 0, toPar: -4 };
    const thruNine = { gross: 32, net: 32, points: 0, toPar: -4 };
    expect(onBoth((rules) => Math.sign(compareTeamRows("net", round, thruNine, rules)))).toEqual([1, 0]);
  });

  it("a pairs total: ties were shared on the figure and a pair with a round missing was placed", () => {
    const row = (name: string, gross: number, played: number): PairRoundRow => ({
      teamId: name, name, members: [name], memberIds: [name], playingHandicap: 0, gross, net: gross, points: 0, played,
      toPar: played > 0 ? gross - 72 : 0,
      holes: Array.from({ length: 18 }, (_, i) => (played > 0 ? { gross: gross - 68 > i ? 5 : 4, net: 4, points: 2 } : { gross: null, net: null, points: 0 })),
    });
    const rounds = [
      [row("Ants", 73, 18), row("Bees", 74, 18), row("Cubs", 69, 18)],
      [row("Ants", 73, 18), row("Bees", 72, 18), row("Cubs", 0, 0)],
    ].map((rows, i) => ({ rows, holes: 18, number: i + 1, returned: true }));
    const places = onBoth((rules) =>
      pairTotals(rounds, "gross", { modified: false, everyRoundCounts: true, rules }).map((r) => `${r.name} ${r.place ?? "none"}`),
    );
    // Ants and Bees are both two over. Bees had the better last round; Cubs never went out on Sunday.
    expect(places).toEqual([["Cubs 1", "Ants 2", "Bees 2"], ["Bees 1", "Ants 2", "Cubs none"]]);
  });
});

describe("the rounds of the competition (ruling 5)", () => {
  const ids = (rounds: { id: string; over: boolean; played: boolean }[]) => roundsOfTheCompetition(rounds, "corrected").map((r) => r.id);
  it("a round still to play counts, so a tie waits for it; one closed or completed with no card does not", () => {
    expect(ids([{ id: "r1", over: true, played: true }, { id: "r2", over: false, played: false }])).toEqual(["r1", "r2"]);
    expect(ids([{ id: "r1", over: false, played: false }, { id: "r2", over: true, played: false }, { id: "r3", over: true, played: true }])).toEqual(["r1", "r3"]);
  });
  it("nothing played anywhere leaves the rounds as they are", () => {
    expect(ids([{ id: "r1", over: true, played: false }])).toEqual(["r1"]);
    expect(ids([])).toEqual([]);
  });
});
