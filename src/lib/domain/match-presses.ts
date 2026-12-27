import { sameHole, type AnyHole, type SaidOver } from "@/lib/domain/card-write";
import { holesNamed } from "@/lib/domain/hole-number";
import type { HeldMatch } from "@/lib/domain/entry-under";
import { cardBeneath, waitingNow, type MatchCard, type MatchEvent, type MatchNow, type MatchPress, type SentMatch, type Slot } from "@/lib/domain/match-save";
import { pressesOnACard, speaksForAll, type OpenPage } from "@/lib/domain/page-presses";
import type { OrderAnswer, SaveFrom } from "@/lib/domain/save-order";
import { sameMatch } from "@/lib/domain/typed-result";
import type { HoleResult } from "@/lib/domain/types";

/**
 * THE ORDER OF THE PRESSES ON ONE MATCH OF SCORE ENTRY (24 Dec 2026): who won each hole, the two sides' strokes, a Final result and a
 * Clear, all in the page's one count (`domain/page-presses.ts`, which makes every order; the rule is `domain/save-order.ts`). What is
 * shown, sent and said stays `domain/match-save.ts`'s to decide: nothing here holds a match, only which press each hole is.
 *
 * A Final result and a Clear are one press on the whole match, numbered when they are pressed. A result sent again by Save them
 * now goes exactly as it was first sent; applied again on the form, it is a new press.
 *
 * WHAT A CLEAR WAS TO TAKE OFF, its answer lost, was pressed before that Clear, and says so: the next hole goes to the club, and the
 * old card with it does not come back. Save them now is a person asking for that card again, so there it is pressed anew.
 *
 * THE CLUB'S NUMBER IS TAKEN ONLY WITH THE CARD IT BELONGS TO: from an answer that puts that card on the screen. A refusal that says the
 * number and not the card leaves it, for a hole nobody here has seen would then be gone over unasked.
 *
 * AND WHAT AN ANSWER DREW IS SAID IN ONE PLACE (`drawn`, 27 Dec 2026), for the match and for the side's card it was about: a press in the
 * half second after it is judged against what stood there before (`domain/page-presses.ts`).
 */
/** Any answer to a save of the match or of a side's card. `theirs`, `card`: that side's strokes as the club holds them. */
type Answer = OrderAnswer & { ok: boolean; match?: HeldMatch; mayHold?: boolean; theirs?: readonly (number | null)[] };

export type PressesOnAMatch = ReturnType<typeof pressesOnAMatch>;

/** `writeNo` and `cards`: the club's numbers as the page was drawn. A side nobody has a card for takes the match's; none, and no order is said. */
export function pressesOnAMatch(at: { holes: number; writeNo: number | undefined; cards: Readonly<Record<Slot, number | undefined>>; page?: OpenPage }) {
  const { holes, writeNo, cards, page } = at;
  const match = pressesOnACard<HoleResult>({ holes, writeNo, same: Object.is, page });
  const strokes = (no: number | undefined) => pressesOnACard<number>({ holes, writeNo: no ?? writeNo, same: Object.is, page });
  const sides = { A: strokes(cards.A), B: strokes(cards.B) };
  /** The last Final result applied here, with the order it went with. */
  let applied: { match: MatchCard; order: SaveFrom | undefined } | null = null;
  const indexes = (named: readonly number[] | undefined): number[] | undefined => named && holesNamed(named, holes);
  const matchHeard = (order: SaveFrom | undefined, taken: boolean, res: Answer): void =>
    void match.answered(order, taken ? { taken, writeNo: res.match?.writeNo } : { taken, writeNo: res.match?.writeNo, disputed: indexes(res.disputed), readStill: () => false });

  return {
    tapped: (hole: number, value: HoleResult): void => void match.pressed(hole, value),
    typed: (slot: Slot, card: readonly (number | null)[], at: readonly number[]): void => at.forEach((hole) => sides[slot].pressed(hole, card[hole] ?? null)),
    /** Save them now. */
    askedAgain: (now: MatchNow): void => {
      const { again } = waitingNow(now);
      if (again?.off && again.result) applied = null;
      else if (again?.off) match.again(again.card, again.off.filter((hole) => (again.card[hole] ?? null) !== null));
      for (const slot of ["A", "B"] as const) {
        const { now: card, off = [] } = now.sides[slot];
        sides[slot].again(card, off.filter((hole) => (card[hole] ?? null) !== null));
      }
    },
    /** The order a save of the match goes with. `now` is the match once it was pressed. */
    ofTheMatch: (sent: SentMatch, press: MatchPress, now: MatchNow): SaveFrom | undefined => {
      if (sent.result) {
        if (press !== "again" || !applied || !sameMatch(applied.match, sent)) applied = { match: { card: sent.card, result: sent.result }, order: match.whole() };
        return applied.order;
      }
      // Over a Final result the card starts blank: its other holes are not taken off, and no hole of a result was played.
      const overAResult = [now.held, now.typed, ...now.unanswered, ...now.out.map((o) => o.sent)].some((m) => m !== null && m.result !== null);
      return speaksForAll<HoleResult>(match.orderOf(sent.card), sent.card, [now.held.card, ...(overAResult ? [[]] : [])], Object.is);
    },
    /** The order one side's card goes with. */
    ofTheSide: (slot: Slot, now: MatchNow): SaveFrom | undefined => {
      const { now: card, read, said } = now.sides[slot];
      return speaksForAll<number>(sides[slot].orderOf(card), card, [read, said], Object.is);
    },
    clear: (): SaveFrom | undefined => match.whole(),
    /** What was drawn is on the screen now. */
    onScreen: (): void => [match, sides.A, sides.B].forEach((card) => card.onScreen()),
    /** What the desk had seen of who won a hole, where somebody else's answer was drawn there a moment ago. */
    seenOn: match.seenOn,
    /**
     * What came with the club's answer is on the screen (`next`), in place of what was (`was`). Not a match the club holds and this screen has
     * not drawn. Nobody has seen any hole of a match that is somebody else's Final result now, or is one no more, or is blank. And the
     * holes the two cards give by themselves are nobody's to have pressed: the score that gives one is new on its own card.
     */
    drawn: (event: MatchEvent, was: MatchNow, next: MatchNow): void => {
      const side = event.is === "side-taken" || (event.is === "side-refused" && event.theirs) ? event.slot : null;
      if (side) sides[side].drawnOver(was.sides[side].now, next.sides[side].now, []);
      const itsMatchCame = (event.is === "side-refused" || event.is === "answered" || (event.is === "cleared" && event.answer === "refused")) && event.match !== undefined;
      if ((!side && !itsMatchCame) || next.unseen) return;
      const [before, after] = [was.shown, next.shown];
      const another = (before.result !== null || after.result !== null) && !sameMatch(before, after);
      if (another || (after.card.every((h) => h === null) && before.card.some((h) => h !== null))) return match.wholeDrawn();
      const byTheCards = side && !next.held.byHand ? after.card.flatMap((h, hole) => (h === (before.card[hole] ?? null) ? [] : [hole])) : [];
      match.drawnOver(before.card, after.card, byTheCards);
    },
    /** What a side's save names as read, and the cards one of tapped holes says it may have started from: with an order, what the desk had seen. */
    sideAsSeen: (slot: Slot, order: SaveFrom | undefined, read: (number | null)[]): (number | null)[] => (order ? sides[slot].readAsSeen(read) : read),
    startedAsSeen: (order: SaveFrom | undefined, from: HoleResult[][], { held }: MatchNow): HoleResult[][] => {
      if (!order) return from;
      const beneath = cardBeneath(held);
      const isBeneath = (card: HoleResult[]) => beneath !== null && Array.from({ length: holes }, (_, i) => (card[i] ?? null) === (beneath[i] ?? null)).every(Boolean);
      return from.map((card) => (isBeneath(card) ? card : match.readAsSeen(card)));
    },
    matchAnswered: (order: SaveFrom | undefined, res: Answer): void => matchHeard(order, res.ok, res),
    /** `read`: the card that save had read. Answers with the holes still somebody else's to say, by index: not always all the club named (`answered`). */
    sideAnswered: (slot: Slot, order: SaveFrom | undefined, res: Answer, read: readonly (number | null)[]): number[] => {
      const { theirs } = res;
      const writeNo = res.ok || theirs !== undefined ? res.writeNo : undefined;
      const readStill = (hole: number) => theirs !== undefined && (read[hole] ?? null) === (theirs[hole] ?? null);
      const ask = sides[slot].answered(order, res.ok || res.mayHold === true ? { taken: true, writeNo } : { taken: false, writeNo, disputed: indexes(res.disputed), readStill });
      // The match those strokes make, or that stands over them, is on the screen as well.
      matchHeard(undefined, false, { ok: false, match: res.match });
      return ask;
    },
    /** Taken, nothing pressed before it is on the match, and each side's card starts from it. */
    cleared: (res: Answer): void => {
      if (!res.ok) return matchHeard(undefined, false, { ok: false, match: res.match });
      applied = null;
      for (const card of [match, sides.A, sides.B]) {
        card.replaced();
        card.answered(undefined, { taken: true, writeNo: res.match?.writeNo ?? res.writeNo });
      }
    },
    /** Worked out again for another course: the answer says no number, so no order is said of the match until one does. */
    courseChanged: (): void => {
      applied = null;
      match.replaced();
      match.takeUp(undefined, []);
    },
    /** What this device kept is on the screen, and says no order: it goes as it always did, until the club has taken it. */
    found: (part: Slot | "match"): void => void (part === "match" ? match : sides[part]).takeUp(undefined, []),
    /** The holes a save did not write for being older than what the club holds, where that was the last press on them here. `off`: what a Clear took. */
    notWritten: (part: Slot | "match", save: { order: SaveFrom | undefined; sent: readonly (AnyHole | null)[]; stands: readonly (AnyHole | null)[]; notIn: readonly number[] | undefined; off: readonly number[] }): SaidOver[] => {
      const { order, sent, stands, notIn, off } = save;
      const last = part === "match" ? match.isLast : sides[part].isLast;
      return (indexes(notIn) ?? []).flatMap((index): SaidOver[] => {
        const [mine, now] = [sent[index] ?? null, stands[index] ?? null];
        return off.includes(index) || sameHole(mine, now) || !last(order, index) ? [] : [{ index, mine, now }];
      });
    },
  };
}
