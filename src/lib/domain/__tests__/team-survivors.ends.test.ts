/**
 * Tests written to kill the survivors, uncovered mutants and timeouts of a Stryker run on `domain/team.ts`
 * (nightly run 48798733972, the QA & Test Director's exit condition 4 of 12 Dec 2026).
 *
 * Every expected figure is worked BY HAND from the Rules of Golf and the Rules of Handicapping, on a card
 * written out in the comment beside the case, never by running the function and copying its answer:
 *
 *   Rules of Golf, Rule 21 / 23    a side's score on a hole in a better-ball format is the sum of the counting
 *                                  balls (one in four-ball, two in a "best two of four"); the par it is held
 *                                  against is the par of THOSE balls, so best two of four on a par 4 is
 *                                  measured against 4 + 4 = 8.
 *   Rules of Golf, Rule 3.2b(1)    a side concedes a hole only when every ball of it is out of the hole.
 *   Rules of Handicapping 6.2      strokes are given by stroke index (Appendix E); no index, no place for them.
 *   Rules of Handicapping App. C   a side handicap is a share of the players' handicaps, rounded once.
 *
 * Every call goes through `endsWithin`: several of the mutants here turn a loop endless, and an endless loop
 * cannot be failed by an assertion (`src/lib/__tests__/ends-within.ts`).
 */
import { describe, it, expect } from "vitest";
import * as team from "../team";
import { endsWithin } from "../../__tests__/ends-within";

const aggregateTeamCard = (...a: Parameters<typeof team.aggregateTeamCard>) => endsWithin(() => team.aggregateTeamCard(...a));
const singleBallTeamCard = (...a: Parameters<typeof team.singleBallTeamCard>) => endsWithin(() => team.singleBallTeamCard(...a));
const sideHandicap = (...a: Parameters<typeof team.sideHandicap>) => endsWithin(() => team.sideHandicap(...a));
const committeeWeights = (...a: Parameters<typeof team.committeeWeights>) => endsWithin(() => team.committeeWeights(...a));
const matchHolesOffTheLow = (...a: Parameters<typeof team.matchHolesOffTheLow>) => endsWithin(() => team.matchHolesOffTheLow(...a));
const typedAllowance = (...a: Parameters<typeof team.typedAllowance>) => endsWithin(() => team.typedAllowance(...a));

const PARS18 = Array<number>(18).fill(4);
const SI18 = Array.from({ length: 18 }, (_, i) => i + 1);
/** A card with pars and NO stroke index: every hole stores 0 (`needsStrokeIndex`). */
const NO_INDEX = Array<number>(18).fill(0);

const blank = { net: null, gross: null, playerId: "", points: 0 };
const member = (playerId: string, strokes: (number | null)[], courseHandicap: number) => ({ playerId, strokes, courseHandicap });

describe("best two of four on a hole where the strokes cannot be placed (team.ts 212, 214, 218)", () => {
  // Card: par 4 on every hole, NO stroke index. Four partners, each handicap 10 (so each is GIVEN strokes
  // that cannot be placed: no net). All four return a 5 on the first hole. Best two balls count.
  //   side's score  5 + 5 = 10        par for the two balls  4 + 4 = 8        to par  10 - 8 = +2
  const four = ["A", "B", "C", "D"].map((id) => member(id, [5], 10));

  it("the side's gross is the two scores added, the par is two pars, and the side is two over", () => {
    const card = aggregateTeamCard(four, PARS18, NO_INDEX, 100, 2);
    expect(card.holes[0]).toEqual({ net: null, gross: 10, playerId: "", points: 0 });
    expect(card.grossTotal).toBe(10);
    expect(card.toPar).toBe(2);
    expect(card.played).toBe(1);
    expect(card.netKnown).toBe(false);
    expect(card.grossKnown).toBe(true);
    expect(card.parKnown).toBe(true);
  });

  it("best ONE of the same four is a 5 against a par of 4: one over", () => {
    const card = aggregateTeamCard(four, PARS18, NO_INDEX, 100, 1);
    expect(card.holes[0].gross).toBe(5);
    expect(card.toPar).toBe(1);
  });

  it("best three of the same four is 15 against 12: three over", () => {
    const card = aggregateTeamCard(four, PARS18, NO_INDEX, 100, 3);
    expect(card.holes[0].gross).toBe(15);
    expect(card.toPar).toBe(3);
  });

  it("balls that made different scores leave the gross unknown, and say so", () => {
    // 5 and 6, nobody can say whose strokes count: the gross is not known for the hole.
    const mixed = [member("A", [5], 10), member("B", [6], 10)];
    const card = aggregateTeamCard(mixed, PARS18, NO_INDEX, 100, 1);
    expect(card.holes[0]).toEqual(blank);
    expect(card.grossKnown).toBe(false);
    expect(card.grossTotal).toBe(0);
  });
});

describe("what the side may be told when some ball's net cannot be worked (team.ts 179, 204)", () => {
  // Card: par 4, NO stroke index. A plays off 0 (needs no strokes: net 5). B plays off 10 (strokes cannot be
  // placed: no net). Both made 5 on the first hole. Best ball, net basis.
  const mix = [member("A", [5], 0), member("B", [5], 10)];

  it("the points are not known, the net is not known, and the hole is returned but not scored", () => {
    const card = aggregateTeamCard(mix, PARS18, NO_INDEX, 100, 1);
    expect(card.pointsKnown).toBe(false);
    expect(card.netKnown).toBe(false);
    expect(card.holes[0]).toEqual({ net: null, gross: 5, playerId: "", points: 0 });
  });

  it("two balls with different scores, one net unworkable: the hole is blank and the gross unknown", () => {
    // A: 4 (net 4). B: 5 (net unknown). Which counts cannot be known.
    const card = aggregateTeamCard([member("A", [4], 0), member("B", [5], 10)], PARS18, NO_INDEX, 100, 1);
    expect(card.holes[0]).toEqual(blank);
    expect(card.grossKnown).toBe(false);
  });
});

describe("a GROSS side whose best ball has no net (team.ts 230, 231)", () => {
  // Card: par 4, NO stroke index. A plays off 0, gross 5, net 5, Stableford 2 - (5 - 4) = 1.
  // B plays off 10 (no place for the strokes: no net), gross 4. Best TWO balls, counted on gross.
  //   counted: B (4) and A (5)   gross 9   par 4 + 4 = 8   to par +1
  //   net of the pair: B's cannot be worked, so the pair's net is not known.
  //   points: B none (no net to score from) 0, A 1 = 1
  const pair = [member("A", [5], 0), member("B", [4], 10)];

  it("the gross is the better gross balls, the net is NOT known, and the card says so", () => {
    const card = aggregateTeamCard(pair, PARS18, NO_INDEX, 100, 2, "gross");
    expect(card.holes[0]).toEqual({ net: null, gross: 9, playerId: "B", points: 1 });
    expect(card.netKnown).toBe(false);
    expect(card.netTotal).toBe(0);
    expect(card.grossTotal).toBe(9);
    expect(card.toPar).toBe(1);
    expect(card.pointsKnown).toBe(false);
    expect(card.grossKnown).toBe(true);
  });

  it("one ball counted whose net cannot be worked: still no net", () => {
    const card = aggregateTeamCard(pair, PARS18, NO_INDEX, 100, 1, "gross");
    expect(card.holes[0]).toEqual({ net: null, gross: 4, playerId: "B", points: 0 });
    expect(card.netKnown).toBe(false);
  });
});

describe("which ball counts: the better GROSS on a gross round, the better NET on a net one (team.ts 192)", () => {
  // Hole 1 (stroke index 1, par 4). B is a 30: 30 strokes over 18 holes is one on every hole and a second on
  // the twelve hardest (30 - 18 = 12), so SI 1 gets TWO. A plays off 0.
  //   A  gross 4  net 4        B  gross 5  net 5 - 2 = 3
  // B is listed FIRST so that the input order is not the answer.
  const members = [member("B", [5], 30), member("A", [4], 0)];

  it("on a gross round the 4 counts, though the 5 is the lower net", () => {
    const card = aggregateTeamCard(members, PARS18, SI18, 100, 1, "gross");
    expect(card.holes[0]).toMatchObject({ gross: 4, net: 4, playerId: "A", points: 2 });
    expect(card.toPar).toBe(0);
  });

  it("and it does not matter who is listed first: the 4 counts with A listed first as well", () => {
    // The sort of two entries reverses or keeps them by the SIGN of the comparison, so the better gross ball
    // is tried in both places.
    const card = aggregateTeamCard([member("A", [4], 0), member("B", [5], 30)], PARS18, SI18, 100, 1, "gross");
    expect(card.holes[0]).toMatchObject({ gross: 4, net: 4, playerId: "A" });
    const net = aggregateTeamCard([member("A", [4], 0), member("B", [5], 30)], PARS18, SI18, 100, 1);
    expect(net.holes[0]).toMatchObject({ gross: 5, net: 3, playerId: "B" });
  });

  it("on a net round the net 3 counts, though it is the higher gross", () => {
    const card = aggregateTeamCard(members, PARS18, SI18, 100, 1);
    expect(card.holes[0]).toMatchObject({ gross: 5, net: 3, playerId: "B", points: 3 });
    expect(card.toPar).toBe(1);
  });

  it("a gross tie is broken by the lower net (both 5 gross; B's net 3 beats A's 5)", () => {
    const card = aggregateTeamCard([member("A", [5], 0), member("B", [5], 30)], PARS18, SI18, 100, 1, "gross");
    expect(card.holes[0]).toMatchObject({ gross: 5, net: 3, playerId: "B" });
  });
});

describe("a hole nobody holed out, and a score that is not a number (team.ts 172, 196, 202)", () => {
  it("a hole with no score from anyone is blank, with no player named, and is not counted as played", () => {
    const card = aggregateTeamCard([member("A", [], 0), member("B", [], 0)], PARS18, SI18, 100, 1);
    expect(card.holes).toHaveLength(18);
    for (const hole of card.holes) expect(hole).toEqual(blank);
    expect(card.played).toBe(0);
  });

  it("NaN is no score: the partner who made a 5 counts, not the one who typed nothing sensible", () => {
    // A: NaN on hole 1.  B: 5 (par 4, off 0, net 5).
    const card = aggregateTeamCard([member("A", [Number.NaN], 0), member("B", [5], 0)], PARS18, SI18, 100, 1);
    expect(card.holes[0]).toEqual({ net: 5, gross: 5, playerId: "B", points: 1 });
    expect(card.grossTotal).toBe(5);
  });

  it("a hole with no par on the card scores no points and the to-par leaves it out", () => {
    // Card: [4, 0] (no par on 2), index [1, 2]. Both off 0. A: 5 on hole 1, 2 on hole 2.
    //   hole 1: 2 - (5 - 4) = 1 point, 1 over par.   hole 2: no par: no points, nothing to par.
    const card = aggregateTeamCard([member("A", [5, 2], 0)], [4, 0], [1, 2], 100, 1);
    expect(card.parKnown).toBe(false);
    expect(card.pointsKnown).toBe(false);
    expect(card.pointsTotal).toBe(1);
    expect(card.grossTotal).toBe(7);
    expect(card.toPar).toBe(1);
    expect(card.holes[1]).toEqual({ net: 2, gross: 2, playerId: "A", points: 0 });
  });
});

describe("how many holes a side's card covers (team.ts 276-279)", () => {
  // A nine-hole card (nine pars, indexes 1-9). A returned twelve holes, B three, C only a NaN at hole 15.
  // The card covers the furthest hole that carries a real score: twelve.
  const nine = Array<number>(9).fill(4);
  const si9 = Array.from({ length: 9 }, (_, i) => i + 1);
  const twelve = Array<number | null>(12).fill(4);
  const withNaN: (number | null)[] = Array<number | null>(15).fill(null);
  withNaN[14] = Number.NaN;

  it("is the furthest hole ANY partner returned, not the last partner's", () => {
    const card = aggregateTeamCard([member("A", twelve, 0), member("B", [4, 4, 4], 0)], nine, si9, 100, 1);
    expect(card.holes).toHaveLength(12);
    expect(card.played).toBe(12);
  });

  it("a NaN past the end of the card does not lengthen it", () => {
    const card = aggregateTeamCard([member("A", twelve, 0), member("B", [4, 4, 4], 0), member("C", withNaN, 0)], nine, si9, 100, 1);
    expect(card.holes).toHaveLength(12);
  });

  it("a card with no holes and no scores has no holes", () => {
    expect(aggregateTeamCard([member("A", [], 0)], [], [], 100, 1).holes).toEqual([]);
    expect(singleBallTeamCard([], [], 0, []).holes).toEqual([]);
  });

  it("a single ball: the card's nine, scores up to the eleventh give eleven", () => {
    const strokes: (number | null)[] = Array<number | null>(11).fill(4);
    expect(singleBallTeamCard(strokes, nine, 0, si9).holes).toHaveLength(11);
  });
});

describe("a single ball's card (team.ts 387-419)", () => {
  // Pars [4, 4, none], index [1, 2, 3], side plays off 0 (no strokes anywhere).
  //   hole 1: 3 on par 4   net 3   points 2 - (3 - 4) = 3
  //   hole 2: 6 on par 4   net 6   points 2 - (6 - 4) = 0
  //   hole 3: 1 on NO par  net 1   no par, so no points (never 1 point against an invented par)
  //   gross 3 + 6 + 1 = 10    net 10    points 3    to par over the two holes with a par: 9 - 8 = +1
  const card = () => singleBallTeamCard([3, 6, 1], [4, 4, 0], 0, [1, 2, 3]);

  it("adds the holes up and says what it cannot work", () => {
    const c = card();
    expect(c.holes).toEqual([
      { net: 3, gross: 3, playerId: "", points: 3 },
      { net: 6, gross: 6, playerId: "", points: 0 },
      { net: 1, gross: 1, playerId: "", points: 0 },
    ]);
    expect(c.grossTotal).toBe(10);
    expect(c.netTotal).toBe(10);
    expect(c.pointsTotal).toBe(3);
    expect(c.played).toBe(3);
    expect(c.toPar).toBe(1);
    expect(c.parKnown).toBe(false);
    expect(c.pointsKnown).toBe(false);
    expect(c.netKnown).toBe(true);
    expect(c.grossKnown).toBe(true);
  });

  it("a hole with no score is blank and is not a hole played; NaN is no score", () => {
    const c = singleBallTeamCard([4, Number.NaN, null], [4, 4, 4], 0, [1, 2, 3]);
    expect(c.holes).toEqual([{ net: 4, gross: 4, playerId: "", points: 2 }, blank, blank]);
    expect(c.grossTotal).toBe(4);
    expect(c.played).toBe(1);
  });
});

describe("a side handicap, and a committee's own shares (team.ts 309, 333-338)", () => {
  it("an empty list of shares is no shares: the partners' handicaps are combined", () => {
    // 10 + 12 = 22 at 100%: 22 (never 0 for want of a share)
    expect(sideHandicap([10, 12], 100, [])).toBe(22);
    expect(sideHandicap([10, 12], 100)).toBe(22);
  });

  it("a share of nought is a share, and 100 is a share", () => {
    expect(committeeWeights([100, 0], 2)).toEqual([100, 0]);
    expect(committeeWeights([0, 100], 2)).toEqual([0, 100]);
    // 8 and 12, shares 60 / 0: lowest first, 8 x 60% = 4.8 -> 5 (a stroke from 4.5 up)
    expect(sideHandicap([12, 8], 100, committeeWeights([60, 0], 2) as number[])).toBe(5);
  });

  it("a share outside 0 to 100, or nothing but noughts, or the wrong number of them, is refused", () => {
    expect(committeeWeights([0, 0], 2)).toBeNull();
    expect(committeeWeights([60, 0, 0], 2)).toBeNull();
    expect(committeeWeights([101, 0], 2)).toBeNull();
    expect(committeeWeights([-1, 50], 2)).toBeNull();
    expect(committeeWeights([], 2)).toBeNull();
    expect(committeeWeights(null, 2)).toBeNull();
    expect(committeeWeights([Number.NaN, 50], 2)).toBeNull();
  });
});

describe("match play off the low: who wins a hole (team.ts 524-577)", () => {
  const SI9 = Array.from({ length: 9 }, (_, i) => i + 1);
  const ball = (strokes: (number | null)[], playingHandicap = 0, pickedUp?: boolean[]) => ({ strokes, playingHandicap, pickedUp });

  it("nobody in the match: no holes", () => {
    expect(matchHolesOffTheLow([], [], SI9, 9)).toEqual([]);
  });

  it("a side with nobody on it cannot concede a hole: the hole is undecided", () => {
    expect(matchHolesOffTheLow([], [ball([4])], [1], 1)).toEqual([null]);
    expect(matchHolesOffTheLow([ball([4])], [], [1], 1)).toEqual([null]);
  });

  it("a partner who picks up does not concede the side's hole while the other is still in it (Rule 3.2b)", () => {
    // A: ball 1 picked up, ball 2 made 4.  B: one ball, 5.  A's best is 4: A wins the hole.
    const a = [ball([null], 0, [true]), ball([4])];
    expect(matchHolesOffTheLow(a, [ball([5])], [1], 1)).toEqual(["A"]);
    expect(matchHolesOffTheLow([ball([5])], a, [1], 1)).toEqual(["B"]);
  });

  it("every ball picked up concedes the hole to the other side; both sides picking up halves it", () => {
    expect(matchHolesOffTheLow([ball([null], 0, [true]), ball([null], 0, [true])], [ball([5])], [1], 1)).toEqual(["B"]);
    expect(matchHolesOffTheLow([ball([null], 0, [true])], [ball([null], 0, [true])], [1], 1)).toEqual(["H"]);
  });

  it("a ball that picked up has no score, whatever number is still typed against it", () => {
    // A: ball 1 typed 3 but PICKED UP, ball 2 made 5.  B made 4.  A's score is the 5: B wins.
    const a = [ball([3], 0, [true]), ball([5])];
    expect(matchHolesOffTheLow(a, [ball([4])], [1], 1)).toEqual(["B"]);
  });

  it("a ball marked NOT picked up counts normally", () => {
    expect(matchHolesOffTheLow([ball([4], 0, [false])], [ball([5], 0, [false])], [1], 1)).toEqual(["A"]);
  });

  it("a score that is not a number is no score", () => {
    // A: ball 1 NaN, ball 2 made 5.  B made 6.  A's best is the 5: A wins.
    expect(matchHolesOffTheLow([ball([Number.NaN]), ball([5])], [ball([6])], [1], 1)).toEqual(["A"]);
  });

  it("a side that has returned nothing leaves the hole undecided, never won by the other side's score", () => {
    expect(matchHolesOffTheLow([ball([null])], [ball([5])], [1], 1)).toEqual([null]);
    expect(matchHolesOffTheLow([ball([5])], [ball([null])], [1], 1)).toEqual([null]);
  });

  it("past the end of the card, balls off the same figure still play the hole, taking no strokes", () => {
    // Nine-hole index, ten holes, both off 5. Nine halved at 4 each, then A 4 beats B 5 on the tenth.
    const nine = Array<number>(9).fill(4);
    const a = ball([...nine, 4], 5);
    const b = ball([...nine, 5], 5);
    expect(matchHolesOffTheLow([a], [b], SI9, 10)).toEqual([...Array<"H">(9).fill("H"), "A"]);
  });
});

describe("the allowance a person types (team.ts 609-615)", () => {
  const REFUSED = "Enter the allowance as a whole percentage from 1 to 100.";

  it("a whole percentage from 1 to 100 is taken, spaces round it trimmed", () => {
    expect(typedAllowance("85")).toEqual({ ok: true, percent: 85 });
    expect(typedAllowance(" 85 ")).toEqual({ ok: true, percent: 85 });
    expect(typedAllowance("1")).toEqual({ ok: true, percent: 1 });
    expect(typedAllowance("100")).toEqual({ ok: true, percent: 100 });
  });

  it("only digits are a percentage: nothing a number parser would forgive", () => {
    // Number("") is 0, Number("1e1") is 10, Number("5.0") is 5, Number("+5") is 5, Number("0x1F") is 31:
    // each would be a percentage if the text were not held to digits.
    for (const text of ["", "   ", "1e1", "5.0", "+5", "0x1F", "abc", "-5", "8 5", "85%"]) {
      expect(typedAllowance(text), JSON.stringify(text)).toEqual({ ok: false, error: REFUSED });
    }
  });

  it("101 is too many; nought is scratch and says where to go instead", () => {
    expect(typedAllowance("101")).toEqual({ ok: false, error: REFUSED });
    const zero = typedAllowance("0");
    expect(zero.ok).toBe(false);
    expect((zero as { error: string }).error).toContain("0% is playing off scratch");
    expect(typedAllowance("00").ok).toBe(false);
  });
});
