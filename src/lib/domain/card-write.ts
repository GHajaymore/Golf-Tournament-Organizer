import { holeNumber } from "@/lib/domain/hole-number";
import { answerOf, figureOf, holeWords, sameAnswer, type KeptHole } from "@/lib/domain/phone-card";
import { lastPresses } from "@/lib/domain/save-order";

/**
 * SAVE ONLY WHAT THIS SCREEN CHANGED, AND ONLY IF THE STORED VALUE IS THE ONE
 * THIS SCREEN READ (6 Dec 2026, the data audit's item 2).
 *
 * A stroke card used to be written WHOLE by the console and by the round code.
 * A screen that loaded a card at ten o'clock and saved it at eleven therefore
 * wrote its ten-o'clock copy of every hole over whatever a phone had saved in
 * between, and nobody was told. This is the one rule that replaces that, for a
 * stroke card, a match's side card and a team's card alike: a caller that says
 * what it READ gets back what its change did, hole by hole.
 *
 *   - a hole the screen did not change is not written: whatever is stored for
 *     it stays (a phone's hole 5 survives a staff save of hole 14);
 *   - a hole the screen changed is written only where the stored value is still
 *     the one the screen read, or already what the screen is sending;
 *   - any other changed hole is a CONFLICT: nothing is written, and the person
 *     is shown the newer value and chooses (`CardConflict`).
 *
 * It is not a merge that picks a winner: two people disagreeing about the SAME
 * hole is always refused and put to a person. Holes nobody disputes simply keep
 * what they had.
 *
 * Pure and given the three cards, so it is the same answer wherever it is asked
 * and the audit test can work it by hand.
 */
export type CardCell = number | "P" | null;

/** A hole as any card screen holds it: a stroke card's `KeptHole`, or a match or side card's cell. Compared with `sameAnswer`. */
export type CardHole = CardCell | KeptHole;

/** Who won a hole, on a match kept by tapping. "H" is halved, never a 'holed' mark: only a mark with a figure is one. */
export type HoleWon = "A" | "B" | "H";
/** A hole of any card a person keeps. */
export type AnyHole = CardHole | HoleWon;

const isWon = (c: AnyHole | undefined): c is HoleWon => c === "A" || c === "B" || c === "H";

/** Do two holes say the same: who won it, letter for letter; a score or a pick-up by what is said of it (`sameAnswer`). */
export const sameHole = (a: AnyHole | undefined, b: AnyHole | undefined): boolean => (isWon(a) || isWon(b) ? a === b : sameAnswer(a, b));

export type HoleConflict<C extends AnyHole = CardCell> = { index: number; read: C | null; theirs: C | null; mine: C | null };

/** `C` is what the caller's cells can be: plain strokes, or strokes and "P" (a hole said to be picked up, `cardCells`). */
export type CardWrite<C extends CardCell | HoleWon = number | null> =
  | { ok: true; card: (C | null)[]; wrote: number[] }
  | { ok: false; conflicts: HoleConflict<C>[] };

export function writeWhatChanged<C extends CardCell | HoleWon = number | null>(input: {
  /** The card the screen read before the person changed anything. */
  read: readonly C[];
  /** The card the screen now holds. */
  sent: readonly C[];
  /** The card the database holds right now. */
  stored: readonly C[];
}): CardWrite<C> {
  const size = Math.max(input.read.length, input.sent.length, input.stored.length);
  const at = (c: readonly C[], i: number): C | null => c[i] ?? null;
  const card: (C | null)[] = Array.from({ length: size }, (_, i) => at(input.stored, i));
  const wrote: number[] = [];
  const conflicts: HoleConflict<C>[] = [];
  for (let i = 0; i < size; i += 1) {
    const read = at(input.read, i);
    const mine = at(input.sent, i);
    if (mine === read) continue; // not this screen's change: the stored hole stands
    const theirs = at(input.stored, i);
    if (theirs === mine) continue; // already what is stored
    if (theirs !== read) {
      conflicts.push({ index: i, read, theirs, mine });
      continue;
    }
    card[i] = mine;
    wrote.push(i);
  }
  return conflicts.length ? { ok: false, conflicts } : { ok: true, card, wrote };
}

/** The same, for a match kept by tapping who won each hole: the holes, not who each phone says won them (the screen asks that). */
export function tapConflictWords(conflicts: readonly { index: number }[], firstHole = 1): string {
  const holes = conflicts.map((c) => holeNumber(c.index, firstHole)).join(", ");
  return `${conflicts.length === 1 ? `Hole ${holes} was` : `Holes ${holes} were`} given a different result somewhere else. Nothing was overwritten.`;
}

/**
 * A PAGE TOO OLD TO SAY WHICH DRAW IT SAW (n13 / n14, 7-b and 1-m, Golf Product Lead, 23 Dec 2026). A press that sends
 * no pair, or one the door cannot read (`cleanSeen` "bad"), on a door that must know which tie or match it was for:
 * nothing is written and no line is kept (the door does not know which it was for), so the club is not said to be told.
 *   press   the draw's own press on a knockout tie
 *   report  a player's report of a knockout tie
 *   match   a match door sent a pair it cannot read
 */
export function outOfDateWords(door: "press" | "report" | "match"): string {
  if (door === "press") return "This page is out of date, so nothing was recorded. Reload it to see the draw as it is.";
  if (door === "report") return "This page is out of date, so your result was not sent on. Reload it to see your match as it is.";
  return "This page is out of date, so nothing was saved. Reload it to see the match as it is.";
}

/* ── A MATCH DRAWN AGAIN (n13): every sentence it can say, to a phone, to the desk and on the club's record ─────────── */

/** The two sides of a match, by name, in slot order. */
export type PairNames = { a: string; b: string };
const paired = (p: PairNames): string => `${p.a} v ${p.b}`;

/** Which match it is, for a sentence: the round's one match where the app calls it the final, the play-off for third, or any other. */
export type MatchCalled = "final" | "third" | "other";
/** What it is called: "this final", "this play-off for third", "this match". */
export function matchWord(which: MatchCalled): string {
  return which === "final" ? "final" : which === "third" ? "play-off for third" : "match";
}

/** Holes in words, in order: three or more in a run are "1 to 3"; the rest are listed, the last joined by "and". */
export function holesListed(holes: readonly number[]): string {
  const inOrder = [...new Set(holes)].sort((x, y) => x - y);
  const parts: string[] = [];
  for (let i = 0; i < inOrder.length; ) {
    let end = i;
    while (end + 1 < inOrder.length && inOrder[end + 1] === inOrder[end] + 1) end += 1;
    if (end - i >= 2) parts.push(`${inOrder[i]} to ${inOrder[end]}`);
    else for (let k = i; k <= end; k += 1) parts.push(String(inOrder[k]));
    i = end + 1;
  }
  return parts.length < 2 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/**
 * WHAT A REFUSED SAVE HELD, hole by hole as the card numbers them; a null won or strokes is a hole cleared. A winner is a
 * slot of the pair the save SAID it was for. That pair goes beside it (`was`), null only where the save said none: the ONE
 * sign of it, and then no sentence says whose holes they were.
 */
export type SentPress =
  | { kind: "holes"; changed: { hole: number; won: HoleWon | null }[] }
  /** `whose`: whose ball, by name. Null: another player's card, and which cannot be said. */
  | { kind: "strokes"; changed: { hole: number; strokes: CardCell }[]; whose: string | null }
  | { kind: "result"; winner: HoleWon; margin: string }
  /** The desk's: who conceded, or "" where a concession was being taken back. */
  | { kind: "concession"; by: string }
  | { kind: "clear" };

const holeOrHoles = (holes: readonly number[]): string => `${holes.length === 1 ? "Hole" : "Holes"} ${holesListed(holes)}`;
const wasOrWere = (n: number): string => (n === 1 ? "was" : "were");
/** "score for hole 1 was", "scores for holes 1 to 3 were". */
const scoresFor = (holes: readonly number[]): string => `${holes.length === 1 ? "score for hole" : "scores for holes"} ${holesListed(holes)} ${wasOrWere(holes.length)}`;
/** Who a hole or a result is said to be, on a save that did not say which pair it was for: the slots of its own card. */
const ON_ITS_CARD: PairNames = { a: "the first-named player on its card", b: "the second-named player on its card" };
/** Written into a club's line and read back out of it (`pairOnTheLine`). */
const FOR = " for ";
const AGAIN_AS = "was drawn again as";
const wonBy = (won: HoleWon, sides: PairNames): string => (won === "A" ? sides.a : sides.b);
/** "zz-Ann won 3&2", or "match halved". */
const resultSaid = (winner: HoleWon, margin: string, sides: PairNames): string =>
  winner === "H" ? "match halved" : `${wonBy(winner, sides)} won${margin ? ` ${margin}` : ""}`;
/** One tapped hole: "hole 1 won by zz-Ann", "hole 2 halved", "hole 3 cleared". */
const holeSaid = (h: { hole: number; won: HoleWon | null }, sides: PairNames): string =>
  h.won === null ? `hole ${h.hole} cleared` : h.won === "H" ? `hole ${h.hole} halved` : `hole ${h.hole} won by ${wonBy(h.won, sides)}`;
/** A score in words. `none`: what a hole with no score is, taken off by a press or never entered. */
const scoreSaid = (cell: CardCell, none: "cleared" | "blank"): string => (cell === null ? none : cell === "P" ? "picked up" : String(cell));
/** One hole of a stroke card: "hole 1: 5", "hole 2: picked up", "hole 3: cleared". */
const strokesSaid = (h: { hole: number; strokes: CardCell }): string => `hole ${h.hole}: ${scoreSaid(h.strokes, "cleared")}`;

/** The match as it is now, said to one reader. */
const NOW_LEAD = {
  /** Its player on a phone: in it now, in it before, or neither known. */
  "in-it": "was drawn again",
  "out-of-it": "was drawn again and you are no longer in it",
  "not-in-it": "was drawn again and you are not in it",
  /** A phone at the round code that was never asked who holds it: nobody is "you". The second: nothing of it can go on the club's record. */
  "a-phone": "was drawn again",
  "a-phone-untold": "was drawn again",
  desk: "was drawn again since this page was opened",
} as const;
export type DrawnAgainReader = keyof typeof NOW_LEAD;

/** Who sent it, on the club's record, where nobody was asked who holds the phone: at the round code a name is given by the app, or picked. */
export const A_PHONE_AT_THE_CODE = "A phone at the round code";
/** A match takes a fixed number of lines from phones at the round code. One figure, wherever scores a phone could not save go on the club's record. */
export const LINES_FROM_PHONES_AT_THE_CODE = 5;

/**
 * WHAT A PERSON IS TOLD when their save was for a pair no longer in the match: the match as it is now, and what was not
 * saved. "The club has been told" is said only to a player whose line is already on the club's record, so never to the
 * desk (it is the club) and never to "not-in-it" or "a-phone-untold".
 */
export function drawnAgainWords(input: {
  reader: DrawnAgainReader;
  sent: SentPress;
  was: PairNames | null;
  now: PairNames;
  match: MatchCalled;
  /** A stroke card is the reader's own ball: "Your scores", not their name. */
  own: boolean;
}): string {
  const { reader, sent, was } = input;
  const lead = `This ${matchWord(input.match)} ${NOW_LEAD[reader]}: it is now ${paired(input.now)}.`;
  if (reader === "not-in-it" || reader === "a-phone-untold") return `${lead} Nothing was saved.`;
  if (reader === "desk") return `${lead} ${notSavedAtTheDesk(sent, was)}`;
  return `${lead} ${notSavedOnAPhone(sent, was, input.own, reader === "a-phone" ? "This phone's" : "Your")}, and the club has been told.`;
}

function notSavedOnAPhone(sent: SentPress, was: PairNames | null, own: boolean, its: "Your" | "This phone's"): string {
  if (sent.kind === "concession") return `${its} concession was not saved`;
  if (sent.kind === "clear") return "Nothing was cleared";
  if (sent.kind === "result") return was ? `${its} result, ${resultSaid(sent.winner, sent.margin, was)}, was not saved` : `${its} result was not saved`;
  const holes = sent.changed.map((h) => h.hole);
  if (holes.length === 0) return `${its} card was not saved`;
  if (!was) return `${holeOrHoles(holes)} ${wasOrWere(holes.length)} not saved`;
  if (sent.kind === "strokes") return `${own || !sent.whose ? its : `${sent.whose}'s`} ${scoresFor(holes)} not saved`;
  if (holes.length > 1) return `${holeOrHoles(holes)} were not saved`;
  const [only] = sent.changed;
  return only.won === null ? `${its} change to hole ${only.hole} was not saved` : `${its} "${holeSaid(only, was)}" was not saved`;
}

function notSavedAtTheDesk(sent: SentPress, was: PairNames | null): string {
  if (sent.kind === "clear") return "Nothing was cleared.";
  if (sent.kind === "concession") return !sent.by ? "Nothing was changed." : `The concession${was ? ` by ${sent.by}` : ""} was not recorded.`;
  if (sent.kind === "result") return was ? `The result, ${resultSaid(sent.winner, sent.margin, was)}, was not saved.` : "The result was not saved.";
  const holes = sent.changed.map((h) => h.hole);
  if (holes.length === 0) return "Nothing was saved.";
  if (sent.kind === "strokes" && was && sent.whose) return `${sent.whose}'s ${scoresFor(holes)} not saved.`;
  return `${holeOrHoles(holes)} ${wasOrWere(holes.length)} not saved.`;
}
/**
 * THE CLUB'S LINE for one refused send: every hole and figure of it, because the phone forgets its copy once this is
 * written and this is then the only record. No quotation marks. A save that said no pair names nobody but its sender, and
 * asks them.
 */
export function sentForAnOldPairWords(input: SentForAnOldPair & {
  /** The session's player: "<who>'s phone sent". Null: a phone at the round code that was never asked who holds it. */
  who: string | null;
}): string {
  const { who, was } = input;
  const line = `${who === null ? A_PHONE_AT_THE_CODE : `${who}'s phone`}${whatTheLineHolds(input)}`;
  if (was) return line;
  return `${line} ${who === null ? `Nobody is named on that phone, so ask the players in this ${matchWord(input.match)}.` : `Ask ${who} which match that phone was scoring.`}`;
}

export type SentForAnOldPair = {
  sent: SentPress;
  /** The pair the save said it was for, by name; null where it said none. */
  was: PairNames | null;
  now: PairNames;
  match: MatchCalled;
};

/** Is this line already the club's record of that send, whoever it says sent it? At the round code one copy can go under two names. */
export const lineHolds = (line: string, input: SentForAnOldPair): boolean => line.includes(whatTheLineHolds(input));

/** The line after its sender: what was sent, for whom, and what became of it. */
function whatTheLineHolds(input: SentForAnOldPair): string {
  const { sent, was } = input;
  const word = matchWord(input.match);
  const many = (sent.kind === "holes" || sent.kind === "strokes") && sent.changed.length > 1;
  const notSaved = many ? "They were not saved." : "It was not saved.";
  const what = whatWasSent(sent, was ?? ON_ITS_CARD);
  const comma = sent.kind === "result" || (sent.kind === "strokes" && sent.changed.length > 0) ? "," : "";
  if (was) return ` sent ${what}${comma}${FOR}${paired(was)}, after the ${word} ${AGAIN_AS} ${paired(input.now)}. ${notSaved}`;
  return ` sent ${what}, from a page opened before the ${word} ${AGAIN_AS} ${paired(input.now)}. The phone did not say which pair ${many ? "they were" : "it was"} for. ${notSaved}`;
}

function whatWasSent(sent: SentPress, sides: PairNames): string {
  if (sent.kind === "result") return `a result, ${resultSaid(sent.winner, sent.margin, sides)}`;
  if (sent.kind === "concession" || sent.kind === "clear") return "a change";
  if (sent.changed.length === 0) return "a card with nothing on it";
  if (sent.kind === "holes") return sent.changed.map((h) => holeSaid(h, sides)).join(", ");
  const whose = sent.whose ? `${sent.whose}'s scores` : "scores for another player's card";
  return `${whose}, ${sent.changed.map(strokesSaid).join(", ")}`;
}

/** The pair a club's line says it was for ("zz-Ann v zz-Bea"), or null for a line that could not say. Reads what the function above writes. */
function pairOnTheLine(line: string): string | null {
  const after = line.lastIndexOf(", after the ");
  if (after < 0 || !line.includes(AGAIN_AS, after)) return null;
  const from = line.lastIndexOf(FOR, after);
  return from < 0 ? null : line.slice(from + FOR.length, after);
}

const ifItHadBegun = (pair: string, word: string): string => `If ${pair} had already begun, decide which match is the ${word}.`;

/** Said ONCE, on the draw's own place, under those lines (newest first here): the pair of the newest that names one, or null. */
export function decideWhichWords(newestFirst: readonly string[], word: string): string | null {
  for (const line of newestFirst) {
    const pair = pairOnTheLine(line);
    if (pair) return ifItHadBegun(pair, word);
  }
  return null;
}

/** The results file: a row whose match was drawn again while the file was being read. Never "import it again". */
export function fileRowNotTakenWords(input: { was: PairNames; now: PairNames }): string {
  return `The file's row for ${paired(input.was)} was not taken: that match was drawn again as ${paired(input.now)} while the file came in. Nothing was saved for either pair.`;
}

/** The results file: a file of cards made for the pair a match had before, loaded after it was drawn again. Neither card is taken. */
export function fileCardsNotTakenWords(input: { was: PairNames; now: PairNames; match: MatchCalled }): string {
  const was = paired(input.was);
  const now = paired(input.now);
  return [
    `The file's cards for ${was} were not taken: that match was drawn again as ${now}. Nothing was saved for either pair.`,
    ifItHadBegun(was, matchWord(input.match)),
    `Enter cards for ${now} at Score entry.`,
  ].join(" ");
}

/** The desk: typing this computer kept for a pair no longer in the match. Shown until the person says Got it. */
export function typedForAnOldPairWords(input: { was: PairNames | null; word: string; now: PairNames; held: readonly SentPress[] }): string {
  const { was } = input;
  const each = input.held.flatMap((sent) => {
    if (sent.kind === "result") return [`a final result, ${resultSaid(sent.winner, sent.margin, was ?? ON_ITS_CARD)}`];
    if ((sent.kind !== "holes" && sent.kind !== "strokes") || sent.changed.length === 0) return [];
    if (sent.kind === "holes") return [sent.changed.map((h) => holeSaid(h, was ?? ON_ITS_CARD)).join(", ")];
    return [`${was && sent.whose ? `${sent.whose}'s scores` : "scores"}, ${sent.changed.map(strokesSaid).join(", ")}`];
  });
  return [
    `Typing kept on this computer${was ? ` for ${paired(was)}` : ""} was not put back: the ${input.word} was drawn again and is now ${paired(input.now)}.`,
    ...(each.length ? [`It held ${each.join("; ")}.`] : []),
    "Nothing was saved.",
  ].join(" ");
}

/** A phone's card while a copy made for another pair is on its way to the club: read-only until the club answers. */
export function heldForTheClubWords(input: { kind: "holes" | "scores"; was: PairNames | null; word: string }): string {
  const whose = input.was ? ` for ${paired(input.was)},` : "";
  return `This phone holds ${input.kind} entered${whose} before the ${input.word} was drawn again. They are being sent to the club. This card opens as soon as the club answers.`;
}

/** A match that is not on the club's list any more, said to the player whose card was for it. */
export function noLongerListedWords(): string {
  return "This match is no longer on the club's list, so nothing was saved. Your card is still on this phone: show it to the club.";
}

/** A refusal no other try can change, and nothing of it is on the club's record: the phone keeps the card and stops sending it. */
export type StoppedKept = { ok: false; error: string; stopped: "kept"; /** The club's own instant, for "Not taken by the club at ...". */ at: string };

/** THE ONE MAKER of that answer. `now` is the club's server's: a phone's clock says when it heard, not when it was refused. */
export function stoppedKept(words: string, now: Date): StoppedKept {
  return { ok: false, error: words, stopped: "kept", at: now.toISOString() };
}

/** THE ONE MAKER of its opposite: refused, and every figure of it is on the club's record, so the phone may forget its copy. */
export function clubHasEveryFigure<R extends { ok: false; error: string }>(refusal: R): R & { forGood: true } {
  return { ...refusal, forGood: true };
}

/** A card the club did not take, as the phone wrote it down: what is said of it once its match cannot be looked up. */
export type KeptOnThePhone = {
  /** `card`: a stroke card of a round, for a player and not for a match. */
  kind: "holes" | "scores" | "result" | "card";
  /** The pair it was made for. Null: the copy did not say. */
  names: readonly [string, string] | null;
  matchWord: string | null;
  /** A stroke card: whose scores. */
  holder: string | null;
  /** What was in the queue, or pressed: read back from the device, so nothing in it is trusted. */
  copy: unknown;
  /** The number of the card's first hole: 10 on a back nine. */
  firstHole?: number;
  /** The round, by its label, for a card of a round. */
  round?: string;
};

/** That card in words, never as cells (cells invite a tap): whose match, and every hole, score or result it holds. */
export function keptCardWords(kept: KeptOnThePhone): { match: string; held: string } {
  if (kept.kind === "card") return { match: [kept.holder ?? "A player", kept.round].filter(Boolean).join(", "), held: heldInWords(kept, null) };
  const pair: PairNames | null = kept.names ? { a: kept.names[0], b: kept.names[1] } : null;
  const match = pair ? `${paired(pair)}${kept.matchWord ? `, ${kept.matchWord}` : ""}` : "A match on this phone";
  return { match, held: heldInWords(kept, pair) };
}

/**
 * WHERE A COPY STILL TO BE SENT STANDS, for a match its page does not draw: said under whose match it is.
 *   sending   on its way, or waiting for a signal
 *   shown     made at the round code and read at My match, which does not send it
 *   later     the club cannot take it yet, and `why` is the door's own sentence
 *   waits     the same, and that sentence says all of it: what it waits for, and where the scores are until then
 *   code      the round code on this phone has ended
 */
export type NotSentYet = { is: "sending" | "shown" | "code" } | { is: "later" | "waits"; why: string };

/** `holder` is said where the ball is not the reader's own: null, or none, says whose match and no more. */
export function notSentYetWords(kept: Pick<KeptOnThePhone, "kind" | "names" | "holder">, now: NotSentYet): string {
  const what = kept.kind === "holes" ? "holes" : "scores";
  if (now.is === "waits") return now.why;
  if (now.is === "later") {
    const why = now.why.trim();
    return `The club cannot take these ${what} yet: ${why && !/[.!?]$/.test(why) ? `${why}.` : why} They are kept on this phone and sent again each time this page is opened.`;
  }
  if (now.is === "code") return `The round code on this phone has ended, so these ${what} cannot be sent. Enter the round code again and they are sent.`;
  if (kept.kind === "card") {
    return `This phone holds scores entered for ${kept.holder ? `${kept.holder}, who` : "a player who"} is not on your card page now. The club does not have them yet. They are being sent to the club.`;
  }
  const match = kept.names ? paired({ a: kept.names[0], b: kept.names[1] }) : "a match that is no longer on this page";
  return [
    `This phone holds ${what} entered${now.is === "shown" ? " at the round code" : ""} for ${kept.holder ? `${kept.holder} in ` : ""}${match}.`,
    "The club does not have them yet.",
    now.is === "shown" ? "Open the round code on this phone to send them." : "They are being sent to the club.",
  ].join(" ");
}

/**
 * The club TOOK that copy after all: which holes, and whose match. `whose` card of strokes it was: at the round code nobody is "you",
 * and a card of a round is its player's, by name.
 */
export function savedAfterAllWords(kept: KeptOnThePhone, whose: string): string {
  const { cells, read } = cellsHeld(kept);
  const differs = cells.flatMap((c, i) => ((c ?? null) !== (read[i] ?? null) ? [i] : []));
  const holes = (differs.length > 0 ? differs : cells.flatMap((c, i) => ((c ?? null) !== null ? [i] : []))).map((i) => holeNumber(i, kept.firstHole ?? 1));
  const listed = `${holes.length === 1 ? "hole" : "holes"} ${holesListed(holes)}`;
  const what = holes.length === 0 ? "this card" : kept.kind !== "holes" ? `${whose} ${holes.length === 1 ? "score" : "scores"} for ${listed}` : listed;
  return `The club saved ${what}${kept.names ? `${FOR}${paired({ a: kept.names[0], b: kept.names[1] })}` : ""}.`;
}

/** Who won, read off the device: a side, a half, or nothing it can say. */
const wonOf = (v: unknown): HoleWon | null => (v === "A" || v === "B" || v === "H" ? v : null);

/** The holes a copy holds and what they were read from. Tapped over a Final result the card was blank: what it read is the result, and no hole of it was cleared here. */
function cellsHeld({ copy }: Pick<KeptOnThePhone, "copy">): { cells: unknown[]; read: unknown[] } {
  // A copy from before a card travelled with its read is the bare list of its holes.
  if (Array.isArray(copy)) return { cells: copy as unknown[], read: [] };
  const { strokes, read, over } = (copy && typeof copy === "object" ? copy : {}) as { strokes?: unknown; read?: unknown; over?: unknown };
  return { cells: Array.isArray(strokes) ? (strokes as unknown[]) : [], read: Array.isArray(read) && over !== true ? (read as unknown[]) : [] };
}

function heldInWords(kept: KeptOnThePhone, pair: PairNames | null): string {
  const of = (kept.copy && typeof kept.copy === "object" ? kept.copy : {}) as Record<string, unknown>;
  const sentence = (said: string): string => (said ? `${said.charAt(0).toUpperCase()}${said.slice(1)}.` : "");
  if (kept.kind === "result") {
    const winner = wonOf(of.winner);
    return winner ? sentence(`result: ${resultSaid(winner, typeof of.margin === "string" ? of.margin : "", pair ?? ON_ITS_CARD)}`) : "";
  }
  const { cells, read } = cellsHeld(kept);
  // Every hole it holds, not only the ones it changed: this is said where the club has no such match to hold the rest.
  const holes = Array.from({ length: Math.max(cells.length, read.length) }, (_, i) => i).filter((i) => (cells[i] ?? null) !== null || (read[i] ?? null) !== null);
  const at = (i: number): number => holeNumber(i, kept.firstHole ?? 1);
  if (kept.kind === "card") {
    const pressed = lastPresses((of as { from?: unknown }).from, cells.length);
    const sent = holesOfACopy({ cells: cells.map((v) => answerOf(v as KeptHole)), read: read.map((v) => answerOf(v as KeptHole)), pressed });
    return sent.length ? `Scores, ${sent.map(({ index, cell }) => strokesSaid({ hole: at(index), strokes: cell })).join(", ")}.` : "";
  }
  if (kept.kind === "holes") {
    return sentence(holes.map((i) => holeSaid({ hole: at(i), won: wonOf(cells[i]) }, pair ?? ON_ITS_CARD)).join(", "));
  }
  const strokes = (v: unknown): CardCell => (typeof v === "number" || v === "P" ? v : null);
  const said = holes.map((i) => strokesSaid({ hole: at(i), strokes: strokes(cells[i]) }));
  return said.length ? `${pair && kept.holder ? `${kept.holder}'s scores` : "Scores"}, ${said.join(", ")}.` : "";
}

/* ── SCORES A PHONE SENDS FOR A PLAYER ITS KEEPER WAS ONCE DRAWN WITH (Golf Product Lead, 23 Dec 2026) ──────────────────
 *
 * Moved, withdrawn, disqualified, or the card approved since: they are not that phone's to put on a card. The club takes the
 * FIGURES, on its record, and a person puts them on. Every sentence of it is here, and what is read back off the line is read
 * by `readBack`, beside the one that writes it.
 */

/** Why they were not taken. `sender gone`: the one who kept them has left the field. */
export type NotTakenWhy =
  | { is: "another group"; group: string }
  | { is: "no group" }
  | { is: "withdrawn" }
  | { is: "disqualified" }
  | { is: "approved" }
  | { is: "sender gone"; how: "withdrawn" | "disqualified" };

/** One hole of them: its number, what was sent (oldest first, where two sends differ) and what the card has. Null sent: cleared by a press. */
export type HoleNotTaken = { hole: number; sent: CardCell | readonly CardCell[]; card: CardCell };

/**
 * THE HOLES A STROKE COPY HOLDS, as its keeper left them. `pressed`: the number of each hole's last press, where the copy says it
 * (`SaveFrom`): those holes and no others, and one of them with no score was cleared. Without it, the holes with a score that is not
 * just the one the page had read. A blank is then left out: cleared or never entered, nobody can say.
 */
export function holesOfACopy(copy: { cells: readonly CardCell[]; read: readonly CardCell[]; pressed: readonly (number | null)[] | null }): { index: number; cell: CardCell }[] {
  const { cells, read, pressed } = copy;
  return cells.flatMap((cell, index) => ((pressed ? (pressed[index] ?? null) !== null : cell !== null && cell !== (read[index] ?? null)) ? [{ index, cell }] : []));
}

const PUT_BACK = "Nothing to do unless";
const theirs = (name: string): string => `${name}'s`;

/** What the notice says under a player's last line, once. `one`: one hole of them. */
function notTakenTail(kind: "enter" | "put back" | "reopen", player: string, one: boolean): string {
  if (kind === "put back") return `${PUT_BACK} ${player} is put back.`;
  if (kind === "reopen") return `If the card is wrong, reopen it and enter ${one ? "it" : "them"}.`;
  return `If ${player} played ${one ? "that hole, enter it" : "those holes, enter them"} on ${theirs(player)} card.`;
}

/** The three sentences: the phone's, the club's line, and what the notice says under it. `own`: the player's own phone, and the first of them is said to them. */
export function scoresNotTakenWords(input: { sender: string; player: string; own?: boolean; why: NotTakenWhy; holes: readonly HoleNotTaken[] }): { phone: string; club: string; tail: string } {
  const { sender, player, own, why, holes } = input;
  const one = holes.length === 1;
  const numbers = holes.map((h) => h.hole);
  const youHaveGone = "You are not in this round now";
  const [phoneWhy, clubWhy] = ((): [string, string] => {
    switch (why.is) {
      case "another group":
        return [`${player} is in another group now`, `${player} is in ${why.group} now, not ${theirs(sender)} group.`];
      case "no group":
        return [`${player} is not in your group now`, `${player} is not in a group on the tee sheet.`];
      case "withdrawn":
      case "disqualified":
        return [own ? youHaveGone : `${player} is not in this round now`, `${player} is ${why.is}.`];
      case "approved":
        return [`${theirs(player)} card is approved`, `${theirs(player)} card is approved.`];
      case "sender gone":
        return [youHaveGone, `${sender} is ${why.how} and does not keep score now.`];
    }
  })();
  const sent = holes.map((h) => `hole ${h.hole}: ${(Array.isArray(h.sent) ? (h.sent as readonly CardCell[]) : [h.sent as CardCell]).map((cell) => scoreSaid(cell, "cleared")).join(", then ")}`).join(", ");
  const has = holes.map((h) => `hole ${h.hole}: ${scoreSaid(h.card, "blank")}`).join(", ");
  return {
    phone: `${phoneWhy}, so ${one ? "hole" : "holes"} ${holesListed(numbers)} ${wasOrWere(holes.length)} not saved on ${own ? "your" : why.is === "sender gone" ? theirs(player) : "their"} card. The club has been told the scores.`,
    club: `${theirs(sender)} phone sent ${own ? `${theirs(player)} scores` : `scores for ${player}`}, ${sent}. ${one ? "It was" : "They were"} not saved: ${clubWhy} ${theirs(player)} card has ${has}.`,
    tail: notTakenTail(why.is === "withdrawn" || why.is === "disqualified" ? "put back" : why.is === "approved" ? "reopen" : "enter", player, one),
  };
}

/** The sheet is only hidden: nothing is told, and nothing goes. */
export const sheetHiddenWords = (player: string): string =>
  `The club has hidden the tee sheet for this round, so ${theirs(player)} scores cannot be sent yet. They are kept on this phone and will be sent when the tee sheet is shown again.`;

const SAID_CELL = "(?:picked up|cleared|\\d+)";
/** What follows the player's name: the holes sent, whole and at once, and then the reason and the card. */
const HOLES_SENT = new RegExp(`^(hole \\d+: ${SAID_CELL}(?:, (?:then|hole \\d+:) ${SAID_CELL})*)\\. (?:They were|It was) not saved: ([^]*)$`);
/** And what ends the line, after "card has": the same holes, as the card has them. */
const CARD_HAS = /^hole \d+: (?:picked up|blank|\d+)(?:, hole \d+: (?:picked up|blank|\d+))*\.$/;

/**
 * ONE OF THE CLUB'S OWN LINES, TAKEN APART: whose card it is, by the name it was written with, the holes sent, and the reason. A person
 * may be called anything, the line's own words included, so nothing is looked for in the middle of it. `sender`: the name it was
 * written with (it is on the line's row). It gives the start, and what is left is a player's name only where the holes stand right after
 * it and the same name stands again before what the card has. Null: not one of these.
 */
function readBack(line: string, sender: string): { player: string; holes: string; why: string } | null {
  const opening = `${theirs(sender)} phone sent `;
  if (!line.startsWith(opening)) return null;
  const said = line.slice(opening.length);
  const by = (player: string, from: number): { player: string; holes: string; why: string } | null => {
    const [, holes, rest] = HOLES_SENT.exec(said.slice(from)) ?? [];
    if (holes === undefined || rest === undefined) return null;
    const ends = ` ${theirs(player)} card has `;
    const at = rest.lastIndexOf(ends);
    return at >= 0 && CARD_HAS.test(rest.slice(at + ends.length)) ? { player, holes, why: rest.slice(0, at) } : null;
  };
  const ownScores = `${theirs(sender)} scores, `;
  const own = said.startsWith(ownScores) ? by(sender, ownScores.length) : null;
  if (own) return own;
  const scoresFor = "scores for ";
  if (!said.startsWith(scoresFor)) return null;
  // The longest name that fits.
  for (let at = said.lastIndexOf(", hole "); at > scoresFor.length; at = said.lastIndexOf(", hole ", at - 1)) {
    const found = by(said.slice(scoresFor.length, at), at + 2);
    if (found) return found;
  }
  return null;
}

/** What one of the club's own lines holds, read back off it: each hole and every figure sent for it, oldest first. */
export function sentOnTheLine(line: string, sender: string): Map<number, CardCell[]> {
  const holes = readBack(line, sender)?.holes ?? "";
  const cell = (said: string): CardCell => (said === "picked up" ? "P" : said === "cleared" ? null : Number(said));
  return new Map(
    [...holes.matchAll(new RegExp(`hole (\\d+): (${SAID_CELL}(?:, then ${SAID_CELL})*)`, "g"))].map(([, hole, said]): [number, CardCell[]] => [Number(hole), said.split(", then ").map(cell)]),
  );
}

/** That line with another send ADDED: nothing sent before goes from it. A figure sent again is not said twice, and the newest stands last. */
export function withTheNewSend(had: ReadonlyMap<number, readonly CardCell[]>, sent: readonly { hole: number; cell: CardCell }[]): Map<number, CardCell[]> {
  const now = new Map([...had].map(([hole, cells]): [number, CardCell[]] => [hole, [...cells]]));
  for (const { hole, cell } of sent) now.set(hole, [...(now.get(hole) ?? []).filter((was) => was !== cell), cell]);
  return new Map([...now].sort(([a], [b]) => a - b));
}

/**
 * What a line says is to be done about it, for the notice: the sentence, and whether the card is one to open. Its reason is compared
 * whole with the ones that ask for something else. `player`: the name they have now.
 */
export function toDoAbout(line: string, sender: string, player: string): { tail: string; opens: boolean } {
  const said = readBack(line, sender);
  const isWhy = (...whys: string[]): boolean => !!said && whys.includes(said.why);
  const was = said?.player ?? player;
  const kind = isWhy(`${was} is withdrawn.`, `${was} is disqualified.`) ? "put back" : isWhy(`${theirs(was)} card is approved.`) ? "reopen" : "enter";
  return { tail: notTakenTail(kind, player, sentOnTheLine(line, sender).size === 1), opens: kind !== "put back" };
}

/** The match as it is now, for the one press beside the words ("Open zz-Cat v zz-Ann"): said here, joined nowhere else. */
export function matchAsItIs(now: PairNames): string {
  return paired(now);
}

/** What a refusal says, in words, naming each hole and both numbers (or "picked up"). `firstHole` is 10 on a back nine. */
export function cardConflictWords(conflicts: readonly HoleConflict[], firstHole = 1): string {
  const part = (c: HoleConflict) =>
    `hole ${holeNumber(c.index, firstHole)} is now ${holeWords(c.theirs)}, you have ${holeWords(c.mine)}`;
  return `This card was changed elsewhere since you opened it (${conflicts.map(part).join("; ")}). Nothing was overwritten.`;
}

/**
 * AFTER A SAVE: what the screen holds now. The holes the person has not touched
 * since the save was sent take the server's value (a phone's hole 5 appears);
 * a hole they have typed since keeps what they typed, and goes with the next save.
 * Compared on what is SAID of the hole (`sameAnswer`): a 7 holed and a pick-up at 7 differ. Where the server only
 * repeats the figure with nothing said of it, what this screen says of the hole stands.
 */
export function adoptStored<C extends AnyHole>(
  current: readonly C[],
  sent: readonly C[],
  stored: readonly C[],
): (C | null)[] {
  const size = Math.max(current.length, stored.length);
  return Array.from({ length: size }, (_, i) => {
    const here = current[i] ?? null;
    const there = stored[i] ?? null;
    if (!sameHole(here, sent[i])) return here;
    return typeof there === "number" && there === figureOf(here as CardHole) ? here : there;
  });
}

/**
 * TWO PEOPLE PUT DIFFERENT SCORES ON ONE HOLE: the two cards put in front of the person (`CardConflict`), 12 Dec 2026.
 *
 * They differ ONLY on the holes both changed. A hole only the club changed takes the club's on both, and a hole only this
 * screen changed keeps its score on both, so neither answer loses a score nobody disputes: "Keep mine" used to send the
 * whole screen, blank where a phone had since saved a hole, and "Use theirs" used to drop every hole typed here.
 *
 * Whichever is chosen, the screen has now read `stored`. Null: no hole was changed by both, so there is nothing to ask.
 */
export function twoAnswers<C extends AnyHole>(input: {
  shown: readonly C[];
  /** The card this screen had read. */
  base: readonly C[];
  stored: readonly C[];
  /**
   * The holes the club itself says are in dispute, by index (`OrderAnswer`): asked about wherever the two differ. One that was
   * changed and put back reads just as this screen had it, so nothing here can tell, and it was sent and refused for ever.
   */
  disputed?: readonly number[];
}): { mine: (C | null)[]; theirs: (C | null)[] } | null {
  const { shown, base, stored, disputed } = input;
  const adopted = adoptStored<C>(shown, base, stored).map((mine, i) => (disputed?.includes(i) ? (shown[i] ?? null) : mine));
  const both = adopted.map((mine, i) => !sameHole(mine, stored[i]) && (!sameHole(stored[i], base[i]) || disputed?.includes(i) === true));
  if (!both.some(Boolean)) return null;
  return { mine: adopted, theirs: adopted.map((mine, i) => (both[i] ? (stored[i] ?? null) : mine)) };
}

/**
 * A question still open, with this phone's figures as they are NOW on the holes it asks about: one scored again under it
 * is what Keep mine sends, so it is what is shown. Null: nothing asked about differs any more.
 */
export function askedNow<C extends AnyHole>(question: { mine: readonly C[]; theirs: readonly C[] }, shown: readonly C[]): { mine: C[]; theirs: C[] } | null {
  const mine = question.mine.map((was, i) => (sameHole(was, question.theirs[i]) ? was : shown[i]));
  return mine.some((m, i) => !sameHole(m, question.theirs[i])) ? { mine, theirs: [...question.theirs] } : null;
}

/** The holes those two answers differ on: what was asked, and what a press on Keep mine says again. */
export const askedAbout = <C extends AnyHole>(question: { mine: readonly (C | null)[]; theirs: readonly (C | null)[] }): number[] =>
  question.mine.flatMap((mine, i) => (sameHole(mine, question.theirs[i]) ? [] : [i]));

/** A hole whose last press here is an older one than what the club holds (`notIn`, `domain/save-order.ts`): what was pressed, and what stands. */
export type SaidOver = { index: number; mine: AnyHole | null; now: AnyHole | null };

/**
 * THAT PRESS IS NOT ON THE CARD, SAID (Golf Product Lead, 22 Dec 2026). `sides`: the two sides of a match kept by tapping, whose
 * holes are won; without them the holes are scores. One hole is a sentence for the card; two or more are one for its status line.
 */
export function changedElsewhereWords(over: readonly SaidOver[], firstHole = 1, sides: PairNames | null = null): string {
  const at = (h: SaidOver): number => holeNumber(h.index, firstHole);
  const won = (v: AnyHole | null): string | null => (!isWon(v ?? undefined) ? null : v === "H" ? "halved" : `won by ${v === "A" ? sides?.a : sides?.b}`);
  const stands = (v: AnyHole | null): string => won(v) ?? holeWords((v ?? undefined) as KeptHole | "P" | undefined);
  const is = (h: SaidOver): string => {
    const words = stands(h.now);
    return words === "blank" ? `has no ${sides ? "result" : "score"}` : `is ${words}`;
  };
  if (over.length === 0) return "";
  if (over.length > 1) {
    const each = over.map((h) => `hole ${at(h)} ${is(h)} (yours ${stands(h.mine)})`).join(", ");
    return `Holes ${holesListed(over.map(at))} were changed at the club or on another phone: ${each}. If yours are right, ${sides ? "tap" : "enter"} them again.`;
  }
  const [one] = over;
  const mine = stands(one.mine);
  const yours =
    mine === "blank"
      ? "Your blank is not on the card. If that is right, clear it again."
      : won(one.mine) !== null
        ? `Your "${mine}" is not on the card. If that is right, tap it again.`
        : mine === "picked up"
          ? "Your pick-up is not on the card. If that is right, enter it again."
          : `Your ${mine} is not on the card. If ${mine} is right, enter it again.`;
  return `Hole ${at(one)} ${is(one)}, changed at the club or on another phone. ${yours}`;
}

/** The card's status line once its save is in: the club took it, and these holes stand as somebody else has them. */
export function savedButChangedWords(over: readonly SaidOver[], firstHole = 1, sides: PairNames | null = null): string {
  if (over.length === 0) return "";
  return over.length > 1 ? changedElsewhereWords(over, firstHole, sides) : `Saved. Hole ${holeNumber(over[0].index, firstHole)} was changed at the club or on another phone.`;
}

export type TakenIn<C extends KeptHole = KeptHole> = {
  /** The card the screen holds now. Where it differs from the club's, it is this phone's and still to be sent. */
  card: (C | null)[];
  /** Holes whose score on the screen is now another one: each is said. `ours`: this phone sent it, from a page since left. */
  changed: { index: number; now: KeptHole; had: KeptHole; both: boolean; ours?: boolean }[];
  /** Of those, the holes BOTH changed. The club's figure is on `card`; the person may still ask for theirs. */
  both: number[];
};

/**
 * HOW A PHONE TAKES IN WHAT THE CLUB HOLDS (11 Dec 2026): the one rule, for a partner's card, a player's own, a retry,
 * and a copy found on the phone.
 *
 * `base` is the card `shown` was built on. A hole only the club changed takes the club's figure, a hole only this phone
 * changed keeps it (`adoptStored`), and where both did the CLUB'S STANDS and is named in `both`: this phone's figure was
 * pressed by somebody who had not seen the other one.
 *
 * Whoever calls this moves what the phone has READ on to `stored` in the same breath as the screen takes `card`.
 * Moving the read alone is the fault this was written for: the old figure still on the screen then looks like a change,
 * and the next save puts it back over the committee's.
 *
 * `disputed`: the holes the club itself says are in dispute, by index, as `twoAnswers` is told them. Both changed those, however
 * the figures look: one given a score and cleared again since reads just as this phone had it.
 */
type Takes<C extends KeptHole> = { shown: readonly (C | null)[]; base: readonly (C | null)[]; stored: readonly (C | null)[]; disputed?: readonly number[] };
/** A card that holds figures and nothing else (the console's side cards) gets figures back. */
export function takeInStored(input: Takes<number>): TakenIn<number>;
export function takeInStored(input: Takes<KeptHole>): TakenIn;
export function takeInStored(input: Takes<KeptHole>): TakenIn {
  const { shown, base, stored, disputed } = input;
  const adopted = adoptStored<KeptHole>(shown, base, stored).map((mine, i) => (disputed?.includes(i) ? (shown[i] ?? null) : mine));
  const both = adopted.flatMap((mine, i) => {
    const club = stored[i] ?? null;
    return !sameAnswer(mine, club) && (!sameAnswer(club, base[i]) || disputed?.includes(i) === true) ? [i] : [];
  });
  const card = adopted.map((mine, i) => (both.includes(i) ? (stored[i] ?? null) : mine));
  const changed = card.flatMap((now, i) => {
    const had = shown[i] ?? null;
    return sameAnswer(now, had) ? [] : [{ index: i, now, had, both: both.includes(i) }];
  });
  return { card, changed, both };
}

/**
 * What `takeInStored` changed, said at the card: each hole, its figure now, and the one this phone had where both changed it.
 * A score this phone sent itself, just before the page was loaded again, is nobody else's change and is not called one.
 */
export function takenInWords(whose: string, changed: TakenIn["changed"], firstHole = 1, then = "Check it."): string {
  const said = (holes: TakenIn["changed"], why: string): string[] => {
    if (holes.length === 0) return [];
    const each = holes
      .map((c) => `hole ${holeNumber(c.index, firstHole)} is now ${holeWords(c.now)}${c.both ? `, you had ${holeWords(c.had)}` : ""}`)
      .join("; ");
    return [`${whose} card ${why}. ${each.charAt(0).toUpperCase()}${each.slice(1)}.`];
  };
  const parts = [
    ...said(changed.filter((c) => c.ours), "now has what this phone sent before the page was loaded again"),
    ...said(changed.filter((c) => !c.ours), "was changed at the club or on another phone"),
  ];
  return parts.length ? [...parts, then].join(" ") : "";
}
