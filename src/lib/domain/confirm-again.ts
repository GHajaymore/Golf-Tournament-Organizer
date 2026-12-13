/**
 * BACK TO "CONFIRM AGAIN" (fix group 5, U1, 12 Dec 2026).
 *
 * A prize winner and a champion are what a committee declared from ONE result. Reopening that result says it may be
 * wrong (Rule 20.2d and 20.2e(2): a committee that made a mistake corrects it, and the corrected score decides the
 * prize), so the declaration goes with it and is made again from what the corrected cards say. It never stands by
 * itself under a new result, and it never vanishes without a word: one line on the record says who it was and what
 * reopened it, and the screens say the same line beside the empty place.
 *
 * Both halves live here: the line written (`prizeTakenBackDetail`, `championTakenBackDetail`) and the line read
 * (`takenBackFrom`), so a change to the words cannot part them. The record keeps no column for this, and needs none.
 */
import { measuredOnTheCourse } from "./one-prize";

/** The audit actions. `prize.` is filed under Money by `changeKind`; the champion's is filed with the results. */
export const PRIZE_CONFIRM_AGAIN = "prize.confirm-again";
export const CHAMPION_CONFIRM_AGAIN = "honours.confirm-again";

/** What took an award back, as the end of "until ...". */
export type Cause = string;
export const TOURNAMENT_REOPENED: Cause = "the tournament was reopened";
export const roundReopened = (round: string): Cause => `${round} was reopened`;
export const MATCH_REOPENED: Cause = "a match result was reopened";
export const MATCH_CLEARED: Cause = "a match was cleared";
export const CONCESSION_TAKEN_BACK: Cause = "a concession was taken back";
/** The same thing done the other way round (G4, 13 Dec 2026): nothing was reopened, and the result has still moved. */
export const CONCESSION_RECORDED: Cause = "a concession was recorded";
export const SCORE_CORRECTED: Cause = "a score was corrected";
export const CARD_REOPENED: Cause = "a scorecard was reopened";
export const TIE_TAKEN_BACK: Cause = "a knockout result was taken back";
/** He has no result in the competition (Rule 1.3c), so a prize given on the old order may belong to the next. */
export const PLAYER_DISQUALIFIED: Cause = "a player was disqualified";
export const PLAYER_REINSTATED: Cause = "a player was reinstated";

const CHAMPION = "Champion";
const UNTIL = ", until ";
const AGAIN = ". Confirm the winner again.";

/** `winner` is the player's id, as every audit line carries it (`namesForIds` gives the name when it is read). */
export const prizeTakenBackDetail = (category: string, winner: string, cause: Cause): string =>
  `${category}: ${winner}${UNTIL}${cause}${AGAIN}`;
/** A champion is kept in the board's own words: a team cup's is "Oakmere 6½–3½", and names no player. */
export const championTakenBackDetail = (name: string, cause: Cause): string => `${CHAMPION}: ${name}${UNTIL}${cause}${AGAIN}`;

export interface TakenBack {
  /** A player's id (a prize) or the champion's words. */
  who: string;
  cause: Cause;
}

/** The line read back, or null where it is not one of these about `what`. */
export function takenBackFrom(detail: string, what: string = CHAMPION): TakenBack | null {
  const start = `${what}: `;
  if (!detail.startsWith(start) || !detail.endsWith(AGAIN)) return null;
  const middle = detail.slice(start.length, detail.length - AGAIN.length);
  const at = middle.indexOf(UNTIL);
  return at > 0 ? { who: middle.slice(0, at), cause: middle.slice(at + UNTIL.length) } : null;
}

/** Said beside the empty place. */
export const confirmAgainWords = (name: string, cause: Cause): string => `Was ${name}${UNTIL.replace(",", "")}${cause}${AGAIN}`;

/**
 * Whether a corrected card can move this prize: every line but the ones measured on the course. Nearest the pin was
 * measured with a tape on the day and no card changes it, so it keeps its winner.
 */
export const scoresDecideThePrize = (category: string): boolean => !measuredOnTheCourse(category);

/**
 * The note for each prize that stands empty because its winner was taken back, by prize id. `lines` are the record's
 * newest first. Two lines of one name ("Voucher", "Voucher") cannot be told apart, so they say what happened and no name.
 */
export function takenBackPrizeNotes(
  prizes: ReadonlyArray<{ id: string; category: string; winnerId: string | null }>,
  lines: readonly string[],
  nameOf: (playerId: string) => string | undefined,
): Map<string, string> {
  const notes = new Map<string, string>();
  for (const p of prizes) {
    if (p.winnerId) continue;
    const was = lines.map((l) => takenBackFrom(l, p.category)).find((t) => t !== null);
    if (!was) continue;
    const alone = prizes.filter((q) => q.category === p.category).length === 1;
    notes.set(p.id, confirmAgainWords((alone && nameOf(was.who)) || "awarded", was.cause));
  }
  return notes;
}
