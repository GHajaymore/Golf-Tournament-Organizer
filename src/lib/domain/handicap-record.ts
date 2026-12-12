/**
 * A club handicap, worked out from the cards a club already holds.
 *
 * **This is not a Handicap Index and must never be presented as one.** A WHS
 * Index is issued by a national association from a golfer's full record across
 * every club they play, and it is licensed, association-held data — see
 * `docs/requirement-course-import.md`, which establishes that nobody can hand
 * one out for free and that this does not change. What this computes is a club
 * handicap: the same published arithmetic, applied to the scores THIS club has,
 * which is a smaller and different thing.
 *
 * Two consequences that have to stay true wherever the number is shown:
 *
 *   - it is labelled as the club's own figure, never "Index" and never "WHS";
 *   - it never overwrites a GHIN or association figure where one exists. The
 *     association is the authority; this is the fallback, which is exactly the
 *     order `docs/requirement-per-round-handicap.md` sets out.
 *
 * The METHOD is public — the Rules of Handicapping publish it, and Rule 5.2a
 * gives the table below. It is the DATA that is licensed. Implementing the
 * published method over your own members' cards is the ordinary thing a club
 * did by hand for a century.
 *
 * What this deliberately does NOT do:
 *
 *   - **PCC.** The Playing Conditions Calculation adjusts a day's scores for
 *     weather and setup, and it is computed by the association from the whole
 *     field across every club that played. A club cannot compute it from its
 *     own cards, so it is zero here and the screen says so rather than
 *     implying an accuracy this does not have.
 *   - **Soft cap and hard cap.** They limit upward movement against a player's
 *     Low Handicap Index over the last 365 days. Worth adding, and it needs a
 *     stored low-index history that does not exist yet.
 */

import { holeStrokesReceived, allocationHoles } from "./stroke";
import { clampSlope, nearestTenth, STANDARD_SLOPE, type TeeRating } from "./handicap";
import { holeOnCard } from "./hole-on-card";
import type { BlankHole, FeedAnswer } from "./handicap-feed";

/** The most recent scores a record considers, per the Rules of Handicapping. */
export const RECORD_WINDOW = 20;

/** Fewer than this and no handicap is issued at all. */
export const MINIMUM_SCORES = 3;

/** The ceiling on a handicap, men and women alike, under WHS. */
export const MAX_HANDICAP = 54;

/**
 * How many of the lowest differentials count, and what is taken off the
 * average, by how many scores the record holds.
 *
 * Rules of Handicapping, Rule 5.2a. The adjustments at three and four scores
 * exist because an average of one score is a poor estimate and the Rules push
 * it down rather than let a single good round set a handicap.
 */
const TABLE: Array<{ upTo: number; lowest: number; adjustment: number }> = [
  { upTo: 3, lowest: 1, adjustment: -2.0 },
  { upTo: 4, lowest: 1, adjustment: -1.0 },
  { upTo: 5, lowest: 1, adjustment: 0 },
  { upTo: 6, lowest: 2, adjustment: -1.0 },
  { upTo: 8, lowest: 2, adjustment: 0 },
  { upTo: 11, lowest: 3, adjustment: 0 },
  { upTo: 14, lowest: 4, adjustment: 0 },
  { upTo: 16, lowest: 5, adjustment: 0 },
  { upTo: 18, lowest: 6, adjustment: 0 },
  { upTo: 19, lowest: 7, adjustment: 0 },
  { upTo: 20, lowest: 8, adjustment: 0 },
];

/**
 * The most a hole can count for, however many strokes were actually taken.
 *
 * Rule 3.1: for handicap purposes a hole is capped at net double bogey — par,
 * plus two, plus the strokes that player receives on it. The cap is the whole
 * reason one catastrophic hole does not wreck a handicap, and leaving it out
 * would make every record computed here worse than the player is.
 *
 * A PLUS HANDICAP GIVES STROKES BACK, AND THE CAP COMES DOWN WITH THEM (S9,
 * 8 Dec 2026). Rule 3.1b: "Par of the hole + 2 strokes + any handicap stroke(s)
 * that the player receives on that hole (or minus any handicap stroke(s) that a
 * plus handicap player gives back on that hole)". So a plus 2 is held to 5 on a
 * par 4 it gives a stroke back on, where a scratch player is held to 6.
 * `holeStrokesReceived` already says -1 on such a hole; this used to floor it at
 * nought, which let the best golfer in the club post a stroke worse than the
 * Rule allows on every hole they give a shot back, and so suggested them a club
 * handicap higher than their cards support. The same figure prices a blank on a
 * Stableford card (a hole picked up, `adjustedGrossScore`) and is the Stableford
 * pick-up a card records (`stablefordPickUp`), so all three move together.
 */
export function netDoubleBogey(par: number, strokesReceived: number): number {
  return par + 2 + Math.round(strokesReceived);
}

/**
 * THE MOST A HOLE CAN COUNT FOR HANDICAP (Rule 3.1), the one answer `adjustedGrossScore` caps every hole with.
 *
 *   no index yet (`null`)  par + 5 (3.1a). There is no Course Handicap to place strokes from, so there is no net
 *                          double bogey. Read as an index of nought it was: three cards of 114 off 71.0 / 125 made
 *                          30.5 where the Rule gives 36.9, for the very member this record is for (H17 F4).
 *   an index               net double bogey, and never more than par + 5: where the Course Handicap is over 54 and
 *                          gives four strokes on a hole, "the maximum hole score is par + 5" (3.1b).
 *
 * Not the Stableford pick-up figure, which stays `netDoubleBogey`: the score worth no points has no such ceiling.
 */
export function maximumHoleScore(par: number, strokesReceived: number | null): number {
  const ceiling = par + 5;
  return strokesReceived === null ? ceiling : Math.min(ceiling, netDoubleBogey(par, strokesReceived));
}

export interface AdjustedRound {
  /** Adjusted Gross Score — the card with every hole held to its `maximumHoleScore`. */
  adjusted: number;
  /** Holes whose gross was reduced, for the explanation a player will ask for. */
  cappedHoles: number[];
  /** True when the card is complete enough to count at all. */
  usable: boolean;
  /**
   * Holes (1-based) the COURSE card holds no par or no stroke index for
   * (P44-B1). Any at all and the round is not usable: net double bogey is par
   * plus two plus the strokes received there (Rule 3.1b), and with either
   * missing it does not exist. `adjusted` is then not an Adjusted Gross Score
   * and must not be read.
   */
  uncarded: number[];
}

/**
 * The card as handicapping reads it, rather than as it was played.
 *
 * A blank hole is never a zero, and never net par on the app's own say (net
 * par for a hole not played needs the association's approval, Rule 3.2b/2).
 * What it counts as is the format's, and `feedsClubHandicap` says which
 * (REQUIRED, so no caller can price a blank by default): on a Stableford card
 * a blank is a hole picked up and counts net double bogey (Rules 3.1b, 3.3);
 * on a Stroke Play card a blank is no score for the round and the card is
 * refused. A card missing more than a few holes is refused either way — at
 * some point it stops being a round.
 *
 * A hole the COURSE card holds nothing for is a different thing: there is no
 * par to cap it at and no index to place its strokes, so the round is refused
 * (`uncarded`), never priced off an invented par 4 and index 18 — a
 * differential goes into a member's record and stays (P44-B1).
 */
export function adjustedGrossScore(input: {
  strokes: readonly (number | null)[];
  pars: readonly number[];
  /** This player's course handicap on the tee actually played, or null where they had no index yet (Rule 3.1a). */
  courseHandicap: number | null;
  strokeIndex: readonly number[];
  holes: 9 | 18;
  /** What a blank hole counts as, from `feedsClubHandicap` for the round's format. */
  blankHole: BlankHole;
  /**
   * The holes the card RECORDS as picked up (`RoundForRecord.pickedUp`). REQUIRED, `[]` for none.
   * Each counts net double bogey off `courseHandicap`, whatever figure the card wrote, and is NOT
   * a missing hole ("A RECORDED PICK-UP", below `RoundForRecord`). Only on a card whose blank is a pick-up.
   */
  pickedUp: readonly boolean[];
}): AdjustedRound {
  const { strokes, pars, courseHandicap, strokeIndex, holes, blankHole } = input;
  const pickedUp = blankHole === "net-double-bogey" ? input.pickedUp : [];
  const alloc = allocationHoles(holes);

  let adjusted = 0;
  let missing = 0;
  const cappedHoles: number[] = [];
  const uncarded: number[] = [];

  for (let i = 0; i < holes; i += 1) {
    const hole = holeOnCard({ pars, strokeIndex }, i, holes);
    if (hole.par === null || hole.strokeIndex === null) {
      uncarded.push(i + 1);
      continue;
    }
    const par = hole.par;
    const cap = maximumHoleScore(par, courseHandicap === null ? null : holeStrokesReceived(courseHandicap, hole.strokeIndex, alloc));
    const played = strokes[i];

    if (pickedUp[i] === true) {
      // A recorded pick-up: started and not holed out (Rule 3.3), so net double bogey off the
      // COURSE handicap, never the playing-handicap figure the card wrote. A hole PLAYED, so it
      // is not counted towards the blanks below: Rule 3.3 sets no limit on holes not holed out;
      // the limit below is the app's own, on holes not played (Rule 3.2; "A RECORDED PICK-UP",
      // below `RoundForRecord`).
      adjusted += cap;
      continue;
    }

    if (typeof played !== "number" || played <= 0) {
      // A blank: a Stableford pick-up counts net double bogey; a blank on a
      // Stroke Play card refuses the card (below). Never a zero, which would
      // hand the player the best round of their life for not finishing. For a
      // plus handicap on a hole they give a stroke back on, the pick-up is the
      // cap with that stroke taken off (S9): par + 1, never par + 2.
      if (blankHole === "net-double-bogey") adjusted += cap;
      missing += 1;
      continue;
    }

    if (played > cap) cappedHoles.push(i + 1);
    adjusted += Math.min(played, cap);
  }

  // More than a third of the card absent and it is not a round any more. The
  // Rules allow a hole or two; a card with six holes blank is somebody who
  // walked in, and counting it would quietly lower their handicap. Only EMPTY
  // boxes count here; a pick-up the card recorded is a hole played (above).
  const blanksAllowed = blankHole === "refuse-card" ? 0 : Math.floor(holes / 3);
  return { adjusted, cappedHoles, usable: uncarded.length === 0 && missing <= blanksAllowed, uncarded };
}

/**
 * One round's Score Differential.
 *
 * `(113 / Slope) x (Adjusted Gross - Course Rating - PCC)`, with PCC zero for
 * the reason given at the top of this file. Rounded to the nearest tenth, an
 * exact half upwards (Rule 5.1a; 5.1c for a minus figure), in whole numbers:
 * hundredths of a stroke against the slope (`nearestTenth`).
 *
 * An unrated tee returns null rather than a number. Without a Course Rating
 * and Slope there is no differential to compute, and inventing one from par
 * would produce a handicap that looks authoritative and is not.
 */
export function scoreDifferential(adjustedGross: number, tee: TeeRating | null): number | null {
  if (!tee || !tee.slopeRating || !tee.courseRating) return null;
  const overRating = Math.round(adjustedGross * 100) - Math.round(tee.courseRating * 100);
  return nearestTenth(STANDARD_SLOPE * overRating, 10 * clampSlope(tee.slopeRating));
}

export interface ClubHandicap {
  /** The handicap itself, to one decimal. */
  handicap: number;
  /** How many scores it was computed from, after the 20-score window. */
  scoresUsed: number;
  /** How many of the lowest differentials counted. */
  lowestCounted: number;
  /** The adjustment the table applied, for the working shown on screen. */
  adjustment: number;
}

/**
 * The club handicap from a player's differentials, most recent LAST.
 *
 * Null below three scores. The Rules issue no handicap on fewer, and returning
 * a number anyway would be the app asserting something the method does not
 * support — the same refusal `scoreDifferential` makes for an unrated tee.
 */
export function clubHandicapFrom(differentials: readonly number[]): ClubHandicap | null {
  const recent = differentials.slice(-RECORD_WINDOW);
  if (recent.length < MINIMUM_SCORES) return null;

  const row = TABLE.find((r) => recent.length <= r.upTo) ?? TABLE[TABLE.length - 1];
  const lowest = [...recent].sort((a, b) => a - b).slice(0, row.lowest);
  // In tenths, which a differential is a whole number of: the average is then one division, rounded once (Rule 5.2a).
  const tenths = lowest.reduce((sum, d) => sum + Math.round((d + row.adjustment) * 10), 0);

  // One decimal, and capped. A 54 ceiling is the Rules'; the floor is open
  // because a plus handicap is a real thing and clamping it to scratch would
  // hand the best golfer in the club strokes they are not entitled to.
  const handicap = Math.min(MAX_HANDICAP, nearestTenth(tenths, lowest.length));

  return {
    handicap,
    scoresUsed: recent.length,
    lowestCounted: row.lowest,
    adjustment: row.adjustment,
  };
}

/* ── A member's whole record ──────────────────────────────────────────────── */

/** One returned card, with everything needed to price it. */
export interface RoundForRecord {
  /** ISO date the round was played, for ordering, never a printed date. Empty sorts oldest. */
  playedOn: string;
  strokes: readonly (number | null)[];
  /** The par and stroke index of the TEES PLAYED (Rule 3.1b), from `handicapCardFor`: not the round's where the set has its own card. */
  pars: readonly number[];
  strokeIndex: readonly number[];
  holes: number;
  /** The player's course handicap for THAT round, as it was played. Null where they had no index yet: each hole is then held to par + 5. */
  courseHandicap: number | null;
  /** The tee actually played. Null where the club never rated it. */
  tee: TeeRating | null;
  /** Whether this card feeds the record at all: `feedsClubHandicap`, asked of the round's format and the entry's standing. */
  feed: FeedAnswer;
  /**
   * The holes this card RECORDS as picked up, per hole (`pickedUpHoles`: the card's own marks, and the
   * figure off the PLAYING handicap only where it says nothing), or `[]` on a round that offers no pick-up (`offersPickUp`).
   * REQUIRED, so no caller can leave a recorded pick-up to be read as a played score
   * ("A RECORDED PICK-UP", below `RoundForRecord`).
   */
  pickedUp: readonly boolean[];
}

/*
 * A RECORDED PICK-UP COUNTS NET DOUBLE BOGEY OFF THE COURSE HANDICAP (9 Dec 2026).
 *
 * The card writes a Stableford pick-up as net double bogey off the PLAYING handicap
 * (`stablefordPickUp`): the zero-point figure in the competition. For handicap a hole not holed
 * out counts net double bogey off the COURSE handicap (Rules 3.1b, 3.3), which is higher
 * wherever the allowance took strokes off. Read at face value, index 18.0 off 71.0 / 125 at 95%
 * (course 19, playing 18) posted 7 for a pick-up on stroke index 1 where the Rule gives 8, and
 * the differential came out 0.9 low: always downward, one hole for each stroke the allowance
 * removes. So `adjustedGrossScore` counts a hole the card marks as picked up at the course
 * handicap's net double bogey, whatever figure was written. Only on a card whose blank IS a
 * pick-up (`blankHole` "net-double-bogey"); on any other a figure is a holed score and stands.
 *
 * NOT A MISSING HOLE. A pick-up is a hole started and not holed out (Rule 3.3), which the Rules
 * do not limit. The limit on a card (six of eighteen) is the app's own allowance for holes NOT
 * PLAYED (Rule 3.2 asks for a minimum of holes played and leaves the number to the association),
 * and only an empty box counts towards it. A card with seven recorded pick-ups and no empty box
 * posts.
 *
 * WHICH HOLES ARE ONE (A063). The card says: `Scorecard.pickUpMarks`, read by `holePickedUp`
 * (`pick-up-mark.ts`). A hole HOLED in exactly the pick-up figure is a score and stands. Index 17.1
 * off 71.0 / 125: CH 17.916 so 18, PH at 95% 17.02 so 17. On a par 4 at stroke index 18 a holed 6
 * (the pick-up figure off 17) counts 6, differential 2.7; picked up it counts 7, 3.6.
 *
 * THE ACCEPTED LIMIT, for a hole nothing was said about (a card from before the mark, or a client
 * that sends none): it is read from its figure, so that holed 6 reads as a pick-up and the
 * differential is 0.9 high, on at most CH - PH holes (`matrix-handicap-pickup.test.ts`). On tees with
 * their own card the same is true where that card's par is higher than the round's or its index gives
 * a stroke the round's does not: the figure is read off the round's card and counted on the tees' own.
 * Always upward, never above the Rule's maximum for the hole. Nothing is filled in afterwards: a guess
 * stored as a fact could not be told from one.
 */

/** Why a returned card did not reach the record. */
export type SkipReason = "format" | "standing" | "unrated-tee" | "nine-hole" | "incomplete" | "no-card";

export interface HandicapRecord {
  /** The club handicap these rounds support, or null if too few count. */
  suggestion: ClubHandicap | null;
  /** The differentials that counted, oldest first. */
  differentials: number[];
  /** What was left out, and why, so the screen can say rather than imply. */
  skipped: Record<SkipReason, number>;
}

/**
 * A member's club handicap from their returned cards.
 *
 * The pure half of the feature: the service gathers rounds from the database
 * and this decides what they mean, so the judgement can be tested against the
 * Rules without one.
 *
 * Six kinds of round are counted OUT rather than quietly dropped, because a
 * member looking at "handicap from 6 rounds" when they played fourteen will
 * assume the app has lost eight of them:
 *
 *   unrated-tee — no Course Rating and Slope, so no differential exists.
 *   nine-hole   — the Rules combine two nine-hole differentials into one
 *                 eighteen-hole score, which needs pairing rules this does not
 *                 implement yet. Skipping is honest; treating nine holes as
 *                 eighteen would halve every differential.
 *   incomplete  — more than a third of the card missing, or any hole blank on
 *                 a Stroke Play card.
 *   no-card     — the course card holds no par or no stroke index for a hole
 *                 of the round, so no hole can be capped or priced there
 *                 (P44-B1). Never priced off a par or index made up.
 *   format      — the round's format does not feed a handicap (a scramble,
 *                 a four-ball, match play...): `feedsClubHandicap`, row 16.
 *   standing    — the entry was disqualified; the committee's call, held out.
 *
 * Ordered by the date the round was PLAYED, not the date the card was entered.
 * The twenty-score window is about golf, and a club catching up on last
 * month's cards in one evening must not reorder a member's record.
 */
export function handicapRecordFrom(rounds: readonly RoundForRecord[]): HandicapRecord {
  const skipped: Record<SkipReason, number> = { format: 0, standing: 0, "unrated-tee": 0, "nine-hole": 0, incomplete: 0, "no-card": 0 };
  const dated: Array<{ playedOn: string; differential: number }> = [];

  for (const round of rounds) {
    // First, before anything is priced: a card the format or the standing
    // keeps out never reaches the arithmetic.
    if (!round.feed.feeds) {
      skipped[round.feed.reason] += 1;
      continue;
    }
    if (round.holes !== 18) {
      skipped["nine-hole"] += 1;
      continue;
    }
    if (!round.tee || !round.tee.slopeRating || !round.tee.courseRating) {
      skipped["unrated-tee"] += 1;
      continue;
    }

    const adj = adjustedGrossScore({
      strokes: round.strokes,
      pickedUp: round.pickedUp,
      pars: round.pars,
      courseHandicap: round.courseHandicap,
      strokeIndex: round.strokeIndex,
      holes: 18,
      blankHole: round.feed.blankHole,
    });
    if (adj.uncarded.length > 0) {
      skipped["no-card"] += 1;
      continue;
    }
    if (!adj.usable) {
      skipped.incomplete += 1;
      continue;
    }

    const differential = scoreDifferential(adj.adjusted, round.tee);
    if (differential === null) {
      skipped["unrated-tee"] += 1;
      continue;
    }
    dated.push({ playedOn: round.playedOn, differential });
  }

  // Oldest first, because clubHandicapFrom takes the most recent LAST. A
  // stable sort keeps two rounds on the same day in the order they arrived.
  dated.sort((a, b) => a.playedOn.localeCompare(b.playedOn));
  const differentials = dated.map((d) => d.differential);

  return { suggestion: clubHandicapFrom(differentials), differentials, skipped };
}

/**
 * Whether this member's handicap is ours to suggest at all.
 *
 * An association figure is the authority and a club handicap is the fallback —
 * the order `docs/requirement-per-round-handicap.md` sets out. A member whose
 * handicap comes from GHIN gets their record shown and no suggestion attached
 * to it, because suggesting a replacement for a licensed figure is the one
 * thing this feature must not do.
 */
export function maySuggestFor(handicapSource: string): boolean {
  return handicapSource.trim().toLowerCase() !== "ghin";
}
