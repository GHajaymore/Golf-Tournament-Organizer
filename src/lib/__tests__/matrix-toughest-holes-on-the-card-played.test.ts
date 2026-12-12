import { describe, it, expect } from "vitest";
import { computeStandings, decidedOutcome } from "@/lib/domain/standings";
import { matchLine } from "@/lib/domain/match-line";
import { DEFAULT_SCORING, type HoleResult, type Match, type Player } from "@/lib/domain/types";
import { readSource } from "./source";
import { countbackCardsFor, type EventCourseFields, type StoredCourse } from "@/lib/services/course-resolution";

/**
 * MATRIX: WHAT THE STORED CARD SAYS BEFORE THE TOUGHEST HOLES ARE ASKED FOR (12 Dec 2026).
 *
 * The sister files hand `breakMatchTie` an index. Here it comes off a stored course, the way every board gets it,
 * because narrowing a card to nine holes RANKS it 1 to 9: a figure used twice went in broken and came out a tidy
 * 1 to 9 that no committee published. Golf Pro, 9 Dec: the N holes PLAYED hold N different whole figures, each
 * from 1 to 18, or the step is not applied, the next announced step decides and the words say why.
 *
 * BY HAND, holes 1 to 9 of the round: B wins 1, 2, 3; A wins 4, 5, 9; the rest halved. All square, three each.
 * Chain: toughest 3, then the last hole (the 9th, A's).
 */
const A: HoleResult = "A";
const B: HoleResult = "B";
const H: HoleResult = "H";
const NINE: HoleResult[] = [B, B, B, A, A, H, H, H, A];

// The front nine uses 1 twice (holes 2 and 3) and 15 is missing; the back nine is nine different figures.
const FRONT_BROKEN = [7, 1, 1, 11, 5, 17, 9, 13, 3];
const BACK_WHOLE = [8, 16, 2, 12, 4, 18, 10, 14, 6];
const REAL_18 = [7, 15, 1, 11, 3, 17, 9, 13, 5, 8, 16, 2, 12, 4, 18, 10, 14, 6];

const course = (id: string, si: number[], holes = si.length): StoredCourse => ({
  id, name: id, city: "", pars: JSON.stringify(new Array(holes).fill(4)), yards: "", strokeIndex: JSON.stringify(si),
});
const ELSEWHERE: EventCourseFields = { course: "zz-home", city: "", customPars: JSON.stringify(new Array(18).fill(4)), customYards: "", customStrokeIndex: JSON.stringify(REAL_18) };
const AFTER = new Date("2026-12-13T18:00:00Z");
const BEFORE = new Date("2026-12-11T18:00:00Z");

const match = (id: string, holes: HoleResult[], a = "ann", b = "bea"): Match => ({ id, stageId: "zz-wk", groupId: "g", round: 1, playerAId: a, playerBId: b, holes, forfeitedBy: "" }) as Match;
const cardsOn = (c: StoredCourse, holes: number, nine: string, scoredAt: Date | null = AFTER) =>
  countbackCardsFor(ELSEWHERE, [{ id: "zz-wk", courseId: c.id, holes, nine }], [{ id: "m", stageId: "zz-wk", scoredAt }], (id) => (id === c.id ? c : null));
const won = (holes: HoleResult[], strokeIndex: ReturnType<typeof cardsOn>) =>
  decidedOutcome(match("m", holes), { sequence: ["toughest-3", "last-1"], strokeIndex });

describe("a nine narrowed from a stored eighteen", () => {
  it("the front nine uses 1 twice: not ranked into 1 to 9; the last hole decides, A", () => {
    // Ranked, holes 2, 3 and 9 would be the hardest: B, B, A, and B would win 2-1.
    expect(won(NINE, cardsOn(course("zz-c", [...FRONT_BROKEN, ...BACK_WHOLE]), 9, "front"))).toBe("A");
  });
  it("the back nine of the SAME card holds nine different figures, so it is used: 2, 4, 6 are holes 3, 5 and 9 of the nine, A 2-1", () => {
    const card = cardsOn(course("zz-c", [...FRONT_BROKEN, ...BACK_WHOLE]), 9, "back")({ id: "m" });
    expect([card.indexOf(1) + 1, card.indexOf(2) + 1, card.indexOf(3) + 1]).toEqual([3, 5, 9]);
    // Told apart from the last hole: with the 9th halved and the 8th A's, A still takes 5, B takes 3: level, then halved.
    const level: HoleResult[] = [B, B, B, A, A, H, H, A, H];
    expect(decidedOutcome(match("m", level), { sequence: ["toughest-3"], strokeIndex: () => card })).toBe("H");
  });
  it("a nine-hole course whose one nine uses a figure twice, played twice round, is not spread into an eighteen", () => {
    // Spread, the nine's 1s (holes 2 and 3) would become 1, 2, 3, 4 on holes 2, 11, 3, 12.
    const eighteen: HoleResult[] = [H, B, B, A, H, H, H, H, H, H, H, H, H, H, H, H, H, A];
    expect(won(eighteen, cardsOn(course("zz-nine", FRONT_BROKEN), 18, "full"))).toBe("A");
  });
  it("an eighteen with no index, front, back and whole: the last hole decides every time", () => {
    const none = course("zz-none", new Array(18).fill(0));
    expect(won(NINE, cardsOn(none, 9, "front"))).toBe("A");
    expect(won(NINE, cardsOn(none, 9, "back"))).toBe("A");
    expect(won([...NINE, ...new Array<HoleResult>(8).fill(H), H], cardsOn(none, 18, "full"))).toBe("H");
  });
});

describe("a match already decided keeps its result; only a result entered since is decided by the rule", () => {
  const none = course("zz-none", new Array(18).fill(0));
  it("entered on 11 December: still B's on holes 1, 2 and 3, as it was told; entered on 13 December: A's on the last", () => {
    expect(won(NINE, cardsOn(none, 9, "front", BEFORE))).toBe("B");
    expect(won(NINE, cardsOn(none, 9, "front", AFTER))).toBe("A");
  });
  it("the same for a figure used twice", () => {
    const broken = course("zz-c", [...FRONT_BROKEN, ...BACK_WHOLE]);
    expect(won(NINE, cardsOn(broken, 9, "front", BEFORE))).toBe("B");
    expect(won(NINE, cardsOn(broken, 9, "front", AFTER))).toBe("A");
  });
  it("and the line a player reads says why on the new one, and is the old line on the old one", () => {
    const line = (at: Date) =>
      matchLine({ aId: "ann", bId: "bea", aName: "Ann", bName: "Bea", holes: NINE, tiebreak: { sequence: ["toughest-3", "last-1"], strokeIndex: () => cardsOn(none, 9, "front", at)({ id: "m" }) } });
    expect(line(BEFORE)).toBe("Bea won on the countback (toughest 3 holes (by stroke index): 3–0)");
    expect(line(AFTER)).toBe("Ann won on the countback (last hole: 1–0; toughest holes not counted: the card has no stroke index)");
  });
  it("a match left halved says why too", () => {
    const stays = matchLine({ aId: "ann", bId: "bea", aName: "Ann", bName: "Bea", holes: NINE, tiebreak: { sequence: ["toughest-3"], strokeIndex: new Array(9).fill(0) } });
    expect(stays).toBe("Halved — all square after 9 (toughest holes not counted: the card has no stroke index)");
  });
});

/**
 * PLAYERS LEVEL IN THE TABLE, the same holes asked of a whole record. Ann (8.4) beat Cat at the home club; Bea (12.1)
 * beat Dee at a club whose card has no index. Both 3 points. Chain: toughest 3, then lower handicap.
 *   Ann's match: she won holes 1, 2, 4; lost hole 3. The home card's 1, 2, 3 are holes 3, 12, 5: Ann is 1 down on them.
 *   Bea's match is the same card of results, and nothing says which of those holes were the hardest.
 *   Right: the step cannot be asked of these two, so the lower handicap decides: Ann.
 *   Wrong twice over: Bea on holes 1, 2 and 3 is 1 up (until 12 Dec), and Bea counted as level (0) still beats Ann's -1.
 */
describe("players level in the table, one of them on a card that cannot order its holes", () => {
  const who = (id: string, handicap: number, seed: number): Player => ({ id, name: id, handicap, seed });
  const players = [who("bea", 12.1, 1), who("ann", 8.4, 2), who("cat", 20.3, 3), who("dee", 21.7, 4)];
  const wins: HoleResult[] = [A, A, B, A, ...new Array<HoleResult>(14).fill(H)];
  const matches = [match("at-home", wins, "ann", "cat"), match("away", wins, "bea", "dee")];
  const table = (awayIndex: number[]) => {
    const away = course("zz-away", awayIndex);
    const cards = countbackCardsFor(
      ELSEWHERE,
      [{ id: "zz-wk", courseId: null, holes: 18 }],
      [{ id: "at-home", stageId: "zz-wk", scoredAt: AFTER }, { id: "away", stageId: "zz-wk", courseId: "zz-away", scoredAt: AFTER }],
      (id) => (id === "zz-away" ? away : null),
    );
    return computeStandings(players, matches, { ...DEFAULT_SCORING, tiebreakers: ["toughest-3", "lower-handicap"] }, {}, cards, []).map((r) => r.player.id);
  };
  it("the step is not applied to either, and the next step decides: Ann, then Bea", () => {
    expect(table(new Array(18).fill(0)).slice(0, 2)).toEqual(["ann", "bea"]);
    expect(table([1, ...REAL_18.slice(1)]).slice(0, 2)).toEqual(["ann", "bea"]);
  });
  it("CONTROL: with a real card away (hole 1 its hardest, then 2, then 4) Bea is 3 up on the toughest and leads", () => {
    const easy = [1, 2, 18, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 4];
    expect(table(easy).slice(0, 2)).toEqual(["bea", "ann"]);
  });
});

it("ONE PLACE ranks a card's holes by its index for a tie: no second sort in the two files that decide one", () => {
  const sorts = (code: string) => code.match(/\.sort\(\(a, b\) => [^)]*(strokeIndex\[|\.si\b)/g) ?? [];
  expect(sorts("holes.sort((a, b) => a.si - b.si)"), "CONTROL: the copy standings.ts held").toHaveLength(1);
  expect(sorts(readSource("src/lib/domain/match-tiebreak.ts"))).toHaveLength(1);
  expect(sorts(readSource("src/lib/domain/standings.ts"))).toHaveLength(0);
});
