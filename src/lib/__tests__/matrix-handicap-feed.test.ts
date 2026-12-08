import { describe, it, expect } from "vitest";
import { feedsClubHandicap, type FeedAnswer } from "../domain/handicap-feed";
import { handicapRecordFrom, type RoundForRecord } from "../domain/handicap-record";
import { FORMAT_NAMES, GOLF_FORMATS } from "../formats";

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

function expected(format: string, standing: string): FeedAnswer {
  const blank = RULED[format];
  if (!blank) return { feeds: false, reason: "format" };
  if (standing === "disqualified") return { feeds: false, reason: "standing" };
  return { feeds: true, blankHole: blank };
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
});
const BASE = [0, 1, 2].map(() => roundOf([...PARS], { feeds: true, blankHole: "refuse-card" }));
const SIXTY_TWO = PARS.map((p, i) => (i < 10 ? p - 1 : p));

describe("matrix: format x standing x country, against the ruling's table", () => {
  let cells = 0;
  for (const format of FORMAT_NAMES) {
    for (const standing of STANDINGS) {
      it(`${format} / ${standing}: the same answer in every country, and the record agrees`, () => {
        const want = expected(format, standing);
        for (const country of COUNTRIES) {
          expect(feedsClubHandicap({ format, entryStatus: standing, country }), `${format} / ${standing} / "${country}"`).toEqual(want);
          cells += 1;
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

  it("swept every cell: 16 formats x 5 standings x 9 countries, and exactly three formats feed", () => {
    expect(cells).toBe(16 * STANDINGS.length * COUNTRIES.length);
    const feeding = FORMAT_NAMES.filter((format) => feedsClubHandicap({ format, entryStatus: "confirmed", country: "US" }).feeds);
    expect(feeding.sort()).toEqual(Object.keys(RULED).sort());
  });
});

describe("the pure cells (no database)", () => {
  const ask = (format: string, entryStatus = "confirmed") => feedsClubHandicap({ format, entryStatus, country: "GB" });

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
