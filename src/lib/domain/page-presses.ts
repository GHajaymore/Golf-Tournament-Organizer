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
 * `seen` is the number of the club's card the person had in front of them at the oldest press still to be heard of, so a hole somebody
 * wrote after it is asked about however it looks. Heard of, a press asks nothing more; it stays among the numbers, so its answer can be known.
 *
 * A PRESS IS JUDGED AGAINST THE ANSWER THE PERSON HAD SEEN, NOT THE ONE THE PAGE HOLDS (27 Dec 2026). For half a second after an answer
 * of the club draws something else in a hole nobody can have read it: the hole is NOT YET SEEN, and a press there says the club's number
 * from before that draw. What stood there before is kept as well: the card that save names as read shows it (`readAsSeen`, for the
 * door alone), and a button that takes an answer off, and Certify, are read against it (`seenOn`). In this page's memory and nowhere else.
 * A press there that gives the club's own new figure agrees with it: it is said as of the card that brought it, and holds nothing open.
 *
 * WHERE THE CLUB'S NUMBER WAS NEVER GIVEN (a page drawn before this, the desk) no order is said, and nothing here changes a thing.
 */

const LETTERS = "abcdefghijklmnopqrstuvwxyz0123456789";
const LONG = 16;
/** How long something new has to be on the screen before a press can be an answer to it: a figure in a hole, judged here and nowhere else, and the question about two of them (`CardConflict`). */
export const NOT_YET_SEEN_MS = 500;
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
  /** The club's number for the card the person had in front of them when it was made. */
  asOf: number;
  said: C | null;
  /** The club has answered that it has it. */
  heard: boolean;
  /** Said again with the club's card in front of them (Keep mine, Use theirs), and not a score of its own. */
  again: boolean;
}

/** An answer of the club drawn over a hole, and what the person had seen there. */
interface DrawnOver<C extends SavedCell> {
  /** The club's number while `was` was on the screen. */
  asOf: number;
  was: C | null;
  /** The club's figure that was drawn, and its number then. Null where a whole match was drawn: a press on that goes over all of it. */
  now: { value: C | null; no: number } | null;
  /** When it was drawn. Counted from here, never up to a time set beforehand: a clock put back would leave the hole unread for as long as it went back. */
  at: number;
  /** It has been on the screen: the half second runs from there, once. */
  drawn: boolean;
  /** The first press on it since, until the club has judged that press. Asked about it, the hole is one just drawn again, with the question. */
  press: number | null;
  /** The last press on it says the very figure that was drawn. Nothing is left to judge, and no save need go, so this one ends with its half second. */
  agrees: boolean;
}

/** What the club answered a save, as far as its presses go. `disputed`: by index. `readStill`: does the club hold on that hole what this save had read, and is the card not certified? */
export type AnsweredAs = { taken: true; writeNo?: number } | { taken: false; writeNo?: number; disputed?: readonly number[]; readStill: (hole: number) => boolean };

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
  /** The club's number when the screen and the club were last in step: an answer moves `clubNo`, and its card is not always put on the screen. */
  let screenNo = clubNo;
  let fresh: (DrawnOver<C> | null)[] = new Array<DrawnOver<C> | null>(holes).fill(null);
  /** The record of a hole nobody can have read yet, or that was pressed before they could and is not judged. */
  const unseen = (hole: number): DrawnOver<C> | null => {
    const record = fresh[hole] ?? null;
    if (record === null || (record.press !== null && !record.agrees)) return record;
    const since = Date.now() - record.at;
    return since >= 0 && since < NOT_YET_SEEN_MS ? record : null;
  };
  /** Something else is in this hole now. Drawn twice before they could read the first, they have still seen only what was there before it. */
  const drawnIn = (hole: number, was: C | null, now: DrawnOver<C>["now"]): DrawnOver<C> | null => {
    if (screenNo === undefined) return null;
    const { asOf, was: before } = unseen(hole) ?? { asOf: screenNo, was };
    return { asOf, was: before, now, at: Date.now(), drawn: false, press: null, agrees: false };
  };
  const one = (hole: number, value: C | null, asOf: number | undefined = clubNo, again = false): void => {
    if (asOf === undefined || hole < 0 || hole >= holes) return;
    presses[hole] = { no: page.next(), asOf, said: value, heard: false, again };
  };
  /** The presses that are still what this card says. */
  const standing = (cells: readonly (C | null)[]) => presses.map((press, i) => (press !== null && same(press.said, cells[i] ?? null) ? press : null));
  const saidBy = (these: readonly (Press<C> | null)[]): SaveFrom | undefined => {
    if (clubNo === undefined || unsaid) return undefined;
    const waiting = these.flatMap((press) => (press !== null && !press.heard ? [press.asOf] : []));
    return { p: (name ??= page.name()), seen: waiting.length > 0 ? Math.min(...waiting) : clubNo, n: these.map((press) => press?.no ?? null) };
  };
  return {
    /** A person pressed: this hole now says this. Called in the handler of the press. Answers whether anything on this card is still not seen, or not judged since. */
    pressed: (hole: number, value: C | null): boolean => {
      const record = unseen(hole);
      // The figure the club was drawn with is said as of that card: of no older one, and of no later one, which may hold something else by now.
      const agreed = record?.now && same(value, record.now.value) ? record.now : null;
      one(hole, value, agreed?.no ?? record?.asOf);
      const no = presses[hole]?.no ?? null;
      fresh = fresh.map((was, i) => (i === hole ? record && { ...record, press: record.press ?? no, agrees: agreed !== null } : was));
      return fresh.some((_, i) => unseen(i) !== null);
    },
    /** What the person had seen on a hole they cannot have read yet, a blank included. Null: they have seen what it shows. */
    seenOn: (hole: number): { value: C | null } | null => {
      const record = unseen(hole);
      return record !== null && record.press === null ? { value: record.was } : null;
    },
    /** The card a save names as read, for the door alone, and only with an order: what the person had seen on each hole pressed before they could read it. */
    readAsSeen: (read: (C | null)[]): (C | null)[] => {
      const pressedUnread = fresh.map((_, i) => {
        const record = unseen(i);
        return record !== null && record.press !== null ? record : null;
      });
      return pressedUnread.some((record) => record !== null) ? read.map((v, i) => (pressedUnread[i] ?? { was: v }).was) : read;
    },
    /** The person has the club's card in front of them, and says these again (Keep mine) or says the club's (Use theirs): each is a press of its own. Answers whether what it numbered goes with an order. */
    again: (cells: readonly (C | null)[], asked: readonly number[]): boolean => {
      asked.forEach((hole) => one(hole, cells[hole] ?? null, clubNo, true));
      fresh = fresh.map((record, i) => (asked.includes(i) ? null : record));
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
    /**
     * The screen took the club's card in: a hole that changed under its press is that press no more, and is not yet seen. `shown`: the
     * holes the person chose for themselves, with both figures in front of them. Called only where that card really is put on the screen.
     */
    drawnOver: (was: readonly (C | null)[], now: readonly (C | null)[], shown: readonly number[]): void => {
      const kept = standing(now);
      const stays = (i: number) => same(was[i] ?? null, now[i] ?? null);
      presses = presses.map((press, i) => (stays(i) ? press : kept[i]));
      fresh = fresh.map((record, i) => (shown.includes(i) ? null : stays(i) ? record : drawnIn(i, was[i] ?? null, clubNo === undefined ? null : { value: now[i] ?? null, no: clubNo })));
      screenNo = clubNo;
    },
    /** Somebody else's Final result or Clear is on the screen: every hole is not yet seen, the ones it left as they were too, and a press starts from blank. */
    wholeDrawn: (): void => {
      fresh = fresh.map((_, i) => {
        const record = drawnIn(i, null, null);
        return record && { ...record, was: null };
      });
      screenNo = clubNo;
    },
    /** What was drawn is on the screen now, however long the answer took to get there: the half second is counted from here, once. */
    onScreen: (): void => {
      if (fresh.every((record) => record === null || record.drawn)) return;
      const at = Date.now();
      fresh = fresh.map((record) => (record === null || record.drawn ? record : { ...record, drawn: true, at }));
    },
    /**
     * The club answered a save that went with `sent`. `writeNo`: its number now. Taken, every press that went is in, written or
     * not. Refused with the holes in dispute named, the others that went were judged and are not: nobody has written one since.
     *
     * ANSWERS WITH THE HOLES TO ASK THE PERSON ABOUT, which are not always all the club names. A save says one number for every hole, the
     * older one where a press on it was made on a figure nobody had read: a hole they had answered about already (Keep mine) is then
     * named again. Pressed as of the club's card as it is now, and the club holding there what that save had read, it is not put to them twice.
     * Nor is a score made over a figure they had read, whatever has been written since: left out here it keeps its own number, nothing of a
     * refused save is written, and the next one says that number. Where somebody has written the hole after all, it is asked about then.
     * One made over a figure they had NOT read is never left out: where the figure came with no number of its own, nothing later would show it.
     */
    answered: (sent: SaveFrom | undefined, answer: AnsweredAs): number[] => {
      const { taken, writeNo } = answer;
      const disputed = answer.taken ? undefined : answer.disputed;
      if (clubNo !== undefined && writeNo !== undefined) clubNo = writeNo;
      if (sent === undefined) {
        if (taken) unsaid = false;
        return [...(disputed ?? [])];
      }
      const { n: numbers, seen } = sent;
      const answeredAlready = (hole: number): boolean => {
        const press = presses[hole] ?? null;
        if (answer.taken || press === null || writeNo === undefined || press.no !== numbers[hole] || seen >= press.asOf) return false;
        if (fresh[hole] && fresh[hole].press !== null && !fresh[hole].agrees) return false;
        return (press.again ? press.asOf === writeNo : press.asOf <= writeNo) && answer.readStill(hole);
      };
      const ask = (disputed ?? []).filter((hole) => !answeredAlready(hole));
      const judged = taken || (writeNo !== undefined && disputed !== undefined);
      if (judged) {
        fresh = fresh.map((record, i) => {
          if (record === null || record.press === null || (numbers[i] ?? -1) < record.press) return record;
          // Asked about: the figure is not read until the question has been on the screen as long (`onScreen` counts it from there, and it
          // counts for nothing before), so the same hole pressed again at once is no answer. What they see there now is their own.
          return ask.includes(i) ? { ...record, was: presses[i]?.said ?? null, at: -Infinity, drawn: false, press: null, agrees: false } : null;
        });
      }
      presses = presses.map((press, i) => {
        if (press === null || press.no !== numbers[i]) return press;
        if (taken) return { ...press, heard: true };
        return disputed !== undefined && writeNo !== undefined && !disputed.includes(i) ? { ...press, asOf: writeNo } : press;
      });
      return ask;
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
      fresh = fresh.map(() => null);
      unsaid = false;
    },
    /** A copy found on the phone, laid on this card: its presses are this card's, exactly as they were made. Answers with its order, null where it says none. */
    takeUp: (order: unknown, cells: readonly (C | null)[]): SaveFrom | null => {
      if (clubNo === undefined) return null;
      fresh = fresh.map(() => null);
      const made = orderOnACopy(order, holes);
      if (made === null) {
        unsaid = true;
        return null;
      }
      const { p, seen, n: numbers } = made;
      name = p;
      page.past(Math.max(0, ...numbers.map((no) => no ?? 0)) + PAST_A_COPY);
      presses = numbers.map((no, i) => (no === null ? null : { no, asOf: seen, said: cells[i] ?? null, heard: false, again: false }));
      return made;
    },
  };
}
