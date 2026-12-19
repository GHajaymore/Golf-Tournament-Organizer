import { isManualFormat, lookupFormat } from "../formats";
import { isStablefordRound } from "./week-basis";

/**
 * WHICH APPROVED CARDS FEED A MEMBER'S CLUB HANDICAP RECORD (GPL row 16, 8 Dec 2026).
 *
 * The one place the rule lives. `memberHandicapRecord` asks it of every approved card before
 * the card is priced, and `one-handicap-feed.test.ts` refuses a second reader of approved cards
 * for handicap that does not ask it.
 *
 * Until this, the record never read the round's format or the entry's standing, so every one of
 * the sixteen formats fed it: a scramble side's 62 off 71.0 / 125 put a differential of -8.1 on
 * each of four members, the record takes the LOWEST differentials, and one press of "accept"
 * would have made a 20-handicapper a plus figure (`which-rounds-feed-a-handicap.audit.test.ts`).
 *
 * THE RULE (the Golf Pro's re-rule after #1657, from the Rules of Handicapping):
 *
 *   - FORMAT (Rule 2.1a). A card feeds only when the round is individual, own ball, stroke-scored
 *     and scored by the app: Stroke Play, Stableford, Modified Stableford. Individual 18-hole
 *     stroke play and Stableford are the two formats every association must accept; Modified
 *     Stableford is the same gross card read on another points table. Shared-ball formats never
 *     feed (no hole score of the player's own exists to cap, Rule 3.1b, or to build a
 *     differential from, Rule 5.1); match play, Nassau, skins, four-ball and best ball need a
 *     "most likely score" (Rule 3.3) the app does not record; a round scored by hand is one the
 *     app does not know.
 *   - STANDING (Rule 2.1b(i)). A disqualified entry's card does not feed: the Rule leaves it to
 *     the committee, and the app holds no reason for the disqualification to judge it by.
 *     Confirmed, waitlisted and withdrawn entries feed: nothing in Rule 2.1 asks a player to
 *     finish the event.
 *   - A BLANK HOLE (Rules 3.1b, 3.2, 3.3), returned with a yes. On a Stableford card a blank is a
 *     hole picked up, started and not holed out, and counts net double bogey (the zero-point
 *     score, and the ceiling of any most likely score). On a Stroke Play card a blank is no score
 *     for the round, so the card is refused: a hole truly not played wants a valid reason and an
 *     expected score, and the app has neither.
 *
 * Formats an association may also accept (match play, four-ball individual scores) are left out
 * ON PURPOSE; the Golf Pro is to verify them after launch. The club's country is a REQUIRED
 * argument so that widening, when it comes, is one entry in `ASSOCIATION_ALSO_ACCEPTS` and not a
 * second rule. It is empty at launch: one default for every country.
 */

/** What a blank hole on a feeding card counts as. */
export type BlankHole = "net-double-bogey" | "refuse-card";

export type FeedAnswer =
  | { feeds: true; blankHole: BlankHole }
  | { feeds: false; reason: "format" | "standing" };

/** The formats every country's record takes, and what a blank on each counts as. */
const FEEDS: Readonly<Record<string, BlankHole>> = {
  "Stroke Play": "refuse-card",
  Stableford: "net-double-bogey",
  "Modified Stableford": "net-double-bogey",
};

/** The formats that feed, in words ("Stroke Play, Stableford and Modified Stableford"), for the screen that says why a card did not count. */
export const FORMATS_THAT_FEED_IN_WORDS: string = (() => {
  const names = Object.keys(FEEDS);
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
})();

/**
 * Formats a country's association also accepts, by `Organization.country`. EMPTY at launch, on
 * purpose (the Golf Pro's ruling, 8 Dec 2026): every format a country could add is scored for
 * handicap by most likely score, which the app does not record yet.
 */
const ASSOCIATION_ALSO_ACCEPTS: Readonly<Record<string, Readonly<Record<string, BlankHole>>>> = {};

/** The entry standings whose approved cards are held out of the record. */
const HELD_OUT_STANDINGS: ReadonlySet<string> = new Set(["disqualified"]);

/**
 * THE ROUND'S BASIS IS ASKED TOO, OF THE BOARD'S OWN READER (QA's gate SHOULD 1, 9 Dec 2026).
 *
 * Rounds written before the format carried the unit hold `Stage.format: "Stroke Play"` with
 * `scoringBasis: "stableford"`. Every board asks `isStablefordRound` and scores such a round on
 * points, so its field played it as Stableford and picked up where a hole was gone. This read the
 * format alone, called it Stroke Play, and refused every such card with a pick-up on it. It now asks
 * `isStablefordRound`, the one reader, so the record and the board cannot disagree about what kind
 * of round it was: a points round's blank is a hole picked up, net double bogey. That is the
 * fail-safe figure as well as the consistent one, because net double bogey is the most a hole can
 * count for handicap (Rule 3.1b) and so can never lower a handicap. `basisFor` no longer writes the
 * contradiction, so it lives only on rows already stored.
 */
export function feedsClubHandicap(input: {
  /** The ROUND's format (`Stage.format`), the one the board scores it by. */
  format: string;
  /** The ROUND's stored basis (`Stage.scoringBasis`): a legacy "stableford" makes a Stroke Play round a points round. */
  scoringBasis: string | null;
  /** The entry's standing (`Player.status`). */
  entryStatus: string;
  /** `Organization.country`; the same answer everywhere at launch. */
  country: string;
}): FeedAnswer {
  const known = lookupFormat(input.format);
  // Manual first, as everywhere: a round the app does not score never reaches a scoring path,
  // whatever engine it carries. Then own ball only. Never `isStrokeScored` alone: the manual
  // format carries a stroke engine.
  if (!known || isManualFormat(known.name) || known.sideSize !== 1) return { feeds: false, reason: "format" };
  const widened = ASSOCIATION_ALSO_ACCEPTS[input.country.trim().toUpperCase()] ?? {};
  const ruled = FEEDS[known.name] ?? widened[known.name];
  if (!ruled) return { feeds: false, reason: "format" };
  if (HELD_OUT_STANDINGS.has(input.entryStatus.trim().toLowerCase())) return { feeds: false, reason: "standing" };
  // A round the board scores on points is a Stableford round here too.
  const blankHole: BlankHole = isStablefordRound(input.scoringBasis, input.format) ? "net-double-bogey" : ruled;
  return { feeds: true, blankHole };
}
