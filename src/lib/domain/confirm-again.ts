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
// From the small file that holds the rule: `one-prize` brings the whole reader of a prize line with it.
import { measuredOnTheCourse } from "./skill-prize";

/** The audit actions. `prize.` is filed under Money by `changeKind`; the champion's is filed with the results. */
export const PRIZE_CONFIRM_AGAIN = "prize.confirm-again";
export const CHAMPION_CONFIRM_AGAIN = "honours.confirm-again";
export const CONTEST_CONFIRM_AGAIN = "contest.confirm-again";
/** The committee naming a contest's winner, or nobody: what answers the line above it. */
export const CONTEST_WINNERS = "contest.winners";

/** What took an award back, as the end of "until ...". */
export type Cause = string;
export const TOURNAMENT_REOPENED: Cause = "the tournament was reopened";
export const roundReopened = (round: string): Cause => `${round} was reopened`;
export const MATCH_REOPENED: Cause = "a match result was reopened";
export const MATCH_CLEARED: Cause = "a match was cleared";
export const CONCESSION_TAKEN_BACK: Cause = "a concession was taken back";
/** The same thing done the other way round (G4, 13 Dec 2026): nothing was reopened, and the result has still moved. */
export const CONCESSION_RECORDED: Cause = "a concession was recorded";
/** A league pair that did not come to the tee, and the same thing undone or re-judged (domain/absent-pair.ts). */
export const PAIR_ABSENT: Cause = "a pair was recorded as not turning up";
export const PAIR_ABSENCE_TAKEN_BACK: Cause = "a match a pair had not turned up for was put back";
export const ABSENT_PAIR_RULE_CHANGED: Cause = "the league changed what happens to a pair that does not turn up";
export const SCORE_CORRECTED: Cause = "a score was corrected";
/** The course's card, not anybody's scorecard: not a stroke need have changed (row N6, 27 Dec 2026; ruling b on #1831). */
export const COURSE_CARD_CORRECTED: Cause = "the course card was corrected";
/** The strokes a committee gave a player with no handicap index, corrected once a card is in (row M4; golf ruling of 27 Dec 2026, no. 5). */
export const STROKES_CORRECTED: Cause = "a player’s strokes for the round were corrected";
/**
 * A round's scores cleared, the whole round or the cards chosen (Golf Product Lead, 28 Dec 2026): "in the round", because the
 * same door clears a selection.
 */
export const SCORES_CLEARED: Cause = "scores in the round were cleared";
export const CARD_REOPENED: Cause = "a scorecard was reopened";
export const TIE_TAKEN_BACK: Cause = "a knockout result was taken back";
/** The only player of a flight recorded as its winner (24 Dec 2026): 1st goes from nobody to her, and nobody else's place moves. */
export const LONE_WINNER_RECORDED: Cause = "a flight's winner was recorded without a match";
/** He has no result in the competition (Rule 1.3c), so a prize given on the old order may belong to the next. */
export const PLAYER_DISQUALIFIED: Cause = "a player was disqualified";
export const PLAYER_REINSTATED: Cause = "a player was reinstated";
/** First place said by the committee, or put back on countback (`domain/first-place.ts`): the level players' prizes only. */
export const PLAYOFF_RECORDED: Cause = "the play-off result was recorded";
export const PLAYOFF_TAKEN_BACK: Cause = "the play-off result was taken back";

const CHAMPION = "Champion";
const AND = " and ";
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

/** A contest's winner, or the two who shared it: `winners` are players' ids, one line whoever held it. */
export const contestTakenBackDetail = (title: string, winners: readonly string[], cause: Cause): string =>
  prizeTakenBackDetail(title, winners.join(AND), cause);
/** The players a line names. */
export const namedIn = (was: TakenBack): string[] => was.who.split(AND);

/** Said beside the empty place. */
export const confirmAgainWords = (name: string, cause: Cause): string => `Was ${name}${UNTIL.replace(",", "")}${cause}${AGAIN}`;

/**
 * Whether a corrected card can move this prize: every line but the ones measured on the course. Nearest the pin was
 * measured with a tape on the day and no card changes it, so it keeps its winner. One ruling does move it: its own
 * winner's disqualification (`MeasuredRuling`).
 */
export const scoresDecideThePrize = (category: string): boolean => !measuredOnTheCourse(category);

/**
 * A casual round's handicap typed over once the round has a winner (Golf Product Lead, 28 Dec 2026): "a winner", not "a prize",
 * since a round among friends often has no prize and the champion on the board counts as well. It names no room.
 */
export const ROUND_HAS_A_WINNER = "This round already has a winner, so its handicaps stay as they were played. Take the winner off first, then change the handicap.";

/**
 * THE ONE RULING THAT MOVES WHAT WAS MEASURED (G3; Golf Product Lead, 13 Dec 2026). A disqualified player holds no prize
 * in the event, so the nearest the pin, or the contest pot, that HE is the recorded winner of goes back to "confirm
 * again": the app cannot know who was second nearest, so it names nobody. Another player's disqualification moves no tape.
 * Reinstated, it is not given back by itself either: what was given to somebody else meanwhile is asked again, and what
 * still stands empty stays empty. `takenFromHim`: his own disqualification is what emptied it.
 */
export type MeasuredRuling = { disqualified: string } | { reinstated: string };
export function measuredGoesBack(ruling: MeasuredRuling, winners: readonly string[], takenFromHim: boolean): boolean {
  if (winners.length === 0) return false;
  return "disqualified" in ruling ? winners.includes(ruling.disqualified) : takenFromHim && !winners.includes(ruling.reinstated);
}

/** What the press says first, when the player about to be disqualified is the recorded winner of something measured. */
export function measuredHeldWords(name: string, held: ReadonlyArray<{ what: string; pot: boolean }>): string {
  if (held.length === 0) return "";
  const list = held.length === 1 ? held[0].what : `${held.slice(0, -1).map((h) => h.what).join(", ")}${AND}${held[held.length - 1].what}`;
  const stake = held.some((h) => h.pot) ? " His stake stays in the pot." : "";
  return `${name} is the recorded winner of ${list}. ${held.length === 1 ? "It" : "They"} will wait for you to confirm the winner again.${stake}`;
}
/**
 * WHAT THE DISQUALIFY PRESS SAYS BEFORE IT IS CONFIRMED. `wholeSeason` is the sentence of a season of weekly rounds, where
 * it takes every week, and "" in a competition; `holds` is `measuredHeldWords`. Both are said: neither stands in for the other.
 */
export const disqualifyNoteWords = (name: string, wholeSeason: string, holds = ""): string =>
  [wholeSeason || `${name} will show as DQ with no place.`, holds].filter(Boolean).join(" ");
/** The committee naming him all the same. Its terms may let a measured prize stand, so it is never refused. */
export const disqualifiedWinnerWords = (name: string): string => `${name} is disqualified. Your terms decide whether this stands.`;
export const skinsAgainWords = (name: string): string => `Skins worked again without ${name}'s card. His stake stays in.`;

/**
 * The note for each contest whose winner was taken back and which nobody has answered since, by contest id. `lines` are
 * this tournament's `CONTEST_CONFIRM_AGAIN` and `CONTEST_WINNERS` lines, newest first: the newest about a contest is
 * where it stands, so naming a winner, or saying nobody won it, ends the wait.
 */
export function contestsTakenBack(
  contests: ReadonlyArray<{ id: string; title: string }>,
  lines: ReadonlyArray<{ matchId: string | null; action: string; detail: string }>,
  nameOf: (playerId: string) => string | undefined,
): Map<string, string> {
  const notes = new Map<string, string>();
  for (const c of contests) {
    const last = lines.find((l) => l.matchId === c.id);
    const was = last?.action === CONTEST_CONFIRM_AGAIN ? takenBackFrom(last.detail, c.title) : null;
    if (was) notes.set(c.id, confirmAgainWords(namedIn(was).map((id) => nameOf(id) ?? "somebody no longer in the field").join(AND), was.cause));
  }
  return notes;
}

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
