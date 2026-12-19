import { notAtTheClub, readInDoubt, type KeptCell } from "@/lib/domain/kept-typing";
import { MAX_STARTING_CARDS } from "@/lib/domain/pending-card";
import { cardToTapFrom } from "@/lib/domain/result-only";
import { RESULT_CELLS, resultCells, sameMatch, type TypedResult } from "@/lib/domain/typed-result";
import type { HoleResult } from "@/lib/domain/types";

/**
 * WHAT SCORE ENTRY SHOWS, WHAT IS WAITING, WHAT MAY GO AGAIN AND WHICH WORDS, AFTER A SAVE OF A MATCH (19 Dec 2026).
 *
 * One decision, and it was made in four places on the screen, each from its own part of the facts. So a hole taken off a
 * Final result came back when the club refused, with a button that put it over the result; a result refused over another was
 * answered "go on scoring"; a result nobody had answered yet went with a hole tapped over it and off again. It is made here
 * now, from everything it depends on, and `match-save.test.ts` walks every combination against four promises:
 *   nothing a person entered is lost without words; nothing is shown as saved that the club does not hold; a hole tapped on
 *   and off never replaces a result; nothing nobody entered is sent.
 */

/** A match: who won each hole, and the Final result it was entered as, or null where the holes are real. */
export interface MatchCard {
  card: HoleResult[];
  result: TypedResult | null;
}
/** The match on the screen. `tapped`: put there by hand, rather than worked out from the two sides' strokes or drawn from the club. */
export interface OnScreen extends MatchCard {
  tapped: boolean;
}
/** The match as one save sent it, numbered in the order sent. */
export interface SentMatch extends OnScreen {
  seq: number;
}
/** What was pressed: Apply result; a hole; or what the screen already had, sent again (or put back, by taking off a hole tapped over it). */
export type MatchPress = "result" | "tap" | "again";
/** Lost: no signal, or no answer came. The club may hold it. Refused: it does not. */
export type SaveAnswer = "saved" | "refused" | "lost";
/** Which words go with it. `enter-again`: a result that is off the screen; `save-now`: the button that sends what is waiting. */
export type SaveWords = "saved" | "enter-again" | "save-now" | "nothing-waiting";

/** What the club last said it holds, and the saves it has not answered: it may hold any of those. */
export interface AtTheClub {
  held: MatchCard;
  unanswered: readonly SentMatch[];
}
/** A card as `useKeptTyping` compares it: what is on the screen, and what it was read as. */
type Compared = { now: KeptCell[]; read: KeptCell[] };

const NOTHING_KEPT: Compared = { now: [], read: [] };
const differs = (c: Compared) => notAtTheClub(c.now, c.read).length > 0;
const asMatch = ({ card, result }: MatchCard): MatchCard => ({ card, result });

/** What the club holds once a save is answered. Taken, it stands for every save before it; refused, nothing has changed. */
export function clubAfter({ held, unanswered, sent, answer }: AtTheClub & { sent: SentMatch; answer: SaveAnswer }): { held: MatchCard; unanswered: SentMatch[] } {
  if (answer === "saved") return { held: asMatch(sent), unanswered: unanswered.filter((u) => u.seq > sent.seq) };
  if (answer === "refused") return { held, unanswered: [...unanswered] };
  // Room for the card the club holds and the card before the next tap.
  return { held, unanswered: [...unanswered, sent].slice(-(MAX_STARTING_CARDS - 2)) };
}

/** The holes tapped, beside what the club holds or may hold. A result it holds is no card: each hole tapped over one is new. */
function holesWaiting(now: HoleResult[], { held, unanswered }: AtTheClub): Compared {
  const club: HoleResult[] = held.result ? [] : held.card;
  const cards = unanswered.map((u) => u.card);
  const reads: KeptCell[][] = [
    readInDoubt(now, club, unanswered.filter((u) => u.result === null).map((u) => u.card)),
    readInDoubt(now, club, cards),
    readInDoubt(now, held.card, cards),
    // The very holes a result is written out in, and these were played.
    held.result || unanswered.some((u) => u.result) ? [] : held.card,
  ];
  return { now, read: reads.find((read) => differs({ now, read })) ?? reads[0] };
}

/**
 * What is on the screen and not known to be at the club, and the match to send for it (`again`), or null.
 *
 * Strokes waiting under a result, or under holes tapped since, take the match with them: the club works it out again from
 * the two cards at every save of one, and would put that over what stands here.
 */
export function whatIsWaiting({ shown, held, unanswered, strokesWaiting }: AtTheClub & { shown: OnScreen; strokesWaiting: boolean }): {
  holes: Compared;
  result: Compared;
  waiting: boolean;
  again: MatchCard | null;
} {
  let holes = NOTHING_KEPT;
  let result = NOTHING_KEPT;
  if (shown.result) {
    if (![held, ...unanswered].every((club) => sameMatch(shown, club))) {
      result = { now: resultCells(shown.result, shown.card), read: [...new Array<null>(RESULT_CELLS).fill(null), ...held.card] };
    }
  } else if (shown.tapped || (unanswered.length > 0 && !strokesWaiting)) {
    holes = holesWaiting(shown.card, { held, unanswered });
  }
  const waiting = differs(holes) || differs(result);
  const under = strokesWaiting && (shown.result !== null || shown.tapped);
  return { holes, result, waiting, again: waiting || under ? asMatch(shown) : null };
}

/** The words for an answer. `waiting`: the button that sends again is on the screen, so words and button cannot disagree. */
export function wordsAfter({ shown, sent, press, answer, waiting }: { shown: MatchCard; sent: MatchCard; press: MatchPress; answer: SaveAnswer; waiting: boolean }): SaveWords {
  if (answer === "saved") return "saved";
  // Asked of the result that was sent, not of whether one is on the screen: another may have been put back there.
  if (answer === "refused" && press === "result" && !sameMatch(sent, shown)) return "enter-again";
  return waiting ? "save-now" : "nothing-waiting";
}

/**
 * THE ONE ANSWER. `before` is the screen as it was at the press, and `since` the screen now where something was entered
 * after it, or null. Only a result typed at this press is taken off again by a refusal: the match it went over is put back.
 * A hole stays where it was tapped, and what was sent again stays what it was, so the next press sends it.
 */
export function afterMatchSave(input: AtTheClub & {
  before: OnScreen;
  sent: SentMatch;
  press: MatchPress;
  since: OnScreen | null;
  answer: SaveAnswer;
  strokesWaiting: boolean;
}): { shown: OnScreen; held: MatchCard; unanswered: SentMatch[]; waiting: boolean; again: MatchCard | null; words: SaveWords } {
  const { before, sent, press, since, answer, strokesWaiting } = input;
  const shown = since ?? (answer === "refused" && press === "result" ? before : sent);
  const club = clubAfter(input);
  const { waiting, again } = whatIsWaiting({ ...club, shown, strokesWaiting });
  return { shown, ...club, waiting, again, words: wordsAfter({ shown, sent, press, answer, waiting: waiting || strokesWaiting }) };
}

/**
 * The match after one hole is tapped, or tapped off. `covered` is the Final result that was on the screen when the first hole
 * or stroke went over it, until the club takes one: with no hole left, that result stands, and goes as one.
 */
export function afterTap({ shown, covered, hole, value }: { shown: MatchCard; covered: MatchCard | null; hole: number; value: "A" | "B" | "H" }): { next: MatchCard; press: MatchPress } {
  const card = [...cardToTapFrom(shown.card, shown.result !== null)];
  card[hole] = card[hole] === value ? null : value;
  if (covered && card.every((h) => h === null)) return { next: asMatch(covered), press: "again" };
  return { next: { card, result: null }, press: "tap" };
}

/** Does this side's card hold a stroke put over a Final result: something neither on it when the result was covered, nor at the club? */
export function strokeOver({ now, covered, held }: { now: readonly (number | null)[]; covered: readonly (number | null)[]; held: readonly (number | null)[] }): boolean {
  return notAtTheClub(now, covered).length > 0 && notAtTheClub(now, held).length > 0;
}
