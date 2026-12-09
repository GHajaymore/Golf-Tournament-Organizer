import { describe, it, expect } from "vitest";
import { matchHolesOffTheLow, matchStrokesPerHole } from "@/lib/domain/team";
import {
  cardForMatch,
  courseForMatch,
  matchCardsFor,
  matchPlayCard,
  type EventCourseFields,
  type StoredCourse,
} from "@/lib/services/course-resolution";
import { readSource } from "./source";

/**
 * THE MATCH-CARD MATRIX (row 6b's matrix cell, pulled forward onto row 6a's resolver, 9 Dec 2026).
 *
 * 3 formats (foursomes, four-ball, singles) x 3 venues (none of its own; its own tees on the round's
 * course; another course) x 2 nines (the full eighteen; the back nine of a nine-hole round, named by the
 * MATCH while the round names the front) = 18 cells, the count asserted.
 *
 * INVARIANT (the design's): the holes that carry a stroke are exactly the N lowest stroke indexes of the
 * card PLAYED, N = what the receiver plays off minus the low. Which card is played is `matchPlayCard`'s
 * answer: the match's own course, else its round's, else the tournament's, on the nine the match plays
 * (Rules of Handicapping, Appendix E: a stroke index belongs to a course; Rules of Golf 3.2c(2): strokes in a
 * handicap match are given by hole on that allocation).
 *
 * WORKED BY HAND, BY A ROUTE THE CODE DOES NOT TAKE. Course Handicaps from decimal indexes in whole
 * 1,130ths of a stroke (2,260ths over nine), rounded once at the half-stroke edges written beside them; the
 * code works in floating point. The holes are read off the PRINTED card as "which hole carries index 1, 2,
 * ... N" and written out as hole numbers; the code filters by value. The back nine's ranks are re-ranked by
 * hand from the printed back-nine figures.
 *
 * WHAT THIS FILE DOES NOT ASSERT (Golf Pro, row 9 ruling, 9 Dec): in singles and four-ball each player takes
 * strokes on their OWN tee set's index. Here every player in a match plays the same tees and no tee set
 * carries an index of its own, so every player in a match is on one index, the course's. Nothing here says
 * a match has one index for players on different sets.
 *
 * N is the count the match is dealt; HOW it is counted (the match's tees, the allowance) is #1651's and is
 * worked here only to hand the dealer a real figure. The foursomes counts are #1651's reading (each side's
 * combined halved and rounded, then the difference); the Golf Pro reads Appendix C as half the difference,
 * which moves the away eighteen from 11 to 12. That is the count's question, not this file's: the
 * headline result below is the same under either (hole 1, the only hole the twelfth stroke reaches, is
 * still lost).
 *
 * Fixtures are invented: `zz-` courses and rounds, no players, no names.
 */

// ---------------------------------------------------------------------------------------------------------------
// The two courses, as the design prints them. Pars differ so a wrong card shows in its pars too.
// ---------------------------------------------------------------------------------------------------------------

/** Home course (the round's venue). Whites 72.3 / 136 / par 72; Reds 68.9 / 118 / par 72. */
const HOME_SI = [7, 15, 3, 11, 1, 17, 9, 13, 5, 8, 16, 4, 12, 2, 18, 10, 14, 6];
const HOME_PARS = [4, 5, 3, 4, 4, 3, 5, 4, 4, 4, 3, 5, 4, 4, 3, 4, 5, 4];
/** Away course (where a match is moved). Blue 70.1 / 120 / par 72. */
const AWAY_SI = [12, 2, 16, 6, 10, 4, 18, 8, 14, 1, 11, 5, 15, 9, 3, 13, 7, 17];
const AWAY_PARS = [5, 4, 4, 3, 4, 4, 3, 5, 4, 4, 4, 3, 5, 4, 4, 3, 4, 5];
/** The tournament's own card, neither of the two, so a fall to it is visible. */
const EVENT_SI = Array.from({ length: 18 }, (_, i) => i + 1);

/**
 * The back nines re-ranked 1 to 9, by hand.
 * Home holes 10-18 print 8, 16, 4, 12, 2, 18, 10, 14, 6: hardest first 14 (2), 12 (4), 18 (6), 10 (8),
 * 16 (10), 13 (12), 17 (14), 11 (16), 15 (18); so hole 10 is 4th, 11 is 8th, ... in hole order below.
 * (The home front nine prints each of these less one, so it ranks the same: the pars tell them apart.)
 * Away holes 10-18 print 1, 11, 5, 15, 9, 3, 13, 7, 17: hardest first 10, 15, 12, 17, 14, 11, 16, 13, 18.
 */
const HOME_BACK_RANKED = [4, 8, 2, 6, 1, 9, 5, 7, 3];
const AWAY_BACK_RANKED = [1, 6, 3, 8, 5, 2, 7, 4, 9];

const stored = (id: string, si: number[], pars: number[]): StoredCourse => ({
  id,
  name: id,
  city: "",
  pars: JSON.stringify(pars),
  yards: "",
  strokeIndex: JSON.stringify(si),
});
const HOME = stored("zz-mm-home", HOME_SI, HOME_PARS);
const AWAY = stored("zz-mm-away", AWAY_SI, AWAY_PARS);
const venueOf = (id: string): StoredCourse | null => ({ [HOME.id]: HOME, [AWAY.id]: AWAY })[id] ?? null;

const EVENT: EventCourseFields = {
  course: "zz-mm-event",
  city: "",
  customPars: JSON.stringify(new Array(18).fill(4)),
  customYards: "",
  customStrokeIndex: JSON.stringify(EVENT_SI),
};

/** Both rounds are at home. The nine-hole round names the FRONT; its matches name the back for themselves. */
const R18 = { id: "zz-mm-r18", courseId: HOME.id, holes: 18, nine: null as string | null };
const R9 = { id: "zz-mm-r9", courseId: HOME.id, holes: 9, nine: "front" as string | null };

// ---------------------------------------------------------------------------------------------------------------
// The holes, by hand: "which hole carries index 1, 2, ... N", read off each printed card.
// ---------------------------------------------------------------------------------------------------------------

/**
 * Home card, index -> hole: 1 on 5, 2 on 14, 3 on 3, 4 on 12, 5 on 9, 6 on 18, 7 on 1, 8 on 10, 9 on 7,
 * 10 on 16, 11 on 4, 12 on 13, 13 on 8, 14 on 17, 15 on 2, 16 on 11, 17 on 6, 18 on 15.
 */
const HOME_18: Record<number, number[]> = {
  5: [3, 5, 9, 12, 14],
  11: [1, 3, 4, 5, 7, 9, 10, 12, 14, 16, 18],
  12: [1, 3, 4, 5, 7, 9, 10, 12, 13, 14, 16, 18],
  13: [1, 3, 4, 5, 7, 8, 9, 10, 12, 13, 14, 16, 18],
  14: [1, 3, 4, 5, 7, 8, 9, 10, 12, 13, 14, 16, 17, 18],
  15: [1, 2, 3, 4, 5, 7, 8, 9, 10, 12, 13, 14, 16, 17, 18],
  17: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 18],
};
/**
 * Away card, index -> hole: 1 on 10, 2 on 2, 3 on 15, 4 on 6, 5 on 12, 6 on 4, 7 on 17, 8 on 8, 9 on 14,
 * 10 on 5, 11 on 11, 12 on 1, 13 on 16, 14 on 9, 15 on 3, 16 on 13, 17 on 7, 18 on 18.
 */
const AWAY_18: Record<number, number[]> = {
  4: [2, 6, 10, 15],
  10: [2, 4, 5, 6, 8, 10, 12, 14, 15, 17],
  11: [2, 4, 5, 6, 8, 10, 11, 12, 14, 15, 17],
  12: [1, 2, 4, 5, 6, 8, 10, 11, 12, 14, 15, 17],
  15: [1, 2, 4, 5, 6, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17],
};
/** Home back nine, hardest first: 14, 12, 18, 10, 16, 13, 17, 11, 15 (course hole numbers). */
const HOME_BACK: Record<number, number[]> = {
  2: [12, 14],
  3: [12, 14, 18],
  5: [10, 12, 14, 16, 18],
  6: [10, 12, 13, 14, 16, 18],
  7: [10, 12, 13, 14, 16, 17, 18],
  8: [10, 11, 12, 13, 14, 16, 17, 18],
  9: [10, 11, 12, 13, 14, 15, 16, 17, 18],
};
/** Away back nine, hardest first: 10, 15, 12, 17, 14, 11, 16, 13, 18. */
const AWAY_BACK: Record<number, number[]> = {
  2: [10, 15],
  5: [10, 12, 14, 15, 17],
  6: [10, 11, 12, 14, 15, 17],
  7: [10, 11, 12, 14, 15, 16, 17],
};

// ---------------------------------------------------------------------------------------------------------------
// The counts, by hand. Players: 7.6 and 12.4 (low side) against 18.5 and 23.3; singles is 7.6 v 18.5.
//
// EIGHTEEN HOLES, in 1,130ths: F = Index x 10 x Slope + (CR - Par) x 10 x 113; whole stroke n is the
// interval ((n - 0.5) x 1,130, (n + 0.5) x 1,130).
//   Whites 72.3/136: F = Index x 1,360 + 339  -> 10,675  17,203  25,499  32,027  (9.4469 15.2239 22.5655 28.3425)
//   Reds   68.9/118: F = Index x 1,180 - 3,503 ->  5,465  11,129  18,327  23,991  (4.8363  9.8487 16.2186 21.2310)
//   Blue   70.1/120: F = Index x 1,200 - 2,147 ->  6,973  12,733  20,053  25,813  (6.1708 11.2681 17.7460 22.8434)
// Foursomes, each side's combined halved:
//   Whites 13,939 (11.5 is 12,995; 12.5 is 14,125) -> 12;  28,763 (24.5 is 27,685; 25.5 is 28,815) -> 25;  N 13
//   Reds    8,297 ( 6.5 is  7,345;  7.5 is  8,475) ->  7;  21,159 (18.5 is 20,905; 19.5 is 22,035) -> 19;  N 12
//   Blue    9,853 ( 8.5 is  9,605;  9.5 is 10,735) ->  9;  22,933 (19.5 is 22,035; 20.5 is 23,165) -> 20;  N 11
// Four-ball, 90% each (Appendix C), off the low:
//   Whites 9,607.5 -> 9 (8.5 is 9,605); 15,482.7 -> 14; 22,949.1 -> 20; 28,824.3 -> 26 (25.5 is 28,815): 0, 5, 11, 17
//   Reds   4,918.5 -> 4; 10,016.1 -> 9; 16,494.3 -> 15; 21,591.9 -> 19:                                0, 5, 11, 15
//   Blue   6,275.7 -> 6; 11,459.7 -> 10; 18,047.7 -> 16; 23,231.7 -> 21:                              0, 4, 10, 15
// Singles, 100%: Whites 9 v 23 -> 14; Reds 5 v 16 -> 11; Blue 6 v 18 -> 12.
//
// THE BACK NINE, nine-hole Course Handicap = Index / 2 x Slope / 113 + (CR9 - Par9), in 2,260ths:
// F9 = Index x 10 x Slope + (CR9 - Par9) x 10 x 226; whole n is ((n - 0.5) x 2,260, (n + 0.5) x 2,260).
//   Whites back 36.2/136/36: +452   -> 10,788  17,316  25,612  32,140
//   Reds   back 34.5/118/36: -3,390 ->  5,578  11,242  18,440  24,104
//   Blue   back 35.0/120/36: -2,260 ->  6,860  12,620  19,940  25,700
// Foursomes: Whites 14,052 -> 6, 28,876 -> 13, N 7;  Reds 8,410 -> 4, 21,272 -> 9, N 5;  Blue 9,740 -> 4, 22,820 -> 10, N 6
// Four-ball 90%: Whites 9,709.2 -> 4; 15,584.4 -> 7; 23,050.8 -> 10; 28,926 -> 13:   0, 3, 6, 9
//                Reds   5,020.2 -> 2; 10,117.8 -> 4 (4.5 is 10,170); 16,596 -> 7; 21,693.6 -> 10: 0, 2, 5, 8
//                Blue   6,174 -> 3; 11,358 -> 5; 17,946 -> 8; 23,130 -> 10:          0, 2, 5, 7
// Singles: Whites 5 v 11 -> 6; Reds 2 v 8 -> 6; Blue 3 v 9 -> 6.
// ---------------------------------------------------------------------------------------------------------------

type Format = "foursomes" | "four-ball" | "singles";
type Venue = "none" | "own tees, same course" | "another course";
type NineCell = "full" | "back";

interface Receiver {
  /** What this ball plays off, whole (worked above). */
  playing: number;
  /** The holes it receives a stroke on, by hand; empty for the low. */
  holes: number[];
}
interface Cell {
  format: Format;
  venue: Venue;
  nine: NineCell;
  match: { id: string; stageId: string; courseId: string | null; nine: string | null };
  /** The card played, by hand. */
  si: number[];
  pars: number[];
  source: "match" | "round";
  /** The low first (playing off nought relative to itself), then each receiver. */
  balls: Receiver[];
}

const backOf = (xs: number[]) => xs.slice(9);
const CARD: Record<Venue, Record<NineCell, { si: number[]; pars: number[]; source: "match" | "round" }>> = {
  none: {
    full: { si: HOME_SI, pars: HOME_PARS, source: "round" },
    back: { si: HOME_BACK_RANKED, pars: backOf(HOME_PARS), source: "round" },
  },
  "own tees, same course": {
    full: { si: HOME_SI, pars: HOME_PARS, source: "round" },
    back: { si: HOME_BACK_RANKED, pars: backOf(HOME_PARS), source: "round" },
  },
  "another course": {
    full: { si: AWAY_SI, pars: AWAY_PARS, source: "match" },
    back: { si: AWAY_BACK_RANKED, pars: backOf(AWAY_PARS), source: "match" },
  },
};

/** The receivers per cell, from the counts and the hole lists above. */
const BALLS: Record<Venue, Record<NineCell, Record<Format, Receiver[]>>> = {
  none: {
    full: {
      foursomes: [{ playing: 12, holes: [] }, { playing: 25, holes: HOME_18[13] }],
      "four-ball": [
        { playing: 9, holes: [] },
        { playing: 14, holes: HOME_18[5] },
        { playing: 20, holes: HOME_18[11] },
        { playing: 26, holes: HOME_18[17] },
      ],
      singles: [{ playing: 9, holes: [] }, { playing: 23, holes: HOME_18[14] }],
    },
    back: {
      foursomes: [{ playing: 6, holes: [] }, { playing: 13, holes: HOME_BACK[7] }],
      "four-ball": [
        { playing: 4, holes: [] },
        { playing: 7, holes: HOME_BACK[3] },
        { playing: 10, holes: HOME_BACK[6] },
        { playing: 13, holes: HOME_BACK[9] },
      ],
      singles: [{ playing: 5, holes: [] }, { playing: 11, holes: HOME_BACK[6] }],
    },
  },
  "own tees, same course": {
    full: {
      foursomes: [{ playing: 7, holes: [] }, { playing: 19, holes: HOME_18[12] }],
      "four-ball": [
        { playing: 4, holes: [] },
        { playing: 9, holes: HOME_18[5] },
        { playing: 15, holes: HOME_18[11] },
        { playing: 19, holes: HOME_18[15] },
      ],
      singles: [{ playing: 5, holes: [] }, { playing: 16, holes: HOME_18[11] }],
    },
    back: {
      foursomes: [{ playing: 4, holes: [] }, { playing: 9, holes: HOME_BACK[5] }],
      "four-ball": [
        { playing: 2, holes: [] },
        { playing: 4, holes: HOME_BACK[2] },
        { playing: 7, holes: HOME_BACK[5] },
        { playing: 10, holes: HOME_BACK[8] },
      ],
      singles: [{ playing: 2, holes: [] }, { playing: 8, holes: HOME_BACK[6] }],
    },
  },
  "another course": {
    full: {
      foursomes: [{ playing: 9, holes: [] }, { playing: 20, holes: AWAY_18[11] }],
      "four-ball": [
        { playing: 6, holes: [] },
        { playing: 10, holes: AWAY_18[4] },
        { playing: 16, holes: AWAY_18[10] },
        { playing: 21, holes: AWAY_18[15] },
      ],
      singles: [{ playing: 6, holes: [] }, { playing: 18, holes: AWAY_18[12] }],
    },
    back: {
      foursomes: [{ playing: 4, holes: [] }, { playing: 10, holes: AWAY_BACK[6] }],
      "four-ball": [
        { playing: 3, holes: [] },
        { playing: 5, holes: AWAY_BACK[2] },
        { playing: 8, holes: AWAY_BACK[5] },
        { playing: 10, holes: AWAY_BACK[7] },
      ],
      singles: [{ playing: 3, holes: [] }, { playing: 9, holes: AWAY_BACK[6] }],
    },
  },
};

const FORMATS: Format[] = ["foursomes", "four-ball", "singles"];
const VENUES: Venue[] = ["none", "own tees, same course", "another course"];
const NINES: NineCell[] = ["full", "back"];

const CELLS: Cell[] = VENUES.flatMap((venue) =>
  NINES.flatMap((nine) =>
    FORMATS.map((format): Cell => ({
      format,
      venue,
      nine,
      match: {
        id: `zz-mm-${format}-${venue.replace(/[^a-z]+/g, "-")}-${nine}`,
        stageId: nine === "full" ? R18.id : R9.id,
        // "own tees, same course" names a tee and no course (the tee chain is #1651's; the card is the round's).
        courseId: venue === "another course" ? AWAY.id : null,
        nine: nine === "back" ? "back" : null,
      },
      ...CARD[venue][nine],
      balls: BALLS[venue][nine][format],
    })),
  ),
);

/** The course hole numbers a dealt row puts a stroke on (the nine-hole card's first hole is 10). */
const holesWithAStroke = (shots: number[], firstHole: number): number[] =>
  shots.flatMap((s, i) => (s > 0 ? [firstHole + i] : []));

const cardsOf = matchCardsFor(EVENT, [R18, R9], CELLS.map((c) => c.match), venueOf);
const roundOf = (c: Cell) => (c.match.stageId === R18.id ? R18 : R9);

describe("matrix: a match is dealt on the card it is PLAYED on (18 cells, row 6)", () => {
  it("has exactly 3 formats x 3 venues x 2 nines = 18 distinct cells", () => {
    expect(CELLS).toHaveLength(18);
    expect(new Set(CELLS.map((c) => `${c.format}|${c.venue}|${c.nine}`)).size).toBe(18);
    expect(new Set(CELLS.map((c) => c.match.id)).size).toBe(18);
  });

  for (const c of CELLS) {
    it(`${c.format}, ${c.venue}, ${c.nine}: strokes fall on the N lowest indexes of the card played`, () => {
      const round = roundOf(c);
      const card = matchPlayCard(
        { match: c.match.courseId ? venueOf(c.match.courseId) : null, round: venueOf(round.courseId) },
        c.match,
        round,
        EVENT,
      );
      // Which card: the hand-ranked card of the course played, on the nine played.
      expect(card.source).toBe(c.source);
      expect(card.strokeIndex).toEqual(c.si);
      expect(card.pars).toEqual(c.pars);
      // matchCardsFor, holding every match of both rounds, gives the same card. The PARS are checked as well
      // as the index because the home card's back nine prints its front nine's figures plus one, so the two
      // nines re-rank alike: only the pars tell a home back nine from a home front nine.
      expect(cardsOf({ id: c.match.id }).strokeIndex).toEqual(c.si);
      expect(cardsOf({ id: c.match.id }).pars).toEqual(c.pars);
      expect(cardsOf({ id: c.match.id }).source).toBe(c.source);
      // The tap card's own pair (courseForMatch, then cardForMatch) gives the same card.
      const tap = courseForMatch(c.match.courseId ? venueOf(c.match.courseId) : null, venueOf(round.courseId), EVENT);
      expect(tap && cardForMatch(tap, c.match, round).strokeIndex).toEqual(c.si);
      expect(tap && cardForMatch(tap, c.match, round).pars).toEqual(c.pars);

      // Dealt off the low on that card: each ball's strokes land on the holes worked by hand.
      const low = c.balls[0].playing;
      const firstHole = c.nine === "back" ? 10 : 1;
      for (const ball of c.balls) {
        const shots = matchStrokesPerHole(ball.playing, low, card.strokeIndex);
        expect(shots).toHaveLength(c.nine === "back" ? 9 : 18);
        expect(holesWithAStroke(shots, firstHole)).toEqual(ball.holes);
        // N = playing minus low, and never a second stroke on a hole when N is at most the card's length.
        expect(ball.holes).toHaveLength(ball.playing - low);
        expect(Math.max(0, ...shots)).toBeLessThanOrEqual(1);
      }
    });
  }

  /**
   * THE HEADLINE ROW, worked hole by hole (the design's table). Foursomes moved to the away course, 9 v 20:
   * the high side receives 11 on away holes 2, 4, 5, 6, 8, 10, 11, 12, 14, 15, 17. Low side 4 on every hole.
   * High side gross 6 4 6 5 5 4 6 4 3 5 4 5 4 5 4 3 4 6; net on the away card 6 3 6 4 4 3 6 3 3 4 3 4 4 4 3 3.
   * From the high side: L W L H H W L W W H W H H H W W. Won 2, 6, 8, 9, 11, 15, 16 (seven), lost 1, 3, 7
   * (three): 4 up with two to play. THE HIGH SIDE WINS 4 AND 2.
   */
  const HIGH_GROSS = [6, 4, 6, 5, 5, 4, 6, 4, 3, 5, 4, 5, 4, 5, 4, 3, 4, 6];
  const LOW_GROSS = new Array(18).fill(4);
  const asCodes = (row: string) => row.split(" ").map((r) => (r === "W" ? "B" : r === "L" ? "A" : "H"));

  it("foursomes, another course, full: the high side wins 4 and 2 on the away card", () => {
    const c = CELLS.find((x) => x.format === "foursomes" && x.venue === "another course" && x.nine === "full")!;
    const card = cardsOf({ id: c.match.id });
    const holes = matchHolesOffTheLow(
      [{ strokes: LOW_GROSS, playingHandicap: 9 }],
      [{ strokes: HIGH_GROSS, playingHandicap: 20 }],
      card.strokeIndex,
      card.pars.length,
    );
    expect(holes.slice(0, 16)).toEqual(asCodes("L W L H H W L W W H W H H H W W"));
    const byHand = "L W L H H W L W W H W H H H W W".split(" ");
    const up = byHand.filter((r) => r === "W").length - byHand.filter((r) => r === "L").length;
    expect([up, 18 - byHand.length]).toEqual([4, 2]);
  });

  /**
   * CONTROL: the SAME eleven strokes dealt on the HOME card (what a reader still on the round's card does):
   * holes 1, 3, 4, 5, 7, 9, 10, 12, 14, 16, 18. Net 5 4 5 4 4 4 5 4 2 4 4 4 4 4 4 2 4 5; from the high side
   * L H L H H H L H W H H H H H H W H L: won 9 and 16, lost 1, 3, 7 and 18. THE LOW SIDE WINS 2 UP. So the
   * card decides the winner, and the cell above cannot pass on a card that merely has the right length.
   */
  it("CONTROL: the same eleven strokes on the home card give the match to the other side, 2 up", () => {
    const holes = matchHolesOffTheLow(
      [{ strokes: LOW_GROSS, playingHandicap: 9 }],
      [{ strokes: HIGH_GROSS, playingHandicap: 20 }],
      HOME_SI,
      18,
    );
    expect(holes).toEqual(asCodes("L H L H H H L H W H H H H H H W H L"));
  });

  it("CONTROL: a match no fixture knows is played on its round's card, never the tournament's", () => {
    expect(cardsOf({ id: "zz-mm-unknown", stageId: R18.id }).strokeIndex).toEqual(HOME_SI);
    expect(cardsOf({ id: "zz-mm-unknown", stageId: R18.id }).strokeIndex).not.toEqual(EVENT_SI);
  });
});

/**
 * WHAT ROW 6b's WIRING MAKES TRUE: the four readers that deal a match's strokes today on the ROUND's card
 * (the design's evidence table, read on main 28edfb849) read the match's card through the one resolver.
 * The tap card already does (its pair is checked in every cell above). Each is `it.fails` until 6b moves
 * that reader; 6b's builder turns each into `it` in the same PR, where its audit proves the arithmetic on
 * real rows. The sources are read OUTSIDE the tests so a missing file is red, never a pass of `it.fails`.
 */
const callsTheResolver = (src: string) => /\bmatchPlayCard\(|\bmatchCardsFor\(/.test(src);
const READERS = {
  storedResult: readSource("src", "lib", "services", "match-from-cards.ts"),
  scoreEntry: readSource("src", "app", "(app)", "entry", "page.tsx"),
  cupCardLine: readSource("src", "lib", "services", "cup.ts"),
  printKit: readSource("src", "lib", "services", "print-kit.ts"),
};

describe("matrix: the readers agree with the resolver (owed by row 6b)", () => {
  it("the four reader files are read (control for the it.fails below)", () => {
    for (const src of Object.values(READERS)) expect(src.length).toBeGreaterThan(1000);
    expect(callsTheResolver("const card = matchPlayCard(venue, match, round, event);")).toBe(true);
    expect(callsTheResolver("const course = roundCard(stage, event, roundVenue);")).toBe(false);
  });

  it.fails("6b: a side match's STORED result is dealt on matchPlayCard, not roundCard (match-from-cards.ts)", () => {
    expect(callsTheResolver(READERS.storedResult)).toBe(true);
  });
  it.fails("6b: Score entry's side cards draw their dots on the match's card, not teamStrokeIndex (entry/page.tsx)", () => {
    expect(callsTheResolver(READERS.scoreEntry)).toBe(true);
  });
  it.fails("6b: the cup's card line reads the match's card, not strokeCourseFor (cup.ts)", () => {
    expect(callsTheResolver(READERS.cupCardLine)).toBe(true);
  });
  it.fails("6b: the print kit prices and dots a match on its own card, not cardStrokeIndex (print-kit.ts)", () => {
    expect(callsTheResolver(READERS.printKit)).toBe(true);
  });
});
