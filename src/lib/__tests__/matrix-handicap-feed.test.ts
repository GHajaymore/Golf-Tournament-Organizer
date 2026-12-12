import { describe, it, expect } from "vitest";
import { feedsClubHandicap, type FeedAnswer } from "../domain/handicap-feed";
import { handicapRecordFrom, type RoundForRecord } from "../domain/handicap-record";
import { FORMAT_NAMES, GOLF_FORMATS } from "../formats";
import { isStablefordRound } from "../domain/week-basis";
import { courseHandicap } from "../domain/handicap";

/**
 * THE COMBINATION SWEEP'S CELL FOR ROW 16: FORMAT x STANDING x COUNTRY -> DOES THE CARD FEED A
 * MEMBER'S CLUB HANDICAP RECORD (`feedsClubHandicap`, `domain/handicap-feed.ts`).
 *
 * The cell `matrix.test.ts` would carry, in its own file as the other `matrix-*.test.ts` do (that
 * one is held by several open PRs). Expectations are the Golf Pro's ruling of 8 Dec 2026, written
 * here as a table and never read from the code:
 *
 *   Rule 2.1a     only individual 18-hole stroke play and Stableford are mandatory formats; the
 *                 app's default adds Modified Stableford (the same own-ball gross card). Every
 *                 other format, shared ball, match, side game or scored by hand, does not feed.
 *   Rule 2.1b(i)  a disqualified entry's card is the committee's call: held out. Withdrawn,
 *                 waitlisted, pending and confirmed entries feed (Rule 2.1 asks nobody to finish).
 *   Rules 3.1b,   a blank on a Stableford card is a hole picked up: net double bogey. A blank on a
 *   3.2b, 3.3     Stroke Play card is no score for the round: the card is refused.
 *   (country)     one default everywhere at launch: the same answer for every country.
 *
 * And the invariant through the record itself: a cell that does not feed never moves the record,
 * however low its card (the scramble's 62 was the defect).
 */

const RULED: Readonly<Record<string, "refuse-card" | "net-double-bogey">> = {
  "Stroke Play": "refuse-card",
  Stableford: "net-double-bogey",
  "Modified Stableford": "net-double-bogey",
};
const STANDINGS = ["confirmed", "waitlisted", "pending", "withdrawn", "disqualified"];
const COUNTRIES = ["US", "GB", "IE", "AU", "NZ", "ZA", "CA", "", "zz"];
/**
 * The round's stored basis. "stableford" and "modified-stableford" are the LEGACY unit in the
 * allocation field (rows written before the format carried it); `null` is a row with none.
 */
const BASES: (string | null)[] = ["gross", "net", "both", "stableford", "modified-stableford", null];
/** QA's gate SHOULD 1, decided fail-safe: a feeding round stored on a points basis is a points round, so a blank is a pick-up. */
const POINTS_BASES = new Set(["stableford", "modified-stableford"]);

function expected(format: string, standing: string, basis: string | null = "gross"): FeedAnswer {
  const blank = RULED[format];
  if (!blank) return { feeds: false, reason: "format" };
  if (standing === "disqualified") return { feeds: false, reason: "standing" };
  return { feeds: true, blankHole: basis !== null && POINTS_BASES.has(basis) ? "net-double-bogey" : blank };
}

/** Par 72, stroke index in order, 71.0 / 125: the probe's fixture, without a database. */
const PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 5, 3, 4, 4, 4, 3, 4, 5];
const SI = Array.from({ length: 18 }, (_, i) => i + 1);
const TEE = { courseRating: 71.0, slopeRating: 125, par: 72 };
const roundOf = (strokes: (number | null)[], feed: FeedAnswer): RoundForRecord => ({
  playedOn: "2026-05-01",
  strokes,
  pars: PARS,
  strokeIndex: SI,
  holes: 18,
  courseHandicap: 19,
  tee: TEE,
  feed,
  pickedUp: [],
});
const BASE = [0, 1, 2].map(() => roundOf([...PARS], { feeds: true, blankHole: "refuse-card" }));
const SIXTY_TWO = PARS.map((p, i) => (i < 10 ? p - 1 : p));

describe("matrix: format x standing x country, against the ruling's table", () => {
  let cells = 0;
  for (const format of FORMAT_NAMES) {
    for (const standing of STANDINGS) {
      it(`${format} / ${standing}: the same answer in every country and on every basis, and the record agrees`, () => {
        const want = expected(format, standing);
        for (const country of COUNTRIES) {
          for (const scoringBasis of BASES) {
            expect(
              feedsClubHandicap({ format, scoringBasis, entryStatus: standing, country }),
              `${format} / ${scoringBasis} / ${standing} / "${country}"`,
            ).toEqual(expected(format, standing, scoringBasis));
            cells += 1;
          }
        }
        // Through the record: a 62 (ten birdies) either feeds as one more differential, or moves nothing.
        const r = handicapRecordFrom([...BASE, roundOf(SIXTY_TWO, want)]);
        if (want.feeds) {
          // Rule 5.1 by hand: (113 / 125) x (62 - 71.0) = -8.136, so -8.1.
          expect(r.differentials).toEqual([0.9, 0.9, 0.9, -8.1]);
        } else {
          expect(r.differentials).toEqual([0.9, 0.9, 0.9]);
          expect(r.suggestion).toEqual(handicapRecordFrom(BASE).suggestion);
          expect(r.skipped[want.reason]).toBe(1);
        }
      });
    }
  }

  it("swept every cell: 16 formats x 5 standings x 9 countries x 6 bases, and exactly three formats feed", () => {
    expect(cells).toBe(16 * STANDINGS.length * COUNTRIES.length * BASES.length);
    for (const scoringBasis of BASES) {
      const feeding = FORMAT_NAMES.filter((format) => feedsClubHandicap({ format, scoringBasis, entryStatus: "confirmed", country: "US" }).feeds);
      expect(feeding.sort(), `basis ${scoringBasis}`).toEqual(Object.keys(RULED).sort());
    }
  });
});

describe("one reader: the record and the boards agree what kind of round it was (QA SHOULD 1)", () => {
  it("a feeding round prices a blank as a pick-up exactly when the boards score it on points", () => {
    // The guarantee, not the expression: for every format and basis that feeds, "net double bogey"
    // and `isStablefordRound` are the same answer. Until 9 Dec a Stroke Play round stored
    // "stableford" was a points round on the board and a refused card here.
    let asked = 0;
    for (const format of FORMAT_NAMES) {
      for (const scoringBasis of BASES) {
        const answer = feedsClubHandicap({ format, scoringBasis, entryStatus: "confirmed", country: "GB" });
        if (!answer.feeds) continue;
        asked += 1;
        expect(answer.blankHole === "net-double-bogey", `${format} / ${scoringBasis}`).toBe(isStablefordRound(scoringBasis, format));
      }
    }
    expect(asked, "three formats x six bases").toBe(3 * BASES.length);
  });

  it("the legacy row, by hand: Stroke Play stored 'stableford', a pick-up on hole 4 counts 7, so 3.6", () => {
    // Course handicap 19 (index 18.0 off 71.0 / 125, par 72): hole 4 is par 4 at stroke index 4, one
    // stroke received, net double bogey 4 + 2 + 1 = 7 (Rule 3.1b). Adjusted 72 - 4 + 7 = 75;
    // (113 / 125) x (75 - 71.0) = 3.616, so 3.6. Read as Stroke Play it would be refused.
    const legacy = feedsClubHandicap({ format: "Stroke Play", scoringBasis: "stableford", entryStatus: "confirmed", country: "GB" });
    expect(legacy).toEqual({ feeds: true, blankHole: "net-double-bogey" });
    const pickUp = PARS.map((p, i) => (i === 3 ? null : p));
    expect(handicapRecordFrom([roundOf(pickUp, legacy)]).differentials).toEqual([3.6]);
    const medal = feedsClubHandicap({ format: "Stroke Play", scoringBasis: "gross", entryStatus: "confirmed", country: "GB" });
    expect(handicapRecordFrom([roundOf(pickUp, medal)]).skipped.incomplete, "control: a medal's blank still refuses the card").toBe(1);
  });
});

describe("the pure cells (no database)", () => {
  const ask = (format: string, entryStatus = "confirmed") => feedsClubHandicap({ format, scoringBasis: "gross", entryStatus, country: "GB" });

  it("a manual format that carries a stroke engine does not feed", () => {
    const manual = GOLF_FORMATS.find((f) => f.manual)!;
    expect(manual.engine, "the trap: a stroke engine on a round the app does not score").toBe("stroke");
    expect(ask(manual.name)).toEqual({ feeds: false, reason: "format" });
  });

  it("a side format does not feed, whatever its engine", () => {
    for (const f of GOLF_FORMATS.filter((g) => g.sideSize > 1)) expect(ask(f.name), f.name).toEqual({ feeds: false, reason: "format" });
  });

  it("an unknown format name does not feed (never the fallback format)", () => {
    expect(ask("Bingo Bango Bongo")).toEqual({ feeds: false, reason: "format" });
    expect(ask("")).toEqual({ feeds: false, reason: "format" });
  });

  it("a stored name in another case or an old alias resolves as the format it is", () => {
    expect(ask("stroke play")).toEqual({ feeds: true, blankHole: "refuse-card" });
    expect(ask("Individual Stroke Play")).toEqual({ feeds: true, blankHole: "refuse-card" });
    expect(ask("Individual Match Play")).toEqual({ feeds: false, reason: "format" });
  });

  it("a format that does not feed says 'format' even for a disqualified entry", () => {
    expect(ask("Scramble", "disqualified")).toEqual({ feeds: false, reason: "format" });
    expect(ask("Stableford", " Disqualified ")).toEqual({ feeds: false, reason: "standing" });
  });
});

/**
 * DECIMAL INDEXES, WORKED BY HAND (QA's gate SHOULD 3, 9 Dec 2026). Every other cell here hands the
 * record a whole course handicap, where rounding early and rounding once cannot differ. These two
 * start from an index with a decimal place and work every figure in WHOLE NUMBERS, so they share
 * neither formula nor floating point with the code:
 *
 *   Rule 6.1    course handicap x 1130 = index x 10 x Slope + (Course Rating x 10 - par x 10) x 113,
 *               rounded once, a half upwards.
 *   Rule 3.1b   net double bogey = par + 2 + strokes received; with a course handicap of 18 or less
 *               one stroke falls on each stroke index up to it (Appendix E).
 *   Rule 5.1    differential x 10 = 113 x (adjusted gross x 10 - Course Rating x 10) / Slope,
 *               rounded to the nearest tenth.
 */
describe("decimal indexes, worked by hand in whole numbers", () => {
  const SLOPE = 125;
  const CR10 = 710;
  const PAR = 72;
  /** Rule 6.1 in 1130ths, a half up (the numerator is positive for both indexes here). */
  const courseHandicapByHand = (index10: number) => {
    const in1130ths = index10 * SLOPE + (CR10 - 10 * PAR) * 113;
    return Math.floor((2 * in1130ths + 1130) / 2260);
  };
  /** Rule 5.1 in tenths, a half up (adjusted gross above the rating in every case here). */
  const differentialByHand = (adjustedGross: number) => Math.floor((2 * 113 * (adjustedGross * 10 - CR10) + SLOPE) / (2 * SLOPE)) / 10;
  const at = (strokes: (number | null)[], feed: FeedAnswer, ch: number, playedOn: string): RoundForRecord => ({
    ...roundOf(strokes, feed),
    courseHandicap: ch,
    playedOn,
  });
  const feedOf = (format: string, scoringBasis: string) => feedsClubHandicap({ format, scoringBasis, entryStatus: "confirmed", country: "GB" });
  const blanks = (holes: number[]) => PARS.map((p, i) => (holes.includes(i + 1) ? null : p));

  it("index 12.4: course handicap 13, so a pick-up on hole 13 (the last stroke hole) counts 7 and the card 3.6", () => {
    // 124 x 125 = 15500; (710 - 720) x 113 = -1130; 14370 / 1130 = 12.717, so 13.
    expect(courseHandicapByHand(124)).toBe(13);
    expect(courseHandicap(12.4, TEE), "the code's course handicap agrees").toBe(13);
    // Hole 13: par 4, stroke index 13 <= 13, one stroke: 4 + 2 + 1 = 7. Adjusted 72 - 4 + 7 = 75.
    expect(PARS[12]).toBe(4);
    expect(differentialByHand(75)).toBe(3.6);
    // Hole 14: par 4, stroke index 14 > 13, no stroke: 6. Adjusted 74: 113 x 30 / 125 = 27.12, so 2.7.
    expect(differentialByHand(74)).toBe(2.7);
    for (const [format, basis] of [["Stableford", "net"], ["Modified Stableford", "net"], ["Stroke Play", "stableford"]]) {
      const feed = feedOf(format, basis);
      expect(handicapRecordFrom([at(blanks([13]), feed, 13, "2026-05-01")]).differentials, `${format} / ${basis}: hole 13`).toEqual([3.6]);
      expect(handicapRecordFrom([at(blanks([14]), feed, 13, "2026-05-01")]).differentials, `${format} / ${basis}: hole 14`).toEqual([2.7]);
    }
    // What the mistakes would say: a course handicap truncated to 12 gives hole 13 no stroke (2.7);
    // the old net par counted it 5 (adjusted 73: 1.8). Neither is the answer.
    expect(differentialByHand(73)).toBe(1.8);
  });

  it("index 7.3: course handicap 7; six Stableford pick-ups are 17.2, a seventh refuses the card, a Stroke Play blank refuses it", () => {
    // 73 x 125 = 9125; minus 1130 = 7995; 7995 / 1130 = 7.075, so 7: one stroke on stroke index 1 to 7.
    expect(courseHandicapByHand(73)).toBe(7);
    expect(courseHandicap(7.3, TEE), "the code's course handicap agrees").toBe(7);
    // Holes 1 to 6 picked up: pars 4, 5, 3, 4, 4, 4, one stroke each, so caps 7 + 8 + 6 + 7 + 7 + 7 = 42.
    // Holes 7 to 18 at par: 72 - 24 = 48. Adjusted 90; 113 x 190 / 125 = 171.76, so 17.2.
    expect(PARS.slice(0, 6)).toEqual([4, 5, 3, 4, 4, 4]);
    expect(differentialByHand(42 + 48)).toBe(17.2);
    // A 10 on hole 2 (par 5, stroke index 2, one stroke) is held to 5 + 2 + 1 = 8: adjusted 75, 3.6.
    const tenOnTwo = PARS.map((p, i) => (i === 1 ? 10 : p));
    // A par card: adjusted 72, 113 x 10 / 125 = 9.04, so 0.9.
    expect(differentialByHand(72)).toBe(0.9);

    const stableford = feedOf("Stableford", "net");
    const medal = feedOf("Stroke Play", "gross");
    const r = handicapRecordFrom([
      at([...PARS], medal, 7, "2026-05-01"),
      at(blanks([18]), medal, 7, "2026-05-02"),
      at(tenOnTwo, medal, 7, "2026-05-03"),
      at(blanks([1, 2, 3, 4, 5, 6]), stableford, 7, "2026-05-04"),
      at(blanks([1, 2, 3, 4, 5, 6, 7]), stableford, 7, "2026-05-05"),
    ]);
    expect(r.differentials, "oldest first").toEqual([0.9, 3.6, 17.2]);
    expect(r.skipped.incomplete, "the Stroke Play blank and the seventh pick-up").toBe(2);
    // Rule 5.2a with three scores: the lowest one, less 2.0: 0.9 - 2.0 = -1.1.
    expect(r.suggestion?.handicap).toBe(-1.1);
  });
});
