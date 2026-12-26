import { orderOnACopy, type SaveFrom, type SavedCell } from "@/lib/domain/save-order";

/**
 * THE ORDER A PAGE SAYS ITS PRESSES IN (24 Dec 2026): the one maker of `from`, whose rule and three parts are in
 * `domain/save-order.ts`. Every card a phone keeps asks here, and nothing else makes one.
 *
 * A PAGE has one name and ONE COUNT OF PRESSES, for a match and every card beside it, never begun again while the page is open:
 * both are this module's own, so opening another match in the same page goes on from the last press. The name is made at the
 * first press, never while the page is drawn.
 *
 * A PRESS IS NUMBERED IN THE HANDLER OF THE TAP (`pressed`, `again`, `whole`), never where the card is sent: that is what makes it
 * the person's. A hole nobody pressed has none, and is never written. A press is one of its own value: where the card now holds
 * another for that hole (the club's was taken), it is a press no more.
 *
 * `seen` is the number of the club's card when the oldest press still to be heard of was made, so a hole somebody wrote after it
 * is asked about however it looks. Heard of, a press asks nothing more; it stays among the numbers, so its answer can be known.
 *
 * WHERE THE CLUB'S NUMBER WAS NEVER GIVEN (a page drawn before this, the desk) no order is said, and nothing here changes a thing.
 */

const LETTERS = "abcdefghijklmnopqrstuvwxyz0123456789";
const LONG = 16;
/** How far past a kept copy's last press this page counts on: the page that made it may have pressed since, on another card. */
export const PAST_A_COPY = 1000;

function newName(): string {
  const bytes = new Uint8Array(LONG);
  // Not on a page that is not served over https in an old browser: a name that is only unlikely to be another page's will do.
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") crypto.getRandomValues(bytes);
  else for (let i = 0; i < LONG; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => LETTERS[b % LETTERS.length]).join("");
}

export interface OpenPage {
  name: () => string;
  /** The number of one press: one more than the last, on whatever card that was. */
  next: () => number;
  /** Go on from this number at least. Never back. */
  past: (press: number) => void;
}
export function openPage(): OpenPage {
  let name = "";
  let last = 0;
  return {
    name: () => (name ||= newName()),
    next: () => (last += 1),
    past: (press) => {
      last = Math.max(last, press);
    },
  };
}
/** This page. */
const HERE = openPage();

interface Press<C extends SavedCell> {
  no: number;
  /** The club's number when it was made. */
  asOf: number;
  said: C | null;
  /** The club has answered that it has it. */
  heard: boolean;
}

export type PressesOnACard<C extends SavedCell> = ReturnType<typeof pressesOnACard<C>>;

/**
 * An order, where it speaks for every hole of the card that needs it. A hole nobody pressed is left out by the club, so where one
 * says something none of the cards in `known` says (what was read, what the club last said), the save goes with no order and is
 * judged as it always was, rather than have that hole left out and nobody told.
 */
export function speaksForAll<C extends SavedCell>(order: SaveFrom | undefined, cells: readonly (C | null)[], known: readonly (readonly (C | null)[])[], same: (a: C | null, b: C | null) => boolean): SaveFrom | undefined {
  if (order === undefined) return undefined;
  const { n: numbers } = order;
  const nobodys = (i: number): boolean => known.some((card) => same(cells[i] ?? null, card[i] ?? null));
  return numbers.every((no, i) => no !== null || nobodys(i)) ? order : undefined;
}

/** One card's presses. `writeNo`: the club's number for it as it was drawn; none, and it says no order. */
export function pressesOnACard<C extends SavedCell>(card: { holes: number; writeNo: number | undefined; same: (a: C | null, b: C | null) => boolean; page?: OpenPage }) {
  const { holes, same, page = HERE } = card;
  let clubNo = card.writeNo;
  /** The name this card's presses go under: the page's, or that of a copy that was taken up. */
  let name: string | null = null;
  /** A copy that says no order is on this card and not answered for: its holes would read as pressed by nobody, so none is said. */
  let unsaid = false;
  let presses: (Press<C> | null)[] = new Array<Press<C> | null>(holes).fill(null);
  const one = (hole: number, value: C | null): void => {
    if (clubNo === undefined || hole < 0 || hole >= holes) return;
    presses[hole] = { no: page.next(), asOf: clubNo, said: value, heard: false };
  };
  /** The presses that are still what this card says. */
  const standing = (cells: readonly (C | null)[]) => presses.map((press, i) => (press !== null && same(press.said, cells[i] ?? null) ? press : null));
  const saidBy = (these: readonly (Press<C> | null)[]): SaveFrom | undefined => {
    if (clubNo === undefined || unsaid) return undefined;
    const waiting = these.flatMap((press) => (press !== null && !press.heard ? [press.asOf] : []));
    return { p: (name ??= page.name()), seen: waiting.length > 0 ? Math.min(...waiting) : clubNo, n: these.map((press) => press?.no ?? null) };
  };
  return {
    /** A person pressed: this hole now says this. Called in the handler of the press. */
    pressed: one,
    /** The person has the club's card in front of them, and says these again (Keep mine) or says the club's (Use theirs): each is a press of its own. Answers whether what it numbered goes with an order. */
    again: (cells: readonly (C | null)[], asked: readonly number[]): boolean => {
      asked.forEach((hole) => one(hole, cells[hole] ?? null));
      return clubNo !== undefined && !unsaid && asked.length > 0;
    },
    /** One press on the whole match, a Final result: called in its handler. */
    whole: (): SaveFrom | undefined => (clubNo === undefined || unsaid ? undefined : { p: (name ??= page.name()), seen: clubNo, n: [page.next()] }),
    /** The order these cells go to the club with, and are kept on the phone with. */
    orderOf: (cells: readonly (C | null)[]): SaveFrom | undefined => {
      if (clubNo === undefined || unsaid) return undefined;
      presses = standing(cells);
      return saidBy(presses);
    },
    /** The same, of cells that may be older than the last press here (a screen that has not been drawn again yet): nothing is let go. */
    orderAsOf: (cells: readonly (C | null)[]): SaveFrom | undefined => saidBy(standing(cells)),
    /** The screen took the club's card in: a hole that changed under its press is that press no more. */
    drawnOver: (was: readonly (C | null)[], now: readonly (C | null)[]): void => {
      const kept = standing(now);
      presses = presses.map((press, i) => (same(was[i] ?? null, now[i] ?? null) ? press : kept[i]));
    },
    /**
     * The club answered a save that went with `sent`. `writeNo`: its number now. Taken, every press that went is in, written or
     * not. Refused with the holes in dispute named, the others that went were judged and are not: nobody has written one since.
     */
    answered: (sent: SaveFrom | undefined, answer: { taken: boolean; writeNo?: number; disputed?: readonly number[] }): void => {
      const { taken, writeNo, disputed } = answer;
      if (clubNo !== undefined && writeNo !== undefined) clubNo = writeNo;
      if (sent === undefined) {
        if (taken) unsaid = false;
        return;
      }
      const { n: numbers } = sent;
      presses = presses.map((press, i) => {
        if (press === null || press.no !== numbers[i]) return press;
        if (taken) return { ...press, heard: true };
        return disputed !== undefined && writeNo !== undefined && !disputed.includes(i) ? { ...press, asOf: writeNo } : press;
      });
    },
    /** Is what went with `sent` still the last press here on that hole? */
    isLast: (sent: SaveFrom | undefined, hole: number): boolean => {
      if (sent === undefined) return false;
      const { n: numbers } = sent;
      return presses[hole] != null && presses[hole]?.no === numbers[hole];
    },
    /** The club holds something else over the whole card (a Final result): nothing pressed here before it is asked about again. */
    replaced: (): void => {
      presses = presses.map(() => null);
      unsaid = false;
    },
    /** A copy found on the phone, laid on this card: its presses are this card's, exactly as they were made. Answers with its order, null where it says none. */
    takeUp: (order: unknown, cells: readonly (C | null)[]): SaveFrom | null => {
      if (clubNo === undefined) return null;
      const made = orderOnACopy(order, holes);
      if (made === null) {
        unsaid = true;
        return null;
      }
      const { p, seen, n: numbers } = made;
      name = p;
      page.past(Math.max(0, ...numbers.map((no) => no ?? 0)) + PAST_A_COPY);
      presses = numbers.map((no, i) => (no === null ? null : { no, asOf: seen, said: cells[i] ?? null, heard: false }));
      return made;
    },
  };
}
