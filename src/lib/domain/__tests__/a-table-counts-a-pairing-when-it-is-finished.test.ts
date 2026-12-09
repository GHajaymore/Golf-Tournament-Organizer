import { describe, it, expect } from "vitest";
import {
  finishedPairingPoints,
  forfeitPoints,
  forfeitThatCounts,
  meetingPoints,
  pairingFinished,
  LEAGUE_POINTS_SYSTEMS,
  type PairingResult,
} from "../league-meeting";
import type { HoleResult } from "../types";

/**
 * A TABLE COUNTS A PAIRING WHEN IT IS FINISHED, AND A FORFEIT FINISHES IT
 * (Golf Pro ruling, 8 Dec 2026).
 *
 * The interclub meeting (`meetingPoints`) added every pairing's points as they
 * stood, so under "holes", "holes-and-match" and "nassau" a meeting total moved
 * hole by hole while its four-balls were still on the course. The team-match
 * table had the same defect (its cells are in `matrix-team-match-standings`).
 *
 * Every figure below is worked by hand from Rule 3.2a(3) (a match is won when a
 * side leads by more holes than remain), Rule 3.2b(1) (a match or a hole may be
 * conceded, the match only before it is decided, and is won by the opponent),
 * and typed in.
 * Cards are "A", "B", "H" a hole and "." a hole not played.
 */

const card = (s: string, length = 18): HoleResult[] =>
  Array.from({ length }, (_, i) => {
    const c = s[i] ?? ".";
    return c === "A" || c === "B" || c === "H" ? c : null;
  });
const H = (n: number) => "H".repeat(n);

// A wins the 1st, the other 17 halved: 1 UP after 18.
const won1 = "A" + H(17);
// Seven holes: A A H B A H A = A 4, B 1, 2 halved; A 3 up with 11 to play — not over. The front nine IS decided:
// 3 up with 2 of its holes left (3&2).
const hole7 = "AAHBAHA";
// A wins six, seven halved: 6 up with 5 left at the 13th = 6&5. Under Nassau the back nine (four halved) is live.
const closed65 = "AAAAAA" + H(7);
// The same, played on: back nine HHHH then B B B — B 3 up with 2 left at the 16th, so the back nine is decided.
const playedOn = closed65 + "BBBBB";

describe("pairingFinished: the one test a table asks", () => {
  it("a forfeit finishes a pairing under every system, even on a card nobody has touched", () => {
    for (const system of LEAGUE_POINTS_SYSTEMS) {
      expect(pairingFinished(card(""), system, "A", false, null), system).toBe(true);
      expect(pairingFinished(card(""), system, "B", false, null), system).toBe(true);
      expect(pairingFinished([], system, "B", false, null), `${system}, a stored "[]"`).toBe(true);
    }
  });

  it("CONTROL: with no forfeit, an untouched card is not finished under any system", () => {
    for (const system of LEAGUE_POINTS_SYSTEMS) {
      expect(pairingFinished(card(""), system, null, false, null), system).toBe(false);
      expect(pairingFinished([], system, null, false, null), system).toBe(false);
    }
  });

  it("a match on the 7th is not finished under any system, though its Nassau front nine is decided", () => {
    for (const system of LEAGUE_POINTS_SYSTEMS) {
      expect(pairingFinished(card(hole7), system, null, false, null), system).toBe(false);
    }
  });

  it("6&5: finished for match, holes and holes-and-match; under Nassau the back nine is still live", () => {
    expect(pairingFinished(card(closed65), "match", null, false, null)).toBe(true);
    expect(pairingFinished(card(closed65), "holes", null, false, null)).toBe(true);
    expect(pairingFinished(card(closed65), "holes-and-match", null, false, null)).toBe(true);
    expect(pairingFinished(card(closed65), "nassau", null, false, null)).toBe(false);
  });

  it("6&5 played on until the back nine is decided: finished under Nassau too", () => {
    expect(pairingFinished(card(playedOn), "nassau", null, false, null)).toBe(true);
  });

  it("a whole card halved is finished (all holes played)", () => {
    for (const system of LEAGUE_POINTS_SYSTEMS) {
      expect(pairingFinished(card(H(18)), system, null, false, null), system).toBe(true);
    }
  });
});

describe("forfeitPoints: what a forfeited pairing is worth", () => {
  it("a walkover before a ball is hit: match 1-0, holes 18-0, holes-and-match 18 + 2 - 0, nassau 3-0", () => {
    // B forfeits: every one of the eighteen holes is conceded to A (Rule 3.2b), and each Nassau match goes to A.
    expect(forfeitPoints(card(""), "match", "B", 2, null)).toEqual([1, 0]);
    expect(forfeitPoints(card(""), "holes", "B", 2, null)).toEqual([18, 0]);
    expect(forfeitPoints(card(""), "holes-and-match", "B", 2, null)).toEqual([20, 0]);
    expect(forfeitPoints(card(""), "nassau", "B", 2, null)).toEqual([3, 0]);
  });

  it("the other side forfeiting is the mirror", () => {
    expect(forfeitPoints(card(""), "match", "A", 2, null)).toEqual([0, 1]);
    expect(forfeitPoints(card(""), "holes", "A", 2, null)).toEqual([0, 18]);
    expect(forfeitPoints(card(""), "holes-and-match", "A", 2, null)).toEqual([0, 20]);
    expect(forfeitPoints(card(""), "nassau", "A", 2, null)).toEqual([0, 3]);
  });

  it("a nine-hole walkover is 9-0 on holes and one Nassau point", () => {
    expect(forfeitPoints(card("", 9), "holes", "B", 2, null)).toEqual([9, 0]);
    expect(forfeitPoints(card("", 9), "holes-and-match", "B", 2, null)).toEqual([11, 0]);
    expect(forfeitPoints(card("", 9), "nassau", "B", 2, null)).toEqual([1, 0]);
  });

  it("a stored empty card is an untouched eighteen", () => {
    expect(forfeitPoints([], "holes", "B", 2, null)).toEqual([18, 0]);
    expect(forfeitPoints([], "nassau", "B", 2, null)).toEqual([3, 0]);
  });

  it("the side that forfeits keeps its card and no more; the winner is never below it", () => {
    // B B B H H: B 3 up after 5, then B forfeits. A: 0 won + 2 halved / 2 = 1, plus the 13 holes not played = 14.
    // B: 3 won + 1 = 4. Bonus 2 to A under holes-and-match. Nassau: the front nine (B 3 up, 4 left) is not decided
    // and nothing else is, so all three go to A.
    const led = card("BBBHH");
    expect(forfeitPoints(led, "match", "B", 2, null)).toEqual([1, 0]);
    expect(forfeitPoints(led, "holes", "B", 2, null)).toEqual([14, 4]);
    expect(forfeitPoints(led, "holes-and-match", "B", 2, null)).toEqual([16, 4]);
    expect(forfeitPoints(led, "nassau", "B", 2, null)).toEqual([3, 0]);
  });

  it("nassau: a match already decided on the card stands, even for the side that forfeits", () => {
    // Front nine A A A A A H H H H: A 5 up with 4 left at the 5th, decided for A. Then B B on the 10th and 11th and A
    // forfeits. Front stands: A 1. Back (B 2 up, 7 left) is not decided: to B. Overall (A 3 up, 7 left) is not
    // decided: to B. A 1, B 2.
    expect(forfeitPoints(card("AAAAA" + H(4) + "BB"), "nassau", "A", 2, null)).toEqual([1, 2]);
  });

  it("nassau: a nine already halved stays halved", () => {
    // The front nine all halved (decided: all nine played, level): ½ each. B forfeits on the 10th tee: the back and
    // the overall go to A. A 2.5, B 0.5.
    expect(forfeitPoints(card(H(9)), "nassau", "B", 2, null)).toEqual([2.5, 0.5]);
  });

  it("holes played on after a closeout stay nobody's", () => {
    // 6&5 played on (B wins the last five), then B forfeits. The match was decided at the 13th (Rule 3.2a(3)), so
    // nothing is left to concede and the forfeit is ignored (Golf Pro, 8 Dec 2026): the counted card is the thirteen
    // holes to the closeout, A 6 + 7/2 = 9.5, B 0 + 7/2 = 3.5. The five holes played on are nobody's.
    expect(forfeitPoints(card(playedOn), "holes", "B", 2, null)).toEqual([9.5, 3.5]);
  });
});

describe("a forfeit stored on a pairing already decided is ignored (Golf Pro, 8 Dec 2026)", () => {
  // QA's case: A closed it 6&5 at the 13th, B won the five played on, and THEN A is recorded as forfeiting.
  // Rule 3.2b(1): a match may be conceded only before it is decided; it was decided at the 13th. The card stands.
  it("forfeitThatCounts is null on a decided card, whichever side it names, under every system", () => {
    for (const system of LEAGUE_POINTS_SYSTEMS) {
      expect(forfeitThatCounts(card(playedOn), system, "A", null), system).toBeNull();
      expect(forfeitThatCounts(card(playedOn), system, "B", null), system).toBeNull();
      // CONTROL: on a card still being played it counts.
      expect(forfeitThatCounts(card(hole7), system, "A", null), system).toBe("A");
      expect(forfeitThatCounts([], system, "B", null), `${system}, a walkover`).toBe("B");
    }
  });

  it("the points are the card's, worked by hand", () => {
    // holes: 13 counted holes, A 6 + 7/2 = 9.5, B 0 + 7/2 = 3.5 (#1630 gave 9.5 - 8.5: the five played on to B).
    expect(finishedPairingPoints(card(playedOn), "holes", "A", false, 2, null)).toEqual([9.5, 3.5]);
    // match: A won 6&5: 1 - 0 (#1630 gave 0 - 1, the forfeit flipping it).
    expect(finishedPairingPoints(card(playedOn), "match", "A", false, 2, null)).toEqual([1, 0]);
    // holes-and-match, bonus 2: 9.5 + 2 = 11.5, 3.5 (#1630 gave 9.5 - 10.5).
    expect(finishedPairingPoints(card(playedOn), "holes-and-match", "A", false, 2, null)).toEqual([11.5, 3.5]);
    // nassau: front A (5 up, 4 left at the 5th), back B (3 up, 2 left at the 16th), overall A 6&5: 2 - 1, unchanged.
    expect(finishedPairingPoints(card(playedOn), "nassau", "A", false, 2, null)).toEqual([2, 1]);
    // forfeitPoints asked directly says the same.
    expect(forfeitPoints(card(playedOn), "holes", "A", 2, null)).toEqual([9.5, 3.5]);
  });

  it("a Nassau with its back nine live can still be forfeited, and the forfeit concedes only that nine", () => {
    // closed65: front A, overall A 6&5, back nine four halved with five to play. A forfeits: front and overall stand
    // for A, the back nine goes to B. A 2, B 1. B forfeits instead: all three A's, 3 - 0.
    expect(forfeitThatCounts(card(closed65), "nassau", "A", null)).toBe("A");
    expect(finishedPairingPoints(card(closed65), "nassau", "A", false, 2, null)).toEqual([2, 1]);
    expect(finishedPairingPoints(card(closed65), "nassau", "B", false, 2, null)).toEqual([3, 0]);
    // CONTROL: under match play the same card is decided (6&5), so a forfeit there is ignored.
    expect(finishedPairingPoints(card(closed65), "match", "A", false, 2, null)).toEqual([1, 0]);
  });
});

describe("a Nassau walk-in is finished when the round is closed, its undecided nine halved (Golf Pro, 8 Dec 2026)", () => {
  // (b) A wins the first nine, B the 10th, the 11th halved: overall A 9 up then 8 up with 7 left = 8&7 at the 11th.
  // Front A (decided at the 5th). Back nine B 1 up with 7 to play: undecided.
  const walkB = "AAAAAAAAA" + "BH";

  it("(a) 6&5 at the 13th, back nine level with five left, round closed: A 2.5, B 0.5", () => {
    // Front A 1, overall A 1, back nine undecided and halved: ½ each.
    expect(pairingFinished(card(closed65), "nassau", null, true, null)).toBe(true);
    expect(finishedPairingPoints(card(closed65), "nassau", null, true, 2, null)).toEqual([2.5, 0.5]);
  });

  it("(b) the back nine is halved even when the side that closed out is LOSING it: A 2.5, B 0.5, never 3 - 0", () => {
    expect(pairingFinished(card(walkB), "nassau", null, true, null)).toBe(true);
    expect(finishedPairingPoints(card(walkB), "nassau", null, true, 2, null)).toEqual([2.5, 0.5]);
  });

  it("(c) the same as (a) with the round NOT closed: pending, 0 - 0", () => {
    expect(pairingFinished(card(closed65), "nassau", null, false, null)).toBe(false);
    expect(finishedPairingPoints(card(closed65), "nassau", null, false, 2, null)).toEqual([0, 0]);
  });

  it("(d) as (a), B walked off and its forfeit is recorded: A 3, B 0, closed or not", () => {
    expect(finishedPairingPoints(card(closed65), "nassau", "B", true, 2, null)).toEqual([3, 0]);
    expect(finishedPairingPoints(card(closed65), "nassau", "B", false, 2, null)).toEqual([3, 0]);
  });

  it("CONTROL: an overall match still live at the close is not a walk-in; and closing changes nothing else", () => {
    // hole7: A 3 up with 11 to play. Not finished under any system, closed or not.
    for (const system of LEAGUE_POINTS_SYSTEMS) {
      expect(pairingFinished(card(hole7), system, null, true, null), system).toBe(false);
      expect(finishedPairingPoints(card(hole7), system, null, true, 2, null), system).toEqual([0, 0]);
    }
    // A Nassau decided on the card scores the same, closed or not: playedOn 2 - 1.
    expect(finishedPairingPoints(card(playedOn), "nassau", null, true, 2, null)).toEqual([2, 1]);
  });

  it("the interclub meeting: (a) with the round closed is 2.5 - 0.5; open, 0 - 0", () => {
    const pr = (s: string): PairingResult => ({ parentA: "zz-club-x", parentB: "zz-club-y", holes: card(s), forfeitedBy: null, resultOnly: null });
    expect(meetingPoints([pr(closed65)], "nassau", true)).toEqual([
      { teamId: "zz-club-x", points: 2.5 },
      { teamId: "zz-club-y", points: 0.5 },
    ]);
    expect(meetingPoints([pr(closed65)], "nassau", false)).toEqual([
      { teamId: "zz-club-x", points: 0 },
      { teamId: "zz-club-y", points: 0 },
    ]);
  });
});

describe("meetingPoints: a meeting adds only its finished pairings", () => {
  const X = "zz-club-x";
  const Y = "zz-club-y";
  const pr = (s: string, forfeitedBy: "A" | "B" | null = null): PairingResult => ({
    parentA: X,
    parentB: Y,
    holes: card(s),
    forfeitedBy,
    resultOnly: null,
  });

  // Three four-balls: one won 1 UP by X's pair, one on the 7th (X's pair 3 up), one Y's pair forfeited on the 8th tee
  // with the same seven holes on the card.
  const night = [pr(won1), pr(hole7), pr(hole7, "B")];

  it("match: 1 + 0 + 1 to X, nothing to Y — the four-ball on the 7th is worth nothing yet", () => {
    expect(meetingPoints(night, "match", false)).toEqual([
      { teamId: X, points: 2 },
      { teamId: Y, points: 0 },
    ]);
  });

  it("holes: 9.5 + 0 + 16 to X, 8.5 + 0 + 2 to Y", () => {
    // won1: A 1 + 17/2 = 9.5, B 8.5. On the 7th: nothing (live it would be A 5, B 2).
    // Forfeit: A 4 + 2/2 = 5 plus the 11 holes not played = 16; B 1 + 1 = 2.
    expect(meetingPoints(night, "holes", false)).toEqual([
      { teamId: X, points: 25.5 },
      { teamId: Y, points: 10.5 },
    ]);
  });

  it("holes-and-match: the same plus the bonus of 2 for each match X won", () => {
    expect(meetingPoints(night, "holes-and-match", false)).toEqual([
      { teamId: X, points: 29.5 },
      { teamId: Y, points: 10.5 },
    ]);
  });

  it("nassau: 2.5 + 0 + 3 to X, 0.5 to Y — a front nine decided on the 7th does not count until the pairing is finished", () => {
    // won1: front A 1 UP (A), back all halved (½ each), overall A: 2.5 - 0.5.
    // On the 7th: front decided 3&2 for A, but back and overall are not: nothing.
    // Forfeit: front decided for A stands (1), back and overall go to A: 3 - 0.
    expect(meetingPoints(night, "nassau", false)).toEqual([
      { teamId: X, points: 5.5 },
      { teamId: Y, points: 0.5 },
    ]);
  });

  it("a meeting with every four-ball still on the course lists both clubs on nothing, under every system", () => {
    for (const system of LEAGUE_POINTS_SYSTEMS) {
      expect(meetingPoints([pr(hole7), pr(hole7)], system, false), system).toEqual([
        { teamId: X, points: 0 },
        { teamId: Y, points: 0 },
      ]);
    }
  });

  it("nassau: a 6&5 with the back nine live is nothing yet; played on to a back-nine result it is 2 - 1", () => {
    expect(meetingPoints([pr(closed65)], "nassau", false)).toEqual([
      { teamId: X, points: 0 },
      { teamId: Y, points: 0 },
    ]);
    // Front A (decided 6 up with 3 left), back B (3&2), overall A (6&5): A 2, B 1.
    expect(meetingPoints([pr(playedOn)], "nassau", false)).toEqual([
      { teamId: X, points: 2 },
      { teamId: Y, points: 1 },
    ]);
  });
});
