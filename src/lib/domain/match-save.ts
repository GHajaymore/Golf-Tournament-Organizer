import { sameHole, takeInStored } from "@/lib/domain/card-write";
import { cardAnswered, cardSent, cardToSend, clubAgreed, type Unheard } from "@/lib/domain/club-card";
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

/**
 * What the club last said it holds, and the saves it has not answered: it may hold any of those. They are named to the club whole,
 * as the cards a save may have started from, and only so many of them fit. `unheard` is the same by hole (`ClubCard`), and none
 * of it is cut: after 25 tries with no signal, the one value a hole was put back from still counts.
 */
export interface AtTheClub {
  held: MatchCard;
  unanswered: readonly SentMatch[];
  unheard: Unheard<HoleResult>;
}
/** A card as `useKeptTyping` compares it: what is on the screen, and what it was read as. */
type Compared = { now: KeptCell[]; read: KeptCell[] };

const NOTHING_KEPT: Compared = { now: [], read: [] };
const differs = (c: Compared) => notAtTheClub(c.now, c.read).length > 0;
const asMatch = ({ card, result }: MatchCard): MatchCard => ({ card, result });

/** A save that may have changed every hole of its card: a match, which the club takes whole, or a Clear. `other` is any score at all. */
const wholeCard = <C extends KeptCell>(unheard: Unheard<C>, card: readonly (C | null)[], n: number, other: C): Unheard<C> =>
  cardSent<C>({ read: [], unheard }, { sent: card, read: card.map((h) => (h === null ? other : null)), n }).unheard;
/** These saves of the match by hole, as the club may hold them. */
const matchesUnheard = (sent: readonly SentMatch[]): Unheard<HoleResult> =>
  sent.reduce<Unheard<HoleResult>>((unheard, { card, seq }) => wholeCard<HoleResult>(unheard, card, seq, "H"), new Map());

/** What the club holds once a save is answered. Taken, it stands for every save before it; refused, nothing has changed. */
export function clubAfter({ held, unanswered, unheard, sent, answer }: AtTheClub & { sent: SentMatch; answer: SaveAnswer }): { held: MatchCard; unanswered: SentMatch[]; unheard: Unheard<HoleResult> } {
  if (answer === "saved") {
    const left = cardAnswered<HoleResult>({ read: [], unheard }, sent.seq, { is: "taken", stored: sent.card }).unheard;
    return { held: asMatch(sent), unanswered: unanswered.filter((u) => u.seq > sent.seq), unheard: left };
  }
  if (answer === "refused") return { held, unanswered: [...unanswered], unheard };
  // Room for the card the club holds and the card before the next tap.
  return { held, unanswered: [...unanswered, sent].slice(-(MAX_STARTING_CARDS - 2)), unheard: wholeCard<HoleResult>(unheard, sent.card, sent.seq, "H") };
}

/** The holes tapped, beside what the club holds or may hold. A result it holds is no card: each hole tapped over one is new. */
function holesWaiting(now: HoleResult[], { held, unanswered, unheard }: AtTheClub): Compared {
  const club: HoleResult[] = held.result ? [] : held.card;
  const reads: KeptCell[][] = [
    readInDoubt<HoleResult>(now, club, matchesUnheard(unanswered.filter((u) => u.result === null))),
    readInDoubt<HoleResult>(now, club, unheard),
    readInDoubt<HoleResult>(now, held.card, unheard),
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
export function whatIsWaiting({ shown, held, unanswered, unheard, strokesWaiting }: AtTheClub & { shown: OnScreen; strokesWaiting: boolean }): {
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
    holes = holesWaiting(shown.card, { held, unanswered, unheard });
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
}): { shown: OnScreen; held: MatchCard; unanswered: SentMatch[]; unheard: Unheard<HoleResult>; waiting: boolean; again: MatchCard | null; words: SaveWords } {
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

/* ── One match on the screen, and everything that can happen to it ─────────────────────────────────────────────────── */

type Strokes = (number | null)[];
/** Which of the two players' cards. */
export type Slot = "A" | "B";
export const SLOTS: readonly Slot[] = ["A", "B"];

/**
 * One side's strokes: on the screen; as this screen has read them; as the club last SAID it held them, which `read` is not where a
 * stroke typed since keeps what it was typed over (`clubAgreed`); and the cards sent with the answer lost. Those are kept
 * whole for what this screen has had on a hole (`ownDoing`), and by hole, only where a save changed one, for what may be there now.
 */
interface SideNow {
  readonly now: Strokes;
  readonly read: Strokes;
  readonly said: Strokes;
  readonly unanswered: readonly Strokes[];
  readonly unheard: Unheard<number>;
  /** The card on its way to the club, from the moment it goes until it is answered: it may land after the page is left. */
  readonly out: { readonly sent: Strokes; readonly read: Strokes } | null;
}
/** What a stroke or a hole went over, with the two sides' cards as they were, until the club has taken something in its place (`since`: saves sent after it). */
interface Covered extends OnScreen {
  readonly A: Strokes;
  readonly B: Strokes;
  readonly since: number;
}
/** A save of the match still out, and the screen as it was at its press. */
interface Out {
  readonly sent: SentMatch;
  readonly press: MatchPress;
  readonly before: OnScreen;
}

/**
 * ONE MATCH ON SCORE ENTRY: what is shown, what the club holds or may hold, what is waiting, what is out (19 Dec 2026).
 *
 * Five reviews each found one more place that changed some of this by itself: a Clear answered over strokes typed since, a
 * refused stroke that let "Save them now" put a waiting result over a match entered on another phone. So nothing on the
 * screen writes any part of it. A place says what HAPPENED, and `nextMatch` gives the next state, whole.
 */
export interface MatchNow extends AtTheClub {
  readonly shown: OnScreen;
  readonly held: MatchCard;
  readonly sides: Readonly<Record<Slot, SideNow>>;
  readonly covered: Covered | null;
  /** The last number given to a save, and to the last thing a person entered: an answer to an older one puts nothing back. */
  readonly seq: number;
  readonly entered: number;
  readonly out: readonly Out[];
  /** The club holds a match made by strokes nobody here had entered or been shown. It is never named as one this screen started from. */
  readonly unseen: boolean;
  /** Clear, or a change of where it was played, is out: both replace all of this, so nothing is entered until the answer. */
  readonly shut: boolean;
}

export type MatchEvent =
  | { is: "tap"; hole: number; value: "A" | "B" | "H" }
  | { is: "result"; match: MatchCard }
  | { is: "strokes"; slot: Slot; card: Strokes }
  /** What is waiting of the match, sent again: by the button, or after a side's card the club worked it away with. */
  | { is: "again" }
  /** `takenOff`: refused, because the club's match is blank now: the result sent back was cleared there. */
  | { is: "answered"; seq: number; answer: SaveAnswer; takenOff?: boolean }
  /** One side's card goes, and then one of four answers: taken; refused, with the club's card; refused in words, nothing stored; or none came. */
  | { is: "side-sent"; slot: Slot; sent: Strokes; read: Strokes }
  | { is: "side-taken"; slot: Slot; sent: Strokes }
  | { is: "side-refused"; slot: Slot; sent: Strokes; read: Strokes; theirs: Strokes }
  | { is: "side-turned-away"; slot: Slot }
  | { is: "side-lost"; slot: Slot; sent: Strokes }
  | { is: "shut" }
  | { is: "cleared"; answer: SaveAnswer }
  /** Where it was played was answered. `reworked`: the match worked again from its stored cards, where that changed it. */
  | { is: "moved"; reworked: HoleResult[] | null }
  /** What this device kept, put back when the page is opened again. */
  | { is: "kept-side"; slot: Slot; now: Strokes; read: Strokes; unheard: Unheard<number> | null }
  | { is: "kept-match"; match: MatchCard };

export interface MatchStep {
  next: MatchNow;
  /** The save to send, with the cards it may have started from. */
  send: { match: SentMatch; press: MatchPress; from: HoleResult[][] } | null;
  /** What a person had entered and this has taken off the screen without it being at the club: to be said. */
  gone: { match: OnScreen; why: "elsewhere" | "moved" } | null;
  /** Nothing was done: the match is shut (`MatchNow.shut`). */
  refused: boolean;
}
/** The match two cards make, by the round's strokes. */
export type Works = (a: Strokes, b: Strokes) => HoleResult[];

const blank = (card: readonly unknown[]) => card.every((h) => h === null);
/** Entered by hand, rather than worked out from the two cards. */
const byHand = (shown: OnScreen) => shown.tapped || shown.result !== null;
const onScreen = ({ card, result, tapped }: OnScreen): OnScreen => ({ card, result, tapped });

/** The match as the page was served it. Holes the two cards cannot have made were tapped, and stay by hand. */
export function matchAtStart({ holes, result, A, B }: { holes: HoleResult[]; result: TypedResult | null; A: Strokes; B: Strokes }): MatchNow {
  const side = (card: Strokes): SideNow => ({ now: card, read: card, said: card, unanswered: [], unheard: new Map(), out: null });
  const tapped = result === null && holes.some((h, i) => h !== null && ((A[i] ?? null) === null || (B[i] ?? null) === null));
  return {
    shown: { card: holes, result, tapped }, held: { card: holes, result }, unanswered: [], unheard: new Map(),
    sides: { A: side(A), B: side(B) }, covered: null, seq: 0, entered: 0, out: [], unseen: false, shut: false,
  };
}

/** One side's card to send: as it is now, and what it names as read, which is the club's card or, where an answer was lost, what it may be. */
export function sideToSend(now: MatchNow, slot: Slot): { card: Strokes; read: Strokes; waits: boolean } {
  const side = now.sides[slot];
  const { read, waits } = cardToSend<number>(side.now, side);
  return { card: side.now, read, waits: waits.length > 0 };
}
/**
 * One side's card for this device's own copy (`useKeptTyping`): with every score sent and not heard about, the save that is still
 * `out` included. The page may be left before it is answered, and it may land after that.
 */
export function sideToKeep(now: MatchNow, slot: Slot): { now: Strokes; read: Strokes; unheard: Unheard<number> } {
  const side = now.sides[slot];
  return { now: side.now, read: side.read, unheard: (side.out ? cardSent<number>(side, { ...side.out, n: now.seq }) : side).unheard };
}
/** Those scores as cards, as `SideNow.unanswered` has them: the first sent for each hole, then the second, and so on. */
const cardsUnheard = (unheard: Unheard<number>, read: Strokes): Strokes[] => {
  const most = Math.max(0, ...[...unheard.values()].map((values) => values.length));
  const at = (nth: number) => read.map((was, hole) => {
    const values = unheard.get(hole);
    return values ? values[Math.min(nth, values.length - 1)].v : was;
  });
  return Array.from({ length: most }, (_, nth) => at(nth));
};
const sidesAsHeld = (now: MatchNow) => SLOTS.every((slot) => !sideToSend(now, slot).waits);

/** What of the match is waiting, and what goes again for it: the button, the device's copy and the next save all ask this. */
export const waitingNow = (now: MatchNow) => whatIsWaiting({ shown: now.shown, held: now.held, unanswered: now.unanswered, unheard: now.unheard, strokesWaiting: !sidesAsHeld(now) });

/** The match by hand with nothing of this side's left to send: a save of its card would only work that match away. */
export const standsOver = (now: MatchNow, slot: Slot) => byHand(now.shown) && !sideToSend(now, slot).waits;
/** A match by hand once both cards are at the club, which has just worked that match away: it goes again. */
export const goesAfterTheCards = (now: MatchNow) => byHand(now.shown) && sidesAsHeld(now);

/**
 * The cards a save may have STARTED FROM: the one the club last said it held, each whose answer was lost, and the one on the
 * screen before it, which the club has by the time this arrives (a page's saves go one at a time). Never one the club holds
 * and nobody here was shown: the save is then refused, and the person is told.
 */
function startingCards({ held, unanswered, shown, unseen }: MatchNow): HoleResult[][] {
  const seen = new Set<string>();
  return [...(unseen && !blank(held.card) ? [] : [held.card]), ...unanswered.map((u) => u.card), shown.card].filter((card) => {
    const key = JSON.stringify(card);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** What the two sides' cards leave: what a stroke went over, until one of them is the club's, or the match they make. */
function asTheSidesHaveIt({ sides, covered }: MatchNow, works: Works): OnScreen {
  if (covered && SLOTS.every((slot) => !strokeOver({ now: sides[slot].now, covered: covered[slot], held: sides[slot].read }))) return onScreen(covered);
  return { card: works(sides.A.now, sides.B.now), result: null, tapped: false };
}
/** Drawn again from the sides: the screen, unless it was entered by hand, and whatever a refused result would put back. */
function redraw(now: MatchNow, works: Works): MatchNow {
  const fromSides = asTheSidesHaveIt(now, works);
  return {
    ...now,
    shown: byHand(now.shown) ? now.shown : fromSides,
    out: now.out.map((o) => (byHand(o.before) ? o : { ...o, before: fromSides })),
  };
}
const cover = (now: MatchNow): MatchNow =>
  byHand(now.shown) ? { ...now, covered: { ...onScreen(now.shown), A: now.sides.A.now, B: now.sides.B.now, since: now.seq } } : now;

const quiet = (next: MatchNow): MatchStep => ({ next, send: null, gone: null, refused: false });

/** A save of the match: on the screen at once, and out until it is answered. */
function sent(now: MatchNow, { card, result }: MatchCard, press: MatchPress): MatchStep {
  const match: SentMatch = { card, result, tapped: true, seq: now.seq + 1 };
  return {
    ...quiet({ ...now, shown: onScreen(match), seq: match.seq, entered: match.seq, out: [...now.out, { sent: match, press, before: now.shown }] }),
    send: { match, press, from: startingCards(now) },
  };
}

/**
 * THE CLUB HOLDS A MATCH NOBODY HERE HAS SEEN, and something entered by hand is on the screen. It is not sent over that match:
 * the club's is shown, and what was entered is said. Not while a save is out, whose answer says which of them the club has;
 * and not while the club's cards make no match yet, when there is nothing to go over.
 */
function settled(now: MatchNow, works: Works, why: "elsewhere" | "moved" = "elsewhere"): MatchStep {
  if (!now.unseen || now.out.length > 0) return quiet(now);
  if (!byHand(now.shown) || sameMatch(now.shown, now.held)) return quiet({ ...now, unseen: false });
  if (blank(now.held.card)) return quiet(now);
  const card = why === "moved" || sidesAsHeld(now) ? now.held.card : works(now.sides.A.now, now.sides.B.now);
  return { ...quiet({ ...now, shown: { card, result: null, tapped: false }, covered: null, unseen: false }), gone: { match: now.shown, why } };
}

/** The match as the club works it out from the two cards it has now: whatever was sent of it before this is gone. */
const workedAtTheClub = (now: MatchNow, works: Works): MatchNow => ({
  ...now,
  held: { card: works(now.sides.A.read, now.sides.B.read), result: null },
  unanswered: [],
  unheard: new Map(),
});
const withSide = (now: MatchNow, slot: Slot, side: Partial<SideNow>): MatchNow => ({ ...now, sides: { ...now.sides, [slot]: { ...now.sides[slot], ...side } } });

/**
 * An answer to a save of the match (`afterMatchSave`), wherever it comes among what was entered since. `takenOff`: the club has
 * no match there now, so no hole sent before is waiting on an answer, and the cleared result is not offered to be sent again.
 */
function answered(now: MatchNow, { seq, answer, takenOff = false }: Extract<MatchEvent, { is: "answered" }>, works: Works): MatchStep {
  const mine = now.out.find((o) => o.sent.seq === seq);
  if (!mine) return quiet(now);
  const since = now.entered === seq ? null : now.shown;
  const later = now.unanswered.filter((u) => u.seq > seq);
  const inDoubt = takenOff ? { unanswered: later, unheard: matchesUnheard(later) } : {};
  const { shown, held, unanswered, unheard } = afterMatchSave({ ...now, ...inDoubt, ...mine, since, answer, strokesWaiting: !sidesAsHeld(now) });
  // A result refused is never what the next one puts back: the match under it is.
  const under = (before: OnScreen) => (answer === "refused" && mine.press === "result" && sameMatch(before, mine.sent) ? mine.before : before);
  const taken = answer === "saved";
  return settled(
    {
      ...now, held, unanswered, unheard, shown: onScreen(shown),
      out: now.out.filter((o) => o !== mine).map((o) => ({ ...o, before: under(o.before) })),
      covered: taken && now.covered && seq > now.covered.since ? null : now.covered,
      unseen: now.unseen && !taken,
    },
    works,
  );
}

/** Does the club's card have on this hole what this screen already had there: what it last heard, or what a save with its answer lost left? */
const ownDoing = ({ read, unanswered }: SideNow, theirs: Strokes, hole: number) => [read, ...unanswered].some((card) => sameHole(card[hole] ?? null, theirs[hole] ?? null));

/**
 * REFUSED FOR THIS SCREEN'S OWN EARLIER SAVES, AND NOTHING ELSE. A save names one card as read, and after a lost answer the club
 * may have another: 5 on the card, Clear with its answer lost, and 4 typed is refused because the 5 has gone. What the club has
 * was already on this screen, so there is nothing to ask: it goes again at the same press, naming the card that came with the
 * refusal.
 *
 * It can be another phone's: one that entered the SAME number cannot be told from this desk's own lost save. That number was on
 * this screen and was changed here on purpose, so it is changed at the club too. A number this screen never had is always asked about.
 */
export const refusedOverOurOwn = (now: MatchNow, slot: Slot, { sent, read, theirs }: { sent: Strokes; read: Strokes; theirs: Strokes }): boolean =>
  notAtTheClub(sent, read).every((i) => sameHole(sent[i], theirs[i]) || ownDoing(now.sides[slot], theirs, i));

/**
 * A side's card refused, with the club's. Strokes nobody here had sent are on it, or ones whose answer was lost.
 *
 * The refusal names the holes that were SENT. A stroke typed since stays where it was typed, against what it was typed over: its
 * own save is then refused if the club has another, and names it. Taken off with the rest, it went without a word. One typed over
 * this screen's own doing (`ownDoing`) stays as well: it is the latest anybody has entered there.
 *
 * This save is refused; an older one whose answer was lost may still land, and stays in doubt (`clubAgreed`).
 */
function sideRefused(now: MatchNow, { slot, sent, read, theirs }: Extract<MatchEvent, { is: "side-refused" }>, works: Works): MatchStep {
  const was = now.sides[slot];
  const { card } = takeInStored({ shown: was.now, base: read, stored: theirs });
  const typed = notAtTheClub(was.now, read);
  const later = notAtTheClub(was.now, sent);
  // Put back since to what was there before it, too: taken off while the save was out, it is to come off at the club.
  const own = [...typed, ...later].filter((i) => ownDoing(was, theirs, i));
  const since = later.filter((i) => typed.includes(i));
  const put = withSide(now, slot, {
    now: card.map((v, i) => (since.includes(i) || own.includes(i) ? (was.now[i] ?? null) : v)),
    read: theirs.map((v, i) => (since.includes(i) && !own.includes(i) ? (read[i] ?? null) : v)),
    unanswered: [],
    // Beside what the club last said, not `read`: that names a score of this desk's own where one is in doubt.
    unheard: clubAgreed<number>(was, theirs, was.read, was.said).unheard,
    said: theirs,
    out: null,
  });
  if (notAtTheClub(theirs, was.read).length === 0) return settled(redraw(put, works), works);
  const ours = was.unanswered.some((card) => notAtTheClub(theirs, card).length === 0);
  // Ours, it is a card the club had taken, heard of now: as when it is taken, only what it went over is in its place.
  const stays = ours && now.covered && !strokeOver({ now: theirs, covered: now.covered[slot], held: was.read });
  const next = redraw({ ...workedAtTheClub(put, works), covered: stays ? now.covered : null, unseen: now.unseen || !ours }, works);
  // What was under the strokes is at the club no more, and was not taken off by anybody here.
  const gone = !ours && now.covered && !byHand(next.shown) ? { match: onScreen(now.covered), why: "elsewhere" as const } : null;
  const step = settled(next, works);
  return { ...step, gone: step.gone ?? gone };
}

/**
 * Cleared: nothing is left of it. No answer: it may be, so what is on the screen waits, as the strokes or as the match.
 *
 * Clear empties BOTH cards at the club, whatever this screen has on them. It was counted only for a card with a stroke on the
 * screen, so a stroke taken off before it and typed again after it read as the club's own, and the club could have none.
 */
function cleared(now: MatchNow, answer: SaveAnswer, works: Works): MatchStep {
  if (answer === "refused") return settled(now, works);
  const none = now.held.card.map(() => null);
  if (answer === "saved") {
    const empty = matchAtStart({ holes: none, result: null, A: none, B: none });
    return quiet({ ...empty, seq: now.seq, entered: now.entered });
  }
  const seq = now.seq + 1;
  const club = clubAfter({ ...now, sent: { card: none, result: null, tapped: true, seq }, answer });
  const next = SLOTS.reduce<MatchNow>((n, slot) => withSide(n, slot, { unanswered: [...n.sides[slot].unanswered, none], unheard: wholeCard<number>(n.sides[slot].unheard, none, seq, 1) }), { ...now, ...club, seq });
  // With no stroke here, and none the club has or may have, the match is all there is to wait.
  const strokes = SLOTS.some((slot) => [now.sides[slot].now, now.sides[slot].read, ...now.sides[slot].unanswered].some((card) => !blank(card)));
  return settled(strokes ? next : { ...next, shown: { ...next.shown, tapped: true } }, works);
}

/** Where it was played changed. Worked again from the stored cards, it is a match nobody here has seen. */
function moved(now: MatchNow, reworked: HoleResult[] | null, works: Works): MatchStep {
  if (!reworked) return settled(now, works);
  const held: MatchCard = { card: reworked, result: null };
  const hand = byHand(now.shown);
  const next: MatchNow = { ...now, held, unanswered: [], unheard: new Map(), covered: null, unseen: now.unseen || (hand && !blank(reworked)) };
  if (hand) return settled(next, works, "moved");
  // What strokes were typed over was not at the club either, or the club would have left it as it was given.
  const gone = now.covered ? { match: onScreen(now.covered), why: "moved" as const } : null;
  return { ...settled({ ...next, shown: { ...held, tapped: false } }, works, "moved"), gone };
}

/**
 * THE ONE RULE FOR EVERYTHING THAT HAPPENS TO A MATCH: what the screen has after it, what is sent, and what has to be said.
 * `match-save.test.ts` runs every press against every answer, with another phone at the club, and holds the three promises:
 * a match or a card nobody here has seen is never replaced; nothing entered goes without being saved, waiting or said; and
 * nothing is shown as saved that is not.
 */
export function nextMatch(now: MatchNow, event: MatchEvent, works: Works): MatchStep {
  const entry = event.is === "tap" || event.is === "result" || event.is === "strokes" || event.is === "again" || event.is === "shut";
  if (entry && now.shut) return { ...quiet(now), refused: true };
  switch (event.is) {
    case "tap": {
      // A Final result under a hole comes back with the last hole taken off. Holes under a stroke do not: these are holes.
      const over = now.shown.result ? cover(now) : now;
      const { next, press } = afterTap({ shown: over.shown, covered: over.covered?.result ? over.covered : null, hole: event.hole, value: event.value });
      return sent(over, next, press);
    }
    case "result":
      return sent(now, event.match, "result");
    case "strokes": {
      const seq = now.seq + 1;
      const typed = withSide({ ...cover(now), seq, entered: seq }, event.slot, { now: event.card });
      // Drawn from the two cards, the match they make has been seen.
      return settled(redraw({ ...typed, shown: { ...typed.shown, result: null, tapped: false } }, works), works);
    }
    case "again": {
      const { again } = waitingNow(now);
      // One still out lands after whatever worked the match away, and its answer says what is waiting.
      return again && now.out.length === 0 ? sent(now, again, "again") : quiet(now);
    }
    case "answered":
      return answered(now, event, works);
    case "side-sent":
      return quiet(withSide(now, event.slot, { out: { sent: event.sent, read: event.read } }));
    case "side-turned-away":
      return quiet(withSide(now, event.slot, { out: null }));
    case "side-taken": {
      const was = now.sides[event.slot].read;
      // A stroke the club has taken is in the place of what it was typed over.
      const over = now.covered && strokeOver({ now: event.sent, covered: now.covered[event.slot], held: was });
      const put = withSide({ ...now, covered: over ? null : now.covered }, event.slot, { read: event.sent, said: event.sent, unanswered: [], unheard: new Map(), out: null });
      // Drawn again: after a change of course the screen has the club's match, without the stroke that has just been taken.
      return settled(redraw(workedAtTheClub(put, works), works), works);
    }
    case "side-refused":
      return sideRefused(now, event, works);
    case "side-lost": {
      // It named as read what `sideToSend` says of that card: nothing of this side is answered while it is out.
      const side = now.sides[event.slot];
      const { unheard } = cardSent<number>(side, { sent: event.sent, read: cardToSend<number>(event.sent, side).read, n: now.seq });
      return quiet(withSide(now, event.slot, { unanswered: [...side.unanswered, event.sent], unheard, out: null }));
    }
    case "shut":
      return quiet({ ...now, shut: true });
    case "cleared":
      return cleared({ ...now, shut: false }, event.answer, works);
    case "moved":
      return moved({ ...now, shut: false }, event.reworked, works);
    case "kept-side": {
      const { slot, read, unheard } = event;
      const memory = unheard ? { said: read, unheard, unanswered: cardsUnheard(unheard, read) } : {};
      // Kept over a match entered by hand, the strokes wait under it: typed over it, or it over them, nobody can say now.
      return quiet(redraw(withSide(now, slot, { now: event.now, read, ...memory }), works));
    }
    case "kept-match":
      return quiet({ ...now, shown: { ...asMatch(event.match), tapped: true } });
  }
}
