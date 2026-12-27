import { sameHole, takeInStored, type CardCell } from "@/lib/domain/card-write";
import { cardSent, cardToSend, clubAgreed, type Unheard } from "@/lib/domain/club-card";
import { newScore, type HeldMatch } from "@/lib/domain/entry-under";
import { notAtTheClub, readInDoubt, type KeptCell, type ToKeep } from "@/lib/domain/kept-typing";
import { entered, holesIn } from "@/lib/domain/match-started-from";
import { MAX_STARTING_CARDS } from "@/lib/domain/pending-card";
import { cardToTapFrom, readResultOnly } from "@/lib/domain/result-only";
import { RESULT_CELLS, resultCells, sameMatch, typedResultOf, type TypedResult } from "@/lib/domain/typed-result";
import type { HoleResult } from "@/lib/domain/types";

/**
 * ONE MATCH ON SCORE ENTRY: what is shown, what is waiting, what a press sends, and what has to be said (19 Dec 2026).
 *
 * THE CLUB KEEPS A MATCH SOMEBODY ENTERED, AND PUTS IT BACK (`domain/entry-under.ts`). This screen did that too, by sending the
 * match again after a score was taken off it; and where an answer was lost, or another phone had scored in between, it sent
 * one nobody had pressed anything for. So it decides nothing about the match now:
 *
 *  1. Every answer carries the match as the club holds it, and that is what is drawn (`said`).
 *  2. Nothing of the match is sent without a press: a hole, Apply result, or Save them now.
 *  3. Over the club's match go only what was entered here and is not there yet: a Final result or the holes tapped (`typed`,
 *     `holes`), and scores on the cards. A score nobody had when a match was entered goes over it, and off it again (`isOver`).
 *  4. What a person entered goes off this screen without the club having it only with words (`gone`), and a match entered elsewhere
 *     comes on to it with words too (`theirs`, or the club's own where it refused).
 *
 * `match-save.test.ts` walks every press against every answer, with another phone at the club.
 */

/** A match: who won each hole, and the Final result it was entered as, or null where the holes are real. */
export interface MatchCard {
  card: HoleResult[];
  result: TypedResult | null;
}
/** The match on the screen. `tapped`: holes put there by hand, rather than worked out from the two sides' strokes. */
export interface OnScreen extends MatchCard {
  tapped: boolean;
  /** The holes a Clear with no answer was to take off, and not entered again since (`keptOfMatch`). */
  off?: readonly number[];
}
/** What was pressed: Apply result; a hole; or Save them now, for what was entered before and is not at the club. */
export type MatchPress = "result" | "tap" | "again";
/** Lost: no signal, or no answer came. The club may hold it. Refused: it does not. */
export type SaveAnswer = "saved" | "refused" | "lost";
/** Which words go with it. `enter-again`: a result that is off the screen; `save-now`: the button that sends what is waiting. */
export type SaveWords = "saved" | "enter-again" | "save-now" | "nothing-waiting";

type Strokes = (number | null)[];
/** Which of the two players' cards. */
export type Slot = "A" | "B";
export const SLOTS: readonly Slot[] = ["A", "B"];
type Cards = Readonly<Record<Slot, readonly CardCell[]>>;

/** A match somebody entered, with the two cards as they were under it: a score that is not on them went over it. */
interface Entry extends MatchCard {
  readonly cards: Cards;
  /** What the club said it held on those cards then. The same score back on one is not a new one: it was under the match there. */
  readonly had?: Cards;
}
/** One entered here, as it is sent: numbered in the order entered. */
export interface SentMatch extends OnScreen, Entry {
  readonly seq: number;
}
/** The match as the club last said it holds it. */
interface AtTheClub extends Entry {
  /** Somebody entered it, rather than the cards making it. */
  readonly byHand: boolean;
  /** The entry the club keeps under the scores that went over it. `cards` are that entry's. */
  readonly kept: MatchCard | null;
  /** The Final result under the holes tapped over it, where this screen has had that result: a tap names it, and it can come back. */
  readonly laid: Entry | null;
}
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
  /** The holes a Clear with no answer was to take off, and not typed again since. */
  readonly off?: readonly number[];
}
/** What was entered here and the club is not known to have: a Final result, and holes tapped since. */
interface Mine {
  readonly typed: SentMatch | null;
  readonly holes: SentMatch | null;
}
/** A save of the match still out, and what was waiting before its press. */
interface Out {
  readonly sent: SentMatch;
  readonly press: MatchPress;
  readonly before: Mine;
}

/** Nothing on the screen writes any part of this. A place says what HAPPENED, and `nextMatch` gives the next state, whole. */
export interface MatchNow extends Mine {
  readonly shown: OnScreen;
  readonly held: AtTheClub;
  /**
   * Sent with the answer lost: the club may hold any of these instead. They are named to the club whole, as the cards a save may
   * have started from, and only so many of them fit. `unheard` is the same by hole (`ClubCard`), and none of it is cut: after 25
   * tries with no signal, the one value a hole was put back from still counts.
   */
  readonly unanswered: readonly SentMatch[];
  readonly unheard: Unheard<HoleResult>;
  readonly sides: Readonly<Record<Slot, SideNow>>;
  /** The last number given to anything entered here. */
  readonly seq: number;
  readonly out: readonly Out[];
  /** The club holds a match this screen has neither drawn nor said. It is never named as one this screen started from. */
  readonly unseen: boolean;
  /** Clear went and no answer came, so `held` may be gone: it is not drawn until the club says. */
  readonly doubted: boolean;
  /** Clear, or a change of where it was played, is out: both replace all of this, so nothing is entered until the answer. */
  readonly shut: boolean;
}

/** `match`: the match every answer of the club carries. Missing where it had none to give (a match deleted since). */
export type MatchEvent =
  /** `seen`: what the person had seen there, where somebody else's answer has only just been drawn in it: what the tap sets, or takes off. */
  | { is: "tap"; hole: number; value: "A" | "B" | "H"; seen?: { value: HoleResult } | null }
  | { is: "result"; match: MatchCard }
  /** `at`: the holes typed, where that is known. The same score typed again after a Clear is a score typed after it. */
  | { is: "strokes"; slot: Slot; card: Strokes; at?: readonly number[] }
  /** Save them now. The match goes once no score is waiting: the cards go first, and their answers say what the club holds. */
  | { is: "again" }
  /** `inOrder`: it went with the order of its presses, so the club left alone what a Clear before it had taken off (`domain/save-order.ts`). */
  | { is: "answered"; seq: number; answer: SaveAnswer; match?: HeldMatch; inOrder?: boolean }
  /** One side's card goes, and then one of four answers: taken; refused, by the club's card or its match; refused in words, nothing stored; or none came. */
  | { is: "side-sent"; slot: Slot; sent: Strokes; read: Strokes }
  /** `stored`: the card as the club holds it, where that save said the order of its presses: not all of it need be on it. */
  | { is: "side-taken"; slot: Slot; sent: Strokes; stored?: Strokes; match?: HeldMatch }
  /**
   * `theirs`: the club's card, where that is why. Without it nothing on the card has changed, and `match` is why.
   * `disputed`: the holes somebody else has written since, by index, where the save said its order. They show the club's score.
   */
  | { is: "side-refused"; slot: Slot; sent: Strokes; read: Strokes; theirs?: Strokes; disputed?: readonly number[]; match?: HeldMatch }
  | { is: "side-turned-away"; slot: Slot }
  | { is: "side-lost"; slot: Slot; sent: Strokes }
  | { is: "shut" }
  | { is: "cleared"; answer: SaveAnswer; match?: HeldMatch }
  /** Where it was played was answered. `reworked`: the match worked again from its stored cards, where that changed it. */
  | { is: "moved"; reworked: HoleResult[] | null }
  /** What this device kept, put back when the page is opened again. */
  | { is: "kept-side"; slot: Slot; now: Strokes; read: Strokes; unheard: Unheard<number> | null }
  | { is: "kept-match"; match: MatchCard };

/** What a person had entered, and this has taken off the screen without the club having it. */
export interface Gone {
  match: MatchCard;
  /** `cleared`: a Final result the club held, and the club's match is blank now: somebody cleared it, and not from this screen. */
  why: "elsewhere" | "moved" | "cleared";
}
export interface MatchStep {
  next: MatchNow;
  /** The save to send, with the cards it may have started from. */
  send: { match: SentMatch; press: MatchPress; from: HoleResult[][] } | null;
  /** To be said, each of them. */
  gone: Gone[];
  /**
   * A match entered elsewhere has come on the screen with the answer to something taken off here: the club had nothing to refuse, so
   * it said "saved", and nobody here had seen what it holds. To be said where the press was, in place of a bare "Saved".
   */
  theirs: boolean;
  /** Nothing was done: the match is shut (`MatchNow.shut`). */
  refused: boolean;
}
/** The match two cards make, by the round's strokes. */
export type Works = (a: Strokes, b: Strokes) => HoleResult[];

const blank = (card: readonly unknown[]) => card.every((h) => h === null);
const asMatch = ({ card, result }: MatchCard): MatchCard => ({ card, result });
const marked = (off: readonly number[] | undefined) => (off && off.length > 0 ? { off } : {});
const without = (off: readonly number[] | undefined, holes: readonly number[]) => (off ?? []).filter((i) => !holes.includes(i));
const onScreen = ({ card, result, off }: OnScreen): OnScreen => ({ card, result, tapped: result === null, ...marked(off) });
const onTheScreen = (sides: MatchNow["sides"]): Cards => ({ A: sides.A.now, B: sides.B.now });
const atTheClub = (sides: MatchNow["sides"]): Cards => ({ A: sides.A.read, B: sides.B.read });

const readMatch = (row: Pick<HeldMatch, "holes" | "resultOnly">): MatchCard => {
  const card = holesIn(row.holes);
  return { card, result: typedResultOf(card, readResultOnly(row)) };
};
/** A save that may have changed every hole of its card: a match, which the club takes whole, or a Clear. `other` is any score at all. */
const wholeCard = <C extends KeptCell>(unheard: Unheard<C>, card: readonly (C | null)[], n: number, other: C): Unheard<C> =>
  cardSent<C>({ read: [], unheard }, { sent: card, read: card.map((h) => (h === null ? other : null)), n }).unheard;
/** These saves of the match by hole, as the club may hold them. */
const matchesUnheard = (saves: readonly SentMatch[]): Unheard<HoleResult> =>
  saves.reduce<Unheard<HoleResult>>((unheard, { card, seq }) => wholeCard<HoleResult>(unheard, card, seq, "H"), new Map());
const cardsOf = ({ cards }: NonNullable<HeldMatch["kept"]>): Cards => ({ A: cards.A ?? [], B: cards.B ?? [] });

/** The match as the page was served it, with the entry the club keeps under it. Holes the two cards cannot have made were tapped. */
export function matchAtStart({ holes, result, A, B, kept = null }: { holes: HoleResult[]; result: TypedResult | null; A: Strokes; B: Strokes; kept?: HeldMatch["kept"] }): MatchNow {
  const side = (card: Strokes): SideNow => ({ now: card, read: card, said: card, unanswered: [], unheard: new Map(), out: null });
  const over = kept?.by === "cards";
  const tapped = !over && result === null && (kept !== null || holes.some((h, i) => h !== null && ((A[i] ?? null) === null || (B[i] ?? null) === null)));
  return {
    shown: { card: holes, result, tapped },
    held: {
      card: holes, result, byHand: !over && (tapped || result !== null), cards: kept && over ? cardsOf(kept) : { A, B },
      kept: kept && over ? readMatch(kept) : null, laid: kept && !over ? { ...readMatch(kept), cards: { A, B } } : null,
    },
    unanswered: [], unheard: new Map(), typed: null, holes: null, sides: { A: side(A), B: side(B) },
    seq: 0, out: [], unseen: false, doubted: false, shut: false,
  };
}

/* ── What is drawn ─────────────────────────────────────────────────────────────────────────────────────────────────── */

/** Has a score gone over this entry: one on either card that was not there under it (`newScore`, the club's own question)? */
const isOver = ({ cards, had }: Pick<Entry, "cards" | "had">, sides: MatchNow["sides"]): boolean =>
  SLOTS.some((slot) => {
    const { now, read, unanswered } = sides[slot];
    const theirs = (v: CardCell, i: number) => had !== undefined && [had[slot], read, ...unanswered].every((card) => sameHole(v, card[i] ?? null));
    return newScore(cards[slot], now.map((v, i) => (theirs(v, i) ? null : v)));
  });

/** What is waiting and drawn: the holes tapped last, or the result typed here where there is none, unless a score went over it. */
function mineShown({ typed, holes, sides, held, unanswered, out }: MatchNow): SentMatch | null {
  const onTop = [holes, typed].filter((m): m is SentMatch => m !== null && !isOver(m, sides));
  // The last hole taken off a result that is not at the club: the result is what is there. So is one the club holds, unless a hole may have gone over it.
  return onTop.find((m) => !blank(m.card)) ?? (held.result && unanswered.length + out.length === 0 ? null : (onTop[0] ?? null));
}

/** The match two cards make. A hole made by a stroke that Clear was to take off is such a hole too. */
function made(sides: MatchNow["sides"], works: Works): OnScreen {
  const card = works(sides.A.now, sides.B.now);
  const off = card.flatMap((h, i) => (h !== null && SLOTS.some((slot) => sides[slot].off?.includes(i)) ? [i] : []));
  return { card, result: null, tapped: false, ...marked(off) };
}

/** THE SCREEN: what was entered here and is not at the club, over what the club holds, unless scores on the cards go over both. */
function shownOf(now: MatchNow, works: Works): OnScreen {
  const mine = mineShown(now);
  if (mine) return onScreen(mine);
  const { held, sides, doubted } = now;
  if (!doubted && !isOver(held, sides)) {
    if (held.byHand) return { ...asMatch(held), tapped: held.result === null };
    // The last score over it is off, and the club is being told. Only where the match there is one these two cards made.
    const ours = sameMatch(held, { card: works(sides.A.read, sides.B.read), result: null });
    if (held.kept && ours && !sidesAsHeld(now)) return { ...asMatch(held.kept), tapped: held.kept.result === null };
  }
  return doubted || !sidesAsHeld(now) ? made(sides, works) : { ...asMatch(held), tapped: held.byHand && held.result === null };
}

/* ── What is waiting ───────────────────────────────────────────────────────────────────────────────────────────────── */

/** A card as `useKeptTyping` compares it: what is on the screen, and what it was read as. */
type Compared = { now: KeptCell[]; read: KeptCell[] };
const NOTHING_KEPT: Compared = { now: [], read: [] };
const differs = (c: Compared) => notAtTheClub(c.now, c.read).length > 0;

/** One side's card to send: as it is now, and what it names as read, which is the club's card or, where an answer was lost, what it may be. */
export function sideToSend(now: Pick<MatchNow, "sides">, slot: Slot): { card: Strokes; read: Strokes; waits: boolean } {
  const side = now.sides[slot];
  const { read, waits } = cardToSend<number>(side.now, side);
  return { card: side.now, read, waits: waits.length > 0 };
}
/**
 * One side's card for this device's own copy (`useKeptTyping`): with every score sent and not heard about, the save that is still
 * `out` included. The page may be left before it is answered, and it may land after that.
 */
export function sideToKeep(now: Pick<MatchNow, "sides" | "seq">, slot: Slot): { now: Strokes; read: Strokes; unheard: Unheard<number>; off?: readonly number[] } {
  const side = now.sides[slot];
  return { now: side.now, read: side.read, unheard: (side.out ? cardSent<number>(side, { ...side.out, n: now.seq }) : side).unheard, ...marked(side.off) };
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
function sidesAsHeld(now: Pick<MatchNow, "sides">): boolean {
  return SLOTS.every((slot) => !sideToSend(now, slot).waits);
}

/** The holes tapped, beside what the club holds or may hold. A result it holds is no card: each hole tapped over one is new. */
function holesWaiting(now: HoleResult[], { held, unanswered, unheard }: Pick<MatchNow, "held" | "unanswered" | "unheard">): Compared {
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
 * Clear went with no answer, and nothing has been entered since: the screen is blank and the club may hold the match still. That
 * blank card waits, for the press of the button brings the answer that says what the club holds. "Nothing is waiting" was not so.
 */
const clearedInDoubt = ({ doubted, shown, seq, sides }: MatchNow): SentMatch | null =>
  doubted && blank(shown.card) ? { ...onScreen(shown), seq, cards: onTheScreen(sides), off: shown.card.map((_, i) => i) } : null;

/** What was entered here of the match and is not known to be at the club: the button, the device's copy and the next press all ask this. */
export function waitingNow(now: MatchNow): { holes: Compared; result: Compared; again: SentMatch | null } {
  const mine = mineShown(now) ?? clearedInDoubt(now);
  if (!mine) return { holes: NOTHING_KEPT, result: NOTHING_KEPT, again: null };
  const { held, unanswered } = now;
  if (!mine.result) {
    const holes = holesWaiting(mine.card, now);
    return { holes, result: NOTHING_KEPT, again: differs(holes) ? mine : null };
  }
  if ([held, ...unanswered].every((club) => sameMatch(mine, club))) return { holes: NOTHING_KEPT, result: NOTHING_KEPT, again: null };
  const result = { now: resultCells(mine.result, mine.card), read: [...new Array<null>(RESULT_CELLS).fill(null), ...held.card] };
  return { holes: NOTHING_KEPT, result, again: mine };
}

/**
 * WHAT THIS DEVICE KEEPS OF A MATCH UNTIL THE CLUB HAS IT (`useKeptTyping`): each side's strokes, the holes tapped, a Final result;
 * with what the club may hold of each, by hole, and what a Clear with no answer was to take off, which is never put back.
 */
export function keptOfMatch(now: MatchNow): ({ part: Slot | "holes" | "result" } & ToKeep<KeptCell>)[] {
  const { holes, result, again } = waitingNow(now);
  const { held, unanswered } = now;
  const off = again?.off;
  const under = (card: HoleResult[]): KeptCell[] => [...new Array<null>(RESULT_CELLS).fill(null), ...card];
  /** The holes of these saves, as cells of a copy: those of a result come after the result itself. None sent: nothing is said of them. */
  const mayHold = (saves: readonly SentMatch[], from = 0): Unheard<KeptCell> | null =>
    saves.length > 0 ? new Map([...matchesUnheard(saves)].map(([hole, values]) => [hole + from, values] as const)) : null;
  return [
    ...SLOTS.map((slot) => ({ part: slot, ...sideToKeep(now, slot) })),
    { part: "holes", ...holes, held: held.result ? [] : held.card, unheard: mayHold(unanswered.filter((u) => u.result === null)), off },
    {
      part: "result", ...result,
      held: held.result ? resultCells(held.result, held.card) : under(held.card),
      unheard: mayHold(unanswered, RESULT_CELLS),
      // A result is one thing: all of it, or none.
      off: off && result.read.map((_, i) => i),
    },
  ];
}

/** The words for an answer. `waiting`: the button that sends again is on the screen, so words and button cannot disagree. */
export function wordsAfter({ shown, sent, press, answer, waiting }: { shown: MatchCard; sent: MatchCard; press: MatchPress; answer: SaveAnswer; waiting: boolean }): SaveWords {
  if (answer === "saved") return "saved";
  // Asked of the result that was sent, not of whether one is on the screen: another may have been put back there.
  if (answer === "refused" && press === "result" && !sameMatch(sent, shown)) return "enter-again";
  return waiting ? "save-now" : "nothing-waiting";
}

/**
 * "THE MATCH SHOWN STANDS OVER THIS SCORE", for a card about to go: a match somebody entered is on the screen, and this card has
 * a score the club does not. The club then stores the card and leaves the match. Never said of a score only taken off.
 */
export const standsOverScore = ({ shown, sides }: MatchNow, slot: Slot): boolean =>
  (shown.tapped || shown.result !== null) && [sides[slot].read, ...sides[slot].unanswered].some((card) => newScore(card, sides[slot].now));

/* ── What an answer says ───────────────────────────────────────────────────────────────────────────────────────────── */

const withSide = (now: MatchNow, slot: Slot, side: Partial<SideNow>): MatchNow => ({ ...now, sides: { ...now.sides, [slot]: { ...now.sides[slot], ...side } } });
/** Every match somebody entered that this screen has had, with the cards under it. */
const entriesHere = ({ typed, holes, out, unanswered, held }: MatchNow): Entry[] => [
  ...[holes, typed].filter((m): m is SentMatch => m !== null),
  // The latest first: the same match entered twice went over the scores of the second time.
  ...[...unanswered, ...out.map((o) => o.sent)].reverse(),
  ...(held.byHand ? [held] : held.kept ? [{ ...held.kept, cards: held.cards }] : []),
  ...(held.laid ? [held.laid] : []),
];
/** The match as an answer gives it: what stands, whether somebody entered it, and what is kept under it. */
interface Heard extends MatchCard {
  byHand: boolean;
  kept: (MatchCard & { by: "cards" | "holes"; cards: Cards }) | null;
}
function heard(match: HeldMatch, sides: MatchNow["sides"]): Heard {
  // A score it may have lost already, with the answer lost, does not count as one under the match.
  const has = (slot: Slot) => sides[slot].read.map((v, i) => [v, ...sides[slot].unanswered.map((card) => card[i] ?? null)].every((one) => one !== null));
  const { kept } = match;
  return {
    ...readMatch(match),
    byHand: kept?.by === "holes" || (kept === null && entered(match, { between: "players", a: has("A"), b: has("B") })),
    kept: kept && { ...readMatch(kept), by: kept.by, cards: cardsOf(kept) },
  };
}

/** The cards under the entry the club stands by or keeps. A score it has on a card under one that STANDS did not go over it. */
function cardsUnder(now: MatchNow, { byHand, kept }: Heard, was: Entry | undefined, taken: Slot | null): Cards {
  const of = (slot: Slot): readonly CardCell[] => {
    const { now: card, read, unanswered } = now.sides[slot];
    const before = was?.cards[slot] ?? [];
    // A score waiting here that was under the entry already is under it still.
    const waits = (i: number) => slot !== taken && !sameHole(card[i] ?? null, read[i] ?? null) && sameHole(card[i] ?? null, before[i] ?? null);
    if (kept?.by === "cards") return card.map((v, i) => (was && waits(i) ? v : (kept.cards[slot][i] ?? null)));
    if (!byHand || !was) return card;
    // One only taken off here is still under it at the club, unless that take-off may have landed.
    const gone = (i: number) => unanswered.some((one) => (one[i] ?? null) === null);
    return card.map((v, i) => (v === null && gone(i) ? null : slot === taken || v === null || sameHole(v, read[i] ?? null) ? (read[i] ?? null) : (before[i] ?? null)));
  };
  return { A: of("A"), B: of("B") };
}

/** Is this match one this screen's own cards make, with any of them the club may have had? */
const fromOurCards = ({ sides }: MatchNow, card: HoleResult[], works: Works): boolean => {
  const of = ({ now, read, unanswered }: SideNow) => [read, now, ...unanswered];
  return of(sides.A).some((a) => of(sides.B).some((b) => sameMatch({ card, result: null }, { card: works(a, b), result: null })));
};
const NONE: Mine = { typed: null, holes: null };
const keepMine = (mine: Mine, keeps: (m: SentMatch) => boolean): Mine => ({
  typed: mine.typed && keeps(mine.typed) ? mine.typed : null,
  holes: mine.holes && keeps(mine.holes) ? mine.holes : null,
});

/**
 * WHAT THE CLUB SAYS IT HOLDS, TAKEN IN. Nothing sent before it is in doubt any more. What was entered here stays only while it
 * is not there and goes over nothing nobody here has seen: else the club's match is shown, and what was entered is said. Not
 * while a save is out, whose answer says which of them the club has.
 *
 * `score`: the answer to a score, and whose it was where the club took it. A match that stood before it, or was kept, and is
 * now neither, went by somebody else's press, and is said.
 */
function said(was: MatchNow, match: Heard, works: Works, score?: { taken: Slot | null }): { next: MatchNow; gone: Gone[] } {
  const { kept, byHand } = match;
  const here = entriesHere(was);
  const same = (entry: MatchCard) => here.find((m) => sameMatch(m, entry));
  const entry = kept?.by === "cards" ? same(kept) : byHand ? same(match) : undefined;
  const held: AtTheClub = {
    ...asMatch(match),
    byHand,
    kept: kept?.by === "cards" ? asMatch(kept) : null,
    cards: cardsUnder(was, match, entry, score?.taken ?? null),
    laid: kept?.by === "holes" ? (same(kept) ?? null) : null,
  };
  const known = byHand ? entry !== undefined : fromOurCards(was, match.card, works);
  const fresh = !blank(match.card) && !known && (was.unseen || !sameMatch(match, was.held));
  // Entered again over what had gone over it, it is not the one kept: the score was on the card then, or the holes were the club's.
  const isAgain = (m: SentMatch) =>
    kept?.by === "cards"
      ? SLOTS.some((slot) => newScore(kept.cards[slot], m.cards[slot]))
      : (was.held.laid !== null && sameMatch(was.held, match) && sameMatch(was.held.laid, m)) || was.unanswered.some((u) => u.seq < m.seq && sameMatch(u, match));
  const isThere = (m: SentMatch) => sameMatch(m, match) || (kept !== null && sameMatch(m, kept) && !isAgain(m));
  // What was entered before one that is there has been gone over. A card with no hole on it goes over nothing.
  const newest = Math.max(0, ...[was.typed, was.holes].map((m) => (m && isThere(m) && !blank(m.card) ? m.seq : 0)));
  const mine = keepMine(was, (m) => (!isThere(m) && m.seq > newest) || was.out.some((o) => o.sent.seq === m.seq));
  const drop = fresh && was.out.length === 0;
  const gone: Gone[] = [];
  const say = (m: MatchCard | null) => {
    if (m && !blank(m.card)) gone.push({ match: asMatch(m), why: "elsewhere" });
  };
  const before = was.held.byHand ? was.held : was.held.kept;
  if (score && before && was.unanswered.length === 0 && !sameMatch(before, match) && !(kept && sameMatch(before, kept))) say(before);
  if (drop) [mine.typed, mine.holes].forEach(say);
  return { next: { ...was, held, ...(drop ? NONE : mine), unanswered: [], unheard: new Map(), doubted: false, unseen: fresh && gone.length === 0 }, gone };
}

/** Refused in the club's own words for the match it holds: the person has been told of it. Not while another save is out, which was sent before that. */
const told = (now: MatchNow): MatchNow => (now.out.length === 0 ? { ...now, unseen: false } : now);

/** An answer with no match in it: what was sent is all that is known to be there. */
const asSent = ({ card, result }: MatchCard, { held }: MatchNow): Heard => ({
  card,
  result,
  byHand: !blank(card),
  kept: result === null && !blank(card) && held.result ? { ...asMatch(held), by: "holes", cards: held.cards } : null,
});
const asWorked = ({ sides }: MatchNow, works: Works): Heard => ({ card: works(sides.A.read, sides.B.read), result: null, byHand: false, kept: null });

/* ── What can happen ───────────────────────────────────────────────────────────────────────────────────────────────── */

type Changed = { next: MatchNow; gone?: Gone[]; send?: MatchStep["send"] };

/** The card of the entry the club keeps beneath the holes on the screen, or beneath the scores over it. The club finds that entry by its card, so a save names it as it is. */
export const cardBeneath = ({ laid, kept }: MatchNow["held"]): HoleResult[] | null => (laid ?? kept)?.card ?? null;
/**
 * The cards a save may have STARTED FROM: the one the club last said it held, the entry under it, each whose answer was lost,
 * and the one on the screen before it, which the club has by the time this arrives (a page's saves go one at a time). Never
 * one the club holds and nobody here was shown: the save is then refused, and the person is told.
 */
function startingCards({ held, unanswered, shown, unseen }: MatchNow): HoleResult[][] {
  const under = cardBeneath(held);
  const names = [...(unseen && !blank(held.card) ? [] : [held.card]), ...(under ? [under] : []), ...unanswered.map((u) => u.card), shown.card];
  return [...new Map(names.map((card) => [JSON.stringify(card), card])).values()];
}
/** Room for the card the club holds, the entry under it, and the card before the next tap. */
const inDoubt = (cards: SentMatch[]) => cards.slice(-(MAX_STARTING_CARDS - 3));

/** A save of the match: on the screen at once, and out until it is answered. `cards`: what is under it. */
function sent(now: MatchNow, match: OnScreen, press: MatchPress, { cards, had }: Pick<Entry, "cards" | "had"> = { cards: onTheScreen(now.sides), had: atTheClub(now.sides) }): Changed {
  const it: SentMatch = { ...onScreen(match), seq: now.seq + 1, cards, had };
  return {
    // A result goes in place of the holes. A hole goes over a result, which is there still when it is taken off, unless a score had gone over it.
    next: { ...now, ...(it.result ? { typed: it, holes: null } : { holes: it, typed: now.typed && isOver(now.typed, now.sides) ? null : sinceTheClear(now.typed) }), seq: it.seq, out: [...now.out, { sent: it, press, before: { typed: now.typed, holes: now.holes } }] },
    send: { match: it, press, from: startingCards(now) },
  };
}

/** An answer to a save of the match, wherever it comes among what was entered since. */
function answered(now: MatchNow, { seq, answer, match, inOrder }: Extract<MatchEvent, { is: "answered" }>, works: Works): Changed {
  const mine = now.out.find((o) => o.sent.seq === seq);
  if (!mine) return { next: now };
  const { sent: it, press, before } = mine;
  const out = now.out.filter((o) => o !== mine);
  if (answer === "lost") return { next: { ...now, out, unanswered: inDoubt([...now.unanswered, it]), unheard: wholeCard<HoleResult>(now.unheard, it.card, it.seq, "H") } };
  const after = (m: Mine): Mine => {
    // Taken, it is in place of all entered before it, except that a card with no hole on it says nothing of a result.
    if (answer === "saved") return keepMine(m, (one) => one.seq > seq || (one.seq < seq && one.result !== null && blank(it.card)));
    // A result refused is off the screen, and what it went over is back. A hole stays where it was tapped, unless the answer has the match.
    if (press !== "result") return match ? keepMine(m, (one) => one.seq !== seq) : m;
    return m.typed?.seq === seq ? { typed: before.typed, holes: m.holes ?? before.holes } : m;
  };
  const left: MatchNow = { ...now, ...after(now), out: out.map((o) => ({ ...o, before: after(o.before) })) };
  const holds = match ? heard(match, now.sides) : answer === "saved" ? asSent(it, now) : null;
  if (!holds) return { next: left };
  // Taken, what was sent is one of those the club may have: it is known when it comes back. In its order, what a Clear was to take off
  // may be off there, and that is this screen's own doing.
  const landed = inOrder && it.off ? { ...it, card: it.card.map((h, i) => (it.off?.includes(i) && (holds.card[i] ?? null) === null ? null : h)) } : it;
  const { next, gone } = said({ ...left, unanswered: answer === "saved" ? [...now.unanswered, landed] : now.unanswered }, holds, works);
  const off = answer === "refused" && press !== "result" && !blank(it.card) && (mineShown(next)?.seq ?? 0) < seq && !sameMatch(it, next.held);
  return { next: answer === "refused" ? told(next) : next, gone: off ? [...gone, { match: asMatch([now.typed, now.holes].find((m) => m?.seq === seq) ?? it), why: "elsewhere" }] : gone };
}

/** Does the club's card have on this hole what this screen already had there: what it last heard, or what a save with its answer lost left? */
const ownDoing = ({ read, unanswered }: SideNow, theirs: Strokes, hole: number) => [read, ...unanswered].some((card) => sameHole(card[hole] ?? null, theirs[hole] ?? null));

/**
 * REFUSED FOR THIS SCREEN'S OWN EARLIER SAVES, AND NOTHING ELSE. A save names one card as read, and after a lost answer the club
 * may have another: 5 on the card, Clear with its answer lost, and 4 typed is refused because the 5 has gone. What the club has
 * was already on this screen, so there is nothing to ask (`goesOnceMore`).
 *
 * It can be another phone's: one that entered the SAME number cannot be told from this desk's own lost save. That number was on
 * this screen and was changed here on purpose, so it is changed at the club too. A number this screen never had is always asked about.
 */
const refusedOverOurOwn = (now: MatchNow, slot: Slot, { sent, read, theirs }: { sent: Strokes; read: Strokes; theirs: Strokes }): boolean =>
  notAtTheClub(sent, read).every((i) => sameHole(sent[i], theirs[i]) || ownDoing(now.sides[slot], theirs, i));

const nothingNewStandsOver = (was: MatchNow, next: MatchNow, slot: Slot): boolean => sameMatch(was.shown, next.shown) || !standsOverScore(next, slot);

/**
 * DOES IT GO ONCE MORE AT THE SAME PRESS? Refused over this screen's own earlier saves, yes: unless the answer put a match on the
 * screen that was not there, and it stands over this score. That is for a person to look at.
 */
export const goesOnceMore = (was: MatchNow, next: MatchNow, slot: Slot, refused: { sent: Strokes; read: Strokes; theirs: Strokes }): boolean =>
  refusedOverOurOwn(was, slot, refused) && nothingNewStandsOver(was, next, slot);

/**
 * AND WHERE THE CLUB NAMED THE HOLES SOMEBODY ELSE HAS SCORED SINCE, DO THE OTHERS GO (26 Dec 2026)? One save carries every score typed
 * while the one before it was out, and one hole in dispute refuses the whole of it. Those holes show the club's score now and are said;
 * the ones beside them were pressed for and nobody disputes them. Yes, where there is one, and no new match stands over it. Only for a
 * refusal that names its holes: any other may bring the card as well, and would be refused again for the same reason.
 */
export const theRestGoes = (was: MatchNow, next: MatchNow, slot: Slot, theirs: Strokes): boolean =>
  notAtTheClub(next.sides[slot].now, theirs).length > 0 && nothingNewStandsOver(was, next, slot);

/**
 * What was entered here and waits, where the club's card that has come now has a score over it: somebody else's, so it goes, and is
 * said. So is one with a score typed here over it that theirs came in place of. One still out was sent over that card, and its
 * own answer says what became of it: it has the card under it till then.
 */
function underTheirs(was: MatchNow, { next, gone = [] }: Changed): Changed {
  const under = (m: SentMatch | null): m is SentMatch => m !== null && !isOver(m, was.sides) && isOver(m, next.sides);
  const isOut = (m: SentMatch) => next.out.some((o) => o.sent.seq === m.seq);
  const came = (slot: Slot): SideNow => ({ ...next.sides[slot], now: next.sides[slot].now.map((v, i) => (sameHole(v, was.sides[slot].now[i] ?? null) ? null : v)) });
  const off = [next.typed, next.holes].filter((m): m is SentMatch => m !== null && !isOut(m) && (under(m) || isOver(m, { A: came("A"), B: came("B") })));
  const { typed, holes } = keepMine(next, (m) => !off.includes(m));
  const over = (m: SentMatch | null) => (under(m) ? { ...m, cards: onTheScreen(next.sides) } : m);
  return {
    next: { ...next, typed: over(typed), holes: over(holes) },
    gone: [...gone, ...off.filter((m) => !blank(m.card)).map((m) => ({ match: asMatch(m), why: "elsewhere" as const }))],
  };
}

/**
 * An answer to this screen's own card takes no match off it, for nobody has entered anything since: a score taken off and typed
 * again while that card was out went over nothing when it was typed. It is under the match, whatever the answer was.
 */
function staysShown(was: MatchNow, { next, gone }: Changed): Changed {
  const { held, typed, holes } = next;
  const mine = mineShown(was);
  const waits = [typed, holes].some((m) => m !== null && m.seq === mine?.seq);
  const stood = [was.typed, was.holes].filter((m): m is SentMatch => m !== null && !isOver(m, was.sides)).map((m) => m.seq);
  const under = <T extends Entry>(entry: T, was: boolean): T => (was && isOver(entry, next.sides) ? { ...entry, cards: onTheScreen(next.sides) } : entry);
  return {
    next: {
      ...next,
      held: under(held, held.byHand && !waits && sameMatch(held, was.shown)),
      typed: typed && under(typed, stood.includes(typed.seq)),
      holes: holes && under(holes, stood.includes(holes.seq)),
    },
    gone,
  };
}

/** A card the club took. What is waiting of the match has it under it now, unless it has a score over it. */
function sideTaken(now: MatchNow, { slot, sent: went, stored, match }: Extract<MatchEvent, { is: "side-taken" }>, works: Works): Changed {
  const card = stored ?? went;
  // What was typed since that card went stays; the rest of it is what the club says it holds.
  const drawn = stored ? now.sides[slot].now.map((v, i) => (sameHole(v, went[i] ?? null) ? (stored[i] ?? null) : v)) : now.sides[slot].now;
  const under = (m: SentMatch | null): SentMatch | null => {
    if (!m) return m;
    // What the club had there when it was entered, and has not now, is no longer under it.
    const had = m.had && { ...m.had, [slot]: m.had[slot].map((v, i) => (sameHole(v, card[i] ?? null) ? v : null)) };
    return { ...m, had, cards: newScore(m.cards[slot], card) ? m.cards : { ...m.cards, [slot]: card } };
  };
  const put = withSide({ ...now, typed: under(now.typed), holes: under(now.holes) }, slot, { now: drawn, read: card, said: card, unanswered: [], unheard: new Map(), out: null, off: undefined });
  return said(put, match ? heard(match, put.sides) : asWorked(put, works), works, { taken: slot });
}

/**
 * A side's card refused. With the club's card (`theirs`), strokes nobody here had sent are on it, or ones whose answer was lost.
 *
 * The refusal names the holes that were SENT. A stroke typed since stays where it was typed, against what it was typed over: its
 * own save is then refused if the club has another, and names it. Taken off with the rest, it went without a word. One typed over
 * this screen's own doing (`ownDoing`) stays as well: it is the latest anybody has entered there.
 *
 * Except what a Clear was to take off, where the club has nothing now and somebody has entered something else: that Clear landed,
 * and the stroke it took is not entered into the match begun since.
 *
 * And except a hole the club says is in dispute (`disputed`): somebody else has written it since, though it be a score this screen once
 * had there. Theirs is shown and said, and only a stroke typed after that goes over it.
 *
 * This save is refused; an older one whose answer was lost may still land, and stays in doubt (`clubAgreed`).
 */
function sideRefused(now: MatchNow, { slot, sent: card, read, theirs, disputed = [], match }: Extract<MatchEvent, { is: "side-refused" }>, works: Works): Changed {
  if (!theirs) {
    const back = withSide(now, slot, { out: null });
    return match ? said(back, heard(match, back.sides), works, { taken: null }) : { next: back };
  }
  const was = now.sides[slot];
  const took = takeInStored({ shown: was.now, base: read, stored: theirs }).card;
  const typed = notAtTheClub(was.now, read);
  const later = notAtTheClub(was.now, card);
  // Put back since to what was there before it, too: taken off while the save was out, it is to come off at the club.
  const asked = disputed.filter((i) => !later.includes(i));
  const own = [...typed, ...later].filter((i) => !asked.includes(i) && ownDoing(was, theirs, i));
  const since = later.filter((i) => typed.includes(i));
  const cleared = refusedOverOurOwn(now, slot, { sent: card, read, theirs })
    ? []
    : own.filter((i) => was.off?.includes(i) && (theirs[i] ?? null) === null && sameHole(was.now[i] ?? null, was.read[i] ?? null));
  const put = withSide(now, slot, {
    now: took.map((v, i) => (cleared.includes(i) ? null : asked.includes(i) ? (theirs[i] ?? null) : since.includes(i) || own.includes(i) ? (was.now[i] ?? null) : v)),
    read: theirs.map((v, i) => (since.includes(i) && !own.includes(i) ? (read[i] ?? null) : v)),
    unanswered: [],
    // Beside what the club last said, not `read`: that names a score of this desk's own where one is in doubt.
    unheard: clubAgreed<number>(was, theirs, was.read, was.said).unheard,
    said: theirs,
    out: null,
  });
  if (match) return said(put, heard(match, put.sides), works, { taken: null });
  return notAtTheClub(theirs, was.read).length === 0 ? { next: put } : said(put, asWorked(put, works), works, { taken: null });
}

/**
 * Cleared: nothing is left of it. Refused: it has taken nothing off, and the answer says what stands. No answer: it may be gone, so
 * what is on the screen waits, as the strokes or as the match.
 *
 * Clear empties BOTH cards at the club, whatever this screen has on them. It was counted only for a card with a stroke on the
 * screen, so a stroke taken off before it and typed again after it read as the club's own, and the club could have none.
 *
 * And what is on the screen, in both cards and in the match, is what it was to take off until somebody enters it again (`off`).
 * What the club had is not drawn by itself after it (`doubted`): taking a score off showed a result somebody had asked to clear.
 */
function cleared(now: MatchNow, { answer, match }: Extract<MatchEvent, { is: "cleared" }>, works: Works): Changed {
  if (answer === "refused") {
    if (!match) return { next: now };
    const { next, gone } = said(now, heard(match, now.sides), works);
    return { next: told(next), gone };
  }
  const none = now.held.card.map(() => null);
  if (answer === "saved") return { next: { ...matchAtStart({ holes: none, result: null, A: none, B: none }), seq: now.seq } };
  const all = none.map((_, i) => i);
  const { shown } = now;
  const cards = onTheScreen(now.sides);
  // With no stroke here, and none the club has or may have, the match is all there is to wait.
  const strokes = SLOTS.some((slot) => [now.sides[slot].now, now.sides[slot].read, ...now.sides[slot].unanswered].some((card) => !blank(card)));
  const waits = shown.tapped || shown.result !== null || (!strokes && !blank(shown.card));
  const it: SentMatch | null = waits ? { ...onScreen({ ...shown, off: blank(shown.card) ? undefined : all }), seq: now.seq + 1, cards } : null;
  const clear: SentMatch = { card: none, result: null, tapped: true, seq: now.seq + 2, cards };
  const next = SLOTS.reduce<MatchNow>((n, slot) => withSide(n, slot, { unanswered: [...n.sides[slot].unanswered, none], unheard: wholeCard<number>(n.sides[slot].unheard, none, clear.seq, 1), off: all }), {
    ...now, typed: it?.result ? it : null, holes: it && !it.result ? it : null, seq: clear.seq, doubted: true, unanswered: inDoubt([...now.unanswered, clear]), unheard: wholeCard<HoleResult>(now.unheard, none, clear.seq, "H"),
  });
  return { next };
}

/** Where it was played changed. Worked again from the stored cards, it goes over a match entered here, which is said. What the club keeps under the scores it keeps still. */
function moved(now: MatchNow, reworked: HoleResult[] | null): Changed {
  if (!reworked) return { next: now };
  const { typed, holes, held } = now;
  const over = !blank(reworked);
  const off = [held.byHand && !holes && !typed ? held : null, ...(over ? [typed, holes] : [])];
  return {
    next: { ...now, held: { ...held, card: reworked, result: null, byHand: false, laid: null }, unanswered: [], unheard: new Map(), doubted: false, ...(over ? NONE : {}) },
    gone: off.flatMap((m) => (m && !blank(m.card) ? [{ match: asMatch(m), why: "moved" as const }] : [])),
  };
}

/** What of it was entered since a Clear with no answer, or null: the rest was to be taken off, and nobody has asked for it again. */
function sinceTheClear(mine: SentMatch | null): SentMatch | null {
  if (!mine?.off) return mine;
  const card = mine.card.map((h, i) => (mine.off?.includes(i) ? null : h));
  return mine.result || blank(card) ? null : { ...mine, card, off: undefined };
}

function changed(now: MatchNow, event: MatchEvent, works: Works): Changed {
  switch (event.is) {
    case "tap": {
      // Over a Final result the card starts blank: nobody played the holes a result is written out in.
      const { card: before, result, off } = now.shown;
      const card = [...cardToTapFrom(before, result !== null)];
      card[event.hole] = (event.seen ? event.seen.value : card[event.hole]) === event.value ? null : event.value;
      return sent(now, { card, result: null, tapped: true, ...marked(result ? [] : without(off, [event.hole])) }, "tap");
    }
    case "result":
      return sent(now, { ...asMatch(event.match), tapped: false }, "result");
    case "strokes": {
      const was = now.sides[event.slot];
      const off = without(was.off, [...(event.at ?? []), ...notAtTheClub(event.card, was.now)]);
      const next = withSide(now, event.slot, { now: event.card, off: off.length > 0 ? off : undefined });
      // A score under a match, taken off and typed again, goes over it: under it is what is there while it stands.
      const under = <T extends Entry>(entry: T): T => (isOver(entry, next.sides) ? entry : { ...entry, cards: onTheScreen(next.sides) });
      const { held, typed, holes } = { held: now.held, typed: sinceTheClear(now.typed), holes: sinceTheClear(now.holes) };
      return { next: { ...next, held: under(held), typed: typed && under(typed), holes: holes && under(holes) } };
    }
    case "again": {
      // Asked for by the person it is named to, the match is entered again, whatever a Clear was to take off. The scores are still what
      // it was to take off: where the club has another match by now, they do not go into that one (`sideRefused`).
      const asked = (it: SentMatch): SentMatch => ({ ...it, off: undefined });
      const all: MatchNow = { ...now, typed: now.typed && asked(now.typed), holes: now.holes && asked(now.holes) };
      const { again } = waitingNow(all);
      // Still the match entered then: a score that was not under it goes over it.
      return again && now.out.length === 0 && sidesAsHeld(now) ? sent(all, again, "again", again) : { next: all };
    }
    case "answered":
      return answered(now, event, works);
    case "side-sent":
      return { next: withSide(now, event.slot, { out: { sent: event.sent, read: event.read } }) };
    case "side-turned-away":
      return { next: withSide(now, event.slot, { out: null }) };
    case "side-taken":
      return staysShown(now, sideTaken(now, event, works));
    case "side-refused":
      return underTheirs(now, sideRefused(now, event, works));
    case "side-lost": {
      // It named as read what `sideToSend` says of that card: nothing of this side is answered while it is out.
      const side = now.sides[event.slot];
      const { unheard } = cardSent<number>(side, { sent: event.sent, read: cardToSend<number>(event.sent, side).read, n: now.seq });
      return staysShown(now, { next: withSide(now, event.slot, { unanswered: [...side.unanswered, event.sent], unheard, out: null }) });
    }
    case "shut":
      return { next: { ...now, shut: true } };
    case "cleared":
      return cleared({ ...now, shut: false }, event, works);
    case "moved":
      return moved({ ...now, shut: false }, event.reworked);
    case "kept-side": {
      // Kept over a match entered by hand, the strokes wait under it: typed over it, or it over them, nobody can say now.
      const under = <T extends Entry>(entry: T): T => ({ ...entry, cards: { ...entry.cards, [event.slot]: event.now } });
      const { held, typed, holes } = now;
      const { slot, read, unheard } = event;
      const memory = unheard ? { said: read, unheard, unanswered: cardsUnheard(unheard, read) } : {};
      const next = withSide(now, slot, { now: event.now, read, ...memory });
      return { next: { ...next, held: held.byHand ? under(held) : held, typed: typed && under(typed), holes: holes && under(holes) } };
    }
    case "kept-match": {
      const it: SentMatch = { ...onScreen({ ...asMatch(event.match), tapped: true }), seq: now.seq + 1, cards: onTheScreen(now.sides), had: atTheClub(now.sides) };
      return { next: { ...now, ...(it.result ? { typed: it } : { holes: it }), seq: it.seq } };
    }
  }
}

/**
 * THE RESULT THAT WAS ON THIS SCREEN, WHERE THE CLUB'S ANSWER HAS NO MATCH AT ALL (Golf Product Lead, 24 Dec 2026). A person ended it,
 * and the screen that still showed it says so, whatever was pressed here and whether that was taken. What goes over a result at
 * the club keeps it (`kept`), so a blank match with nothing kept is one somebody took it off; and a Clear of this desk's own with
 * no answer is known (`doubted`). Holes or strokes that went over it at the club are what the screen shows, and not it.
 */
function resultCleared(was: MatchNow, next: MatchNow, answer: HeldMatch | undefined): MatchCard | null {
  if (!answer || was.doubted || !blank(next.held.card) || next.held.kept) return null;
  const { held, shown } = was;
  if (held.result) return asMatch(held);
  if (held.laid?.result && (shown.result || blank(shown.card))) return asMatch(held.laid);
  return held.kept?.result && shown.result ? asMatch(held.kept) : null;
}

/**
 * THE ONE RULE FOR EVERYTHING THAT HAPPENS TO A MATCH: what the screen has after it, what is sent, and what has to be said.
 * `match-save.test.ts` runs every press against every answer, with another phone at the club, and holds its promises: a match
 * or a card nobody here has seen is never replaced; nothing entered goes without being saved, waiting or said; nothing is
 * sent that nobody pressed for; and nothing is shown as saved that is not.
 */
export function nextMatch(now: MatchNow, event: MatchEvent, works: Works): MatchStep {
  const entry = event.is === "tap" || event.is === "result" || event.is === "strokes" || event.is === "again" || event.is === "shut";
  if (entry && now.shut) return { next: now, send: null, gone: [], theirs: false, refused: true };
  const { next, gone: goneHere = [], send = null } = changed(now, event, works);
  const answer = event.is === "answered" || event.is === "side-taken" || event.is === "side-refused" ? event.match : undefined;
  const off = resultCleared(now, next, answer);
  const gone: Gone[] = off ? [{ match: off, why: "cleared" }, ...goneHere.filter(({ match }) => !sameMatch(match, off))] : goneHere;
  const shown = shownOf(next, works);
  const drawn = sameMatch(shown, next.held);
  const taken = event.is === "side-taken" || (event.is === "answered" && event.answer === "saved");
  return { next: { ...next, shown, unseen: next.unseen && !drawn }, send, gone, theirs: taken && next.unseen && drawn && next.held.byHand, refused: false };
}
