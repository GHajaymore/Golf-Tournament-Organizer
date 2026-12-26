import { isFinished } from "./lifecycle-state";

/**
 * THE DAY EACH CORRECTED RULE BEGINS, IN ONE PLACE (12 Dec 2026).
 *
 * A match, a board, a table and a prize are worked out from the cards on every read and never stored, so correcting a rule for
 * everybody would silently change a result already published. Each corrected rule therefore begins on a day:
 *
 *   - A COMPETITION'S RESULT (a table, its points) is asked of the tournament's own completion, `Event.completedAt`.
 *     Completed before the day, it keeps the result it published. Still in play, or reopened, it is played by the
 *     corrected rule, and the screen says it was corrected.
 *   - WHO WON ONE MATCH, where later play is drawn from it, is asked of the match's own result, `Match.scoredAt`.
 *
 * Never of the day a tournament was set up, which says nothing about what has been published.
 *
 * ONE LINE TO CHANGE: every date below is `RULES_CORRECTED_ON`, set to the day the corrections reach the clubs (00:00
 * UTC), but for the rules that ship later: each has its own line (`FLIGHT_OF_ONE_RULE_ON`, `BOARDS_NEED_AN_INDEX_ON`,
 * `ROUND_ROBIN_RULE_ON`, `MATCH_ENDINGS_RULE_ON`). The guide names each day where it says the rule (`guide-steps.ts`); `rule-dates.test.ts` is red until it does, and refuses a date of this kind kept anywhere else.
 */
export const RULES_CORRECTED_ON = "2026-12-12T00:00:00Z";

/** League points stop at the hole a match was won on (`leagueHolesRuleFor`). Asked of the completion. */
export const LEAGUE_POINTS_TO_CLOSEOUT_FROM = new Date(RULES_CORRECTED_ON);

/** A league fixture is priced off the tees it was played from (`leagueFixtureVenue`). Asked of the completion. */
export const LEAGUE_OWN_TEES_FROM = new Date(RULES_CORRECTED_ON);

/** A gross league match gives nobody a stroke (`matchSideBalls`). Asked of the completion. */
export const LEAGUE_GROSS_LEVEL_FROM = new Date(RULES_CORRECTED_ON);

/** A side sharing one ball takes the strokes for tees of a higher par (`sideParStrokes`). Asked of the completion. */
export const SIDE_PAR_STROKES_FROM = new Date(RULES_CORRECTED_ON);

/** A match drawn in a round left on points or on strokes is priced as match play (`matchPricing`). Asked of the completion. */
export const MATCH_PRICING_FROM = new Date(RULES_CORRECTED_ON);

/** A match is read from the hole its group went off (`matchStartsIn`). Asked of the completion. */
export const MATCH_PLAY_ORDER_FROM = new Date(RULES_CORRECTED_ON);

/** The toughest holes are read only off a published order (`decidedOnTheOldOrder`). Asked of the match's result. */
export const TOUGHEST_HOLES_PUBLISHED_FROM = new Date(RULES_CORRECTED_ON);

/** A board's places, a side's hole and a Stableford card's gross are read by the corrected rules (`boardRulesFor`). Asked of the completion. */
export const BOARD_RULES_FROM = new Date(RULES_CORRECTED_ON);

/** Players level on match points are parted on the Handicap Index (`lowerIndexAfter`). Asked of the completion. */
export const LOWER_INDEX_FROM = new Date(RULES_CORRECTED_ON);

/** Knockout places are read off the draw, and only the draw (`knockoutPlacesRuleFor`). Asked of the completion. */
export const KNOCKOUT_PLACES_FROM_THE_DRAW_FROM = new Date(RULES_CORRECTED_ON);

/** A side game pays on a concession, and keeps the stake of a player who left after playing (`gameNets`). Asked of the completion. */
export const SIDE_GAME_RULES_FROM = new Date(RULES_CORRECTED_ON);

/** A cup cut short is settled on the points played (`cupBoard`): its Committee was told so when it made the results final. Asked of the completion. */
export const CUP_SETTLED_FROM = new Date(RULES_CORRECTED_ON);

/** A league pair whose opponents were not put up wins its match (`unopposedPairs`). Asked of the completion. */
export const LEAGUE_UNOPPOSED_FROM = new Date(RULES_CORRECTED_ON);

/** Two clubs level on points are separated on every meeting between them, not on the last (`leagueTable`). Asked of the completion. */
export const LEAGUE_EVERY_MEETING_FROM = new Date(RULES_CORRECTED_ON);

/** Sides level on points in their own table are separated by the committee's steps (`pairsTableChain`). Asked of the completion. */
export const PAIRS_TABLE_BY_THE_CHAIN_FROM = new Date(RULES_CORRECTED_ON);

/** Partners in a pairs event hold their side's place in a season (`finishOrderFor`). Asked of the completion. */
export const SIDES_SCORE_IN_A_SEASON_FROM = new Date(RULES_CORRECTED_ON);

/**
 * THE DAY THE FLIGHT OF ONE'S RULE BEGINS (Golf, 24 Dec 2026): the day it ships, 00:00 UTC. Earlier or later are both wrong, and here is why.
 *
 *   - EARLIER: a tournament completed after this day but before the release was read out by the old rule. When the release arrives, its
 *     places change with nobody pressing anything.
 *   - LATER: a tournament completed after the release but before this day is read by the old rule for good, because the answer is asked of
 *     its completion and never changes. The winner the club has just recorded without a match is not 1st in its report, its honours or its season.
 *
 * So no other rule shares this line unless it ships in the same deploy. A release that goes live on another day moves THIS LINE, and the
 * day the guide names in the Knockout step (`guide-steps.ts`) with it.
 */
export const FLIGHT_OF_ONE_RULE_ON = "2026-12-25T00:00:00Z";

/**
 * A knockout flight that holds one player holds nobody back, and a place a visitor holds in a season moves nobody but those
 * behind him (`finishOrderFor`, `rankAmong`). Asked of the completion.
 */
export const FLIGHT_OF_ONE_FROM = new Date(FLIGHT_OF_ONE_RULE_ON);

/**
 * THE DAY A BOARD AND ITS NET SKINS BEGIN TO NEED A STROKE INDEX (Golf, 24 Dec 2026): THE DAY IT SHIPS, 00:00 UTC. SET THIS LINE ON THE SHIP
 * DAY, and the day the guide names under Make results final (`guide-steps.ts`) with it.
 *
 *   - TOO EARLY: a tournament completed after this day and before the release has published its table and paid its net skins. When the
 *     release arrives both are taken back with nobody pressing anything. It read 12 December until this was said.
 *   - TOO LATE: a tournament completed after the release and before this day was told "Completing now gives nobody a place", and is then
 *     shown the made-up table for good. So never a day that is still to come: the tests that press Make results final complete one today.
 */
export const BOARDS_NEED_AN_INDEX_ON = "2026-12-25T00:00:00Z";

/** Nothing is worked out hole by hole off a card with no stroke index (`board-without-an-index.ts`). Asked of the completion. */
export const BOARDS_NEED_AN_INDEX_FROM = new Date(BOARDS_NEED_AN_INDEX_ON);

/**
 * THE DAY THE ROUND ROBIN'S RULE BEGINS (Golf, 24 Dec 2026): the day it ships, 00:00 UTC. Earlier or later are both wrong, and here is why.
 *
 *   - EARLIER: a league completed after this day but before the release was read out on the old round. When the release arrives, its
 *     table moves to another round with nobody pressing anything.
 *   - LATER: a league completed after the release but before this day is read by the old rule for good, because the answer is asked of
 *     its completion and never changes. With a match of Week 2 never played, its final table stands on Week 2 and is added up only that far.
 *
 * IT SHIPS WITH THE MATCH ENDINGS BELOW, IN ONE DEPLOY, SO THE TWO DAYS ARE ONE DAY (QA, 26 Dec 2026): never a day still to come, and a deploy
 * on a later day leaves both lines alone where nothing was completed in between. No other rule shares it unless it ships in the same deploy.
 * A day that has to move moves BOTH LINES, and the day the guide names under League (`guide-steps.ts`) with it.
 */
export const ROUND_ROBIN_RULE_ON = "2026-12-26T00:00:00Z";

/** A round robin is on its earliest unfinished round, or the one whose day has come (`currentRoundIndex`). Asked of the completion. */
export const ROUND_ROBIN_MOVES_ON_FROM = new Date(ROUND_ROBIN_RULE_ON);

/**
 * THE DAY THE MONEY OF A MATCH THAT ENDED EARLY IS READ BY HOW IT ENDED (Golf, 25 Dec 2026): THE UTC DAY OF THE MERGE TO MAIN, 00:00 UTC,
 * AND NEVER A DAY STILL TO COME (Golf, 26 Dec 2026). If the merge falls on another day, move this line, the three places the guide names
 * the day (`guide-steps.ts`) and the note in `money-rules-version.test.ts` with it.
 *
 *   - TOO EARLY, the harmless side: a tournament completed after this day and before the release moves once, to the corrected figure, when
 *     the release arrives. A release held past midnight therefore leaves this line alone.
 *   - TOO LATE, for good: a tournament completed after the release and before this day keeps the old figures: the winner every board names
 *     is paid nothing.
 *
 * A LEAGUE'S TABLE READS THE SAME DAY (Golf, 25 Dec 2026): holes sent after a pair did not turn up stop counting (`holesForTheTable`). The
 * two ship together. The guide names the day for it under League, where it says what a pair that does not turn up costs.
 *
 * SO DO THE NASSAU NINES OF A FINAL RESULT (the Golf Pro, 25 Dec 2026): from this day its overall point counts while a nine waits, and a
 * nine the result proves is the winner's (`ninesKnown`), in the table and the money alike. The guide names the day where it says when a
 * four-ball goes into the table. TOO LATE is the dear way here: a league made final between the release and this day scores such a match 0-0.
 * `a-nine-nobody-gave-is-nobodys.audit.test.ts` makes a league final at the real clock, so it is red while this day is ahead.
 *
 * The round robin's rule ships in the same deploy, so `ROUND_ROBIN_RULE_ON` is this same day. No other rule shares it unless it does too.
 */
export const MATCH_ENDINGS_RULE_ON = "2026-12-26T00:00:00Z";

/** The side games on a match follow how it ended, level card or not, and read no hole of a pair that was not there (`legsEndingOf`); nor does a table (`holesForTheTable`). Asked of the completion. */
export const MATCH_ENDINGS_FROM = new Date(MATCH_ENDINGS_RULE_ON);

/** What the dates above are asked of. */
export interface CompletedOn {
  status: string;
  completedAt: Date | null;
}

/**
 * Whether a tournament was COMPLETED before a corrected rule began, and so keeps the result it published. Completed
 * with no day kept means long before any of these. Reopening one clears its day and its status, so it reads the rule.
 */
export function completedBefore(event: CompletedOn, from: Date): boolean {
  if (!isFinished(event.status)) return false;
  return !event.completedAt || event.completedAt.getTime() < from.getTime();
}
