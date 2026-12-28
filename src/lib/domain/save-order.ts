/**
 * WHICH SAVE IS THE NEWER ONE (24 Dec 2026): the one rule for a save that arrives late, for every card a person keeps.
 *
 * A phone with a poor signal sends the same hole twice, and the club may hear the older one last. The three-card compare
 * (`writeWhatChanged`) cannot see it: 4, then 5, then 4 again looks like a hole nobody touched, and a blank somebody made on
 * purpose looks like the blank this phone read. So a save may say its ORDER as well, `from = { p, seen, n }`:
 *   p     the page that sends it: a name it made up when it was opened, 8 to 24 of a-z and 0-9 (a UUID with its hyphens is not one)
 *   seen  the number (`writeNo`) of the card the person had in front of them; for a card nobody has begun, its match's
 *   n     per hole, the number of the person's last press on it; null where nobody pressed. ONE COUNT OF PRESSES PER PAGE, across
 *         a match and all its cards, never begun again while the page keeps its name: a card takes over its match's presses
 *         (`sendsOfANewCard`), so a count begun again for a card would make its first stroke an older press, and not written
 * and the club keeps beside the card, in `sends`, which write put each hole there and what it wrote, and per page the last
 * press it took on each hole. FOR EACH HOLE, THE FIRST LINE THAT FITS (v is sent, s is stored):
 *   1  not pressed                                        never written, whatever the card says
 *   2  this press, or a later one of that page, is in     not written; named to the phone (`notIn`) where s is not v
 *   3  s is v                                             nothing to write; the press is kept
 *   4  s is this page's own last press, or what a press of
 *      it did to the hole over a Final result (`isOwn`)   written
 *   5  s is what the page read, and nobody has written
 *      the hole since the number it had taken in          written
 *   6  anything else                                      the whole save is refused, with the club's card
 * A Final result and a Clear are ONE press on the whole match (`orderOfTheWhole`), judged beside the match's stroke cards.
 *
 * A stamp is believed only while the hole still holds the value it was stamped with. So a writer that knows nothing of this leaves
 * no untruth behind it; but nor is anybody asked about its figure, so every writer of a score says what it wrote, the club's own
 * too (a file of scores, a match worked again from its cards: `stampsOfTheClub`, services/save-order.ts, 27 Dec 2026).
 *
 * A save that says no order is judged by its own door as it always was, and only its stamps are kept (`page: null`).
 * Pure, and every argument is required. `sends` is read and written nowhere else, and never reaches a browser (`lib/db.ts`). The
 * write number does no harm there: it is what a page says it has `seen`, so every door names it in its answer (`OrderAnswer`), and
 * a page that keeps a score sends its order with it (`domain/page-presses.ts`).
 * `one-score-rule-has-one-home.test.ts` refuses a second copy.
 */
export type SavedCell = string | number | null;

/**
 * WHAT A DOOR SAYS OF THE ORDER IN ITS ANSWER, taken or refused. The holes are the numbers on the card.
 *   writeNo   the card's write number now: what the page says it has seen from here on. Absent where no card was read.
 *   notIn     taken, but the press here on these is an older one than what the card holds: not written (line 2)
 *   disputed  refused, and these are why (line 6). A hole cleared again since looks as the page read it, so only this says it.
 *   clearedByTheClub  refused, and every hole in dispute was cleared by the club with the round: the door's words say so.
 */
export type OrderAnswer = { writeNo?: number; notIn?: number[]; disputed?: number[]; clearedByTheClub?: true; /** Of `notIn`, the holes where what stands is this same page's own later score on a stroke card: drawn, and nothing said (`ownLaterScore`). A tapped match's doors hand it on themselves. */ own?: number[] };

/** Those out of a writer's answer, for its door to hand on: every door names what it was told, and nothing it was not. */
export const ordered = ({ writeNo, notIn, disputed, clearedByTheClub }: OrderAnswer): OrderAnswer => ({
  ...(writeNo !== undefined ? { writeNo } : {}),
  ...(notIn ? { notIn } : {}),
  ...(disputed ? { disputed } : {}),
  ...(clearedByTheClub ? { clearedByTheClub } : {}),
});

/** A save's order as it was posted, once it is known to be one. */
export interface SaveFrom {
  p: string;
  seen: number;
  n: (number | null)[];
}

/** The page a save came from, as the club keeps it (`pageOf`, services/save-order.ts): never the name it was sent with. */
export interface Page {
  /** `<writer>.<page>`. */
  key: string;
  seen: number;
  n: readonly (number | null)[];
}

interface Stamp {
  no: number;
  value: SavedCell;
  /**
   * Only on a match's hole that a STROKE CARD moved (`sendsOfAMovedCard`): the number of the Clear the hole was under when it
   * moved, 0 for none. Such a stamp says a score was written, never that the hole was cleared, whatever `value` is: the match
   * holds nothing on a hole until both sides have a card, and a whole card in would otherwise read as a Clear.
   */
  under?: number;
}
interface Taken {
  key: string;
  /** Per hole, the last press taken, 0 for none. Negative once the hole holds something else than that press said. */
  last: readonly number[];
  /** The number of the write in which this page took a Final result off, or put one back, with a press on one hole (`isOwn`). None: it never did. */
  over?: number;
}
/** What `sends` holds. */
export interface Sends {
  holes: readonly (Stamp | null)[];
  /** The page heard longest ago first. */
  pages: readonly Taken[];
}

const MOST_SEEN = 1_000_000_000;
const MOST_PRESSES = 1_000_000;
const PAGE_NAME = /^[a-z0-9]{8,24}$/;
/** How many pages a card remembers, and how many of them may be one writer's. */
export const PAGES_KEPT = 32;
export const PAGES_OF_ONE_WRITER = 8;

const wholeWithin = (v: unknown, least: number, most: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= least && v <= most;

/** The order a save was posted with: "none" where it says none, "bad" where it is not one. Its save is then judged with none, and never refused for it. */
export function cleanSaveFrom(raw: unknown, holes: number): SaveFrom | "none" | "bad" {
  if (raw === undefined || raw === null) return "none";
  if (typeof raw !== "object") return "bad";
  const { p, seen, n } = raw as { p?: unknown; seen?: unknown; n?: unknown };
  if (typeof p !== "string" || !PAGE_NAME.test(p) || !wholeWithin(seen, 0, MOST_SEEN) || !Array.isArray(n) || n.length > holes) return "bad";
  const presses: (number | null)[] = [];
  for (let i = 0; i < holes; i += 1) {
    const press: unknown = n[i] ?? null;
    if (press !== null && !wholeWithin(press, 1, MOST_PRESSES)) return "bad";
    presses.push(press);
  }
  return { p, seen, n: presses };
}

/** The order a copy kept on a phone was made with, or null where it says none that can be read: a copy from a page before this. */
export function orderOnACopy(raw: unknown, holes: number): SaveFrom | null {
  const order = cleanSaveFrom(raw, holes);
  return typeof order === "string" ? null : order;
}

/** The number of each hole's last press, as an order that was posted or kept with a copy says it: null for a hole nobody pressed, and null for the lot where it says none that can be read. */
export function lastPresses(raw: unknown, holes: number): readonly (number | null)[] | null {
  return orderOnACopy(raw, holes)?.n ?? null;
}

const isCell = (v: unknown): v is SavedCell => v === null || typeof v === "string" || typeof v === "number";

/** The column as it is stored, fitted to the round. Never throws: what cannot be read is nothing known. */
export function readSends(column: unknown, holes: number): Sends {
  let raw: unknown = null;
  try {
    raw = typeof column === "string" && column !== "" ? JSON.parse(column) : null;
  } catch {
    raw = null;
  }
  const { h, p } = (typeof raw === "object" && raw !== null ? raw : {}) as { h?: unknown; p?: unknown };
  const stamps: unknown[] = Array.isArray(h) ? h : [];
  const pages: unknown[] = Array.isArray(p) ? p : [];
  return {
    holes: Array.from({ length: holes }, (_, i): Stamp | null => {
      const s = stamps[i];
      if (!Array.isArray(s) || !wholeWithin(s[0], 0, Number.MAX_SAFE_INTEGER) || !isCell(s[1])) return null;
      return wholeWithin(s[2], 0, Number.MAX_SAFE_INTEGER) ? { no: s[0], value: s[1], under: s[2] } : { no: s[0], value: s[1] };
    }),
    pages: pages.flatMap((one): Taken[] => {
      if (!Array.isArray(one) || typeof one[0] !== "string" || !Array.isArray(one[1])) return [];
      const last: unknown[] = one[1];
      const over: unknown = one[2];
      return [{ key: one[0], last: Array.from({ length: holes }, (_, i) => (wholeWithin(last[i], -MOST_PRESSES, MOST_PRESSES) ? (last[i] as number) : 0)), ...(wholeWithin(over, 1, Number.MAX_SAFE_INTEGER) ? { over } : {}) }];
    }),
  };
}

/** The column to store. "" while nothing is known. */
export function sendsColumn(sends: Sends): string {
  if (sends.pages.length === 0 && sends.holes.every((s) => s === null)) return "";
  return JSON.stringify({ h: sends.holes.map((s) => (s ? (s.under === undefined ? [s.no, s.value] : [s.no, s.value, s.under]) : 0)), p: sends.pages.map((t) => (t.over === undefined ? [t.key, t.last] : [t.key, t.last, t.over])) });
}

const takenOf = (sends: Sends, page: Page): Taken | undefined => sends.pages.find((t) => t.key === page.key);
const lastOf = (sends: Sends, page: Page): readonly number[] => takenOf(sends, page)?.last ?? [];
/**
 * Does the hole hold what this page's last press on it said (line 4)? Or what its press on another hole did to it: a hole pressed
 * over a Final result takes the whole result off, and the page that did it was told that somebody else had changed the match when
 * it put the result back (26 Dec 2026). Those holes carry the number of that write (`over`) until anybody writes them again. They
 * were not pressed, so `last` says nothing of them: a score of that page's still on its way to one is no older press.
 */
const isOwn = (sends: Sends, page: Page, hole: number, stored: SavedCell): boolean => {
  const stamp = sends.holes[hole] ?? null;
  const taken = takenOf(sends, page);
  return stamp !== null && taken !== undefined && stamp.value === stored && ((taken.last[hole] ?? 0) > 0 || stamp.no === taken.over);
};
/** Has anybody written the hole since the number the page had taken in? A card on a lower number than that is another card: begun again since. */
const writtenSince = (stamp: Stamp | null, seen: number, writeNo: number): boolean => seen > writeNo || (stamp !== null && stamp.no > seen);

export type Judged =
  | {
      ok: true;
      /** The holes to write, by index: lines 4 and 5. */
      write: number[];
      /** The holes whose press is taken now: those, and line 3's. */
      took: number[];
      /** The holes whose press is an old one and says something else than the card does: line 2's. */
      notIn: number[];
    }
  /** Line 6: these holes are in dispute, and nothing is written. */
  | { ok: false; disputed: number[] };

/** THE RULE, over one card. The cells are whatever the card's own holes are, compared with `===`. */
export function judgeSave(input: {
  page: Page;
  /** The card's write number now, and what is kept beside it. */
  writeNo: number;
  sends: Sends;
  sent: readonly SavedCell[];
  stored: readonly SavedCell[];
  /** The card the page read, or null where it read another card than this one and cannot say which hole. */
  read: readonly SavedCell[] | null;
}): Judged {
  const { page, writeNo, sends, sent, stored, read } = input;
  const last = lastOf(sends, page);
  const write: number[] = [];
  const took: number[] = [];
  const notIn: number[] = [];
  const disputed: number[] = [];
  for (let i = 0; i < stored.length; i += 1) {
    const press = page.n[i] ?? null;
    if (press === null) continue; // 1
    const v = sent[i] ?? null;
    const s = stored[i] ?? null;
    const before = last[i] ?? 0;
    const stamp = sends.holes[i] ?? null;
    if (Math.abs(before) >= press) {
      if (s !== v) notIn.push(i); // 2
      continue;
    }
    if (s === v) {
      took.push(i); // 3
      continue;
    }
    const asRead = read !== null && (read[i] ?? null) === s && !writtenSince(stamp, page.seen, writeNo);
    if (isOwn(sends, page, i, s) || asRead) {
      write.push(i); // 4 and 5
      took.push(i);
    } else disputed.push(i); // 6
  }
  return disputed.length > 0 ? { ok: false, disputed } : { ok: true, write, took, notIn };
}

/** The number of the one press that is on every hole: the last the page counted. Null where it counted none. */
export function pressOnTheWhole(page: Page): number | null {
  const presses = page.n.filter((n): n is number => n !== null);
  return presses.length > 0 ? Math.max(...presses) : null;
}

/**
 * THE SAME RULE for one press on the whole match, a Final result or a Clear. "older": this press, or a later one of that page
 * on any hole, is in already, so nothing is written (line 2). "since": somebody else has written a hole since the number the
 * page had taken in (line 6). "next": neither, and what the match may hold is the door's own question, asked as before.
 *
 * `cards`: what is kept beside each stroke card of the match. A stroke score moves its hole of the match in nobody's name
 * (`sendsOfAMovedCard`), so a person who scored a hole and pressed Clear before the club had answered was told that somebody
 * else had changed the match (25 Dec 2026): that hole is their own too (`movedByItsOwnCard`).
 */
export function orderOfTheWhole(input: { page: Page; press: number; writeNo: number; sends: Sends; stored: readonly SavedCell[]; cards: readonly Sends[] }): "older" | "since" | "next" {
  const { page, press, writeNo, sends, stored, cards } = input;
  const last = lastOf(sends, page);
  if (last.some((n) => Math.abs(n) >= press)) return "older";
  const since = sends.holes.some(
    (stamp, i) => writtenSince(stamp, page.seen, writeNo) && !isOwn(sends, page, i, stored[i] ?? null) && !movedByItsOwnCard(stamp, stored[i] ?? null, cards, page, i),
  );
  return since ? "since" : "next";
}

/**
 * Was this hole of the match moved by a stroke card, and is every score the match's cards hold on it this same page's own last
 * press there? With one that somebody else has put there it is not. The match says no more of who: a card's numbers are its own,
 * so whether the page had heard that one cannot be told, and the press is asked about.
 */
function movedByItsOwnCard(stamp: Stamp | null, stored: SavedCell, cards: readonly Sends[], page: Page, hole: number): boolean {
  if (stamp === null || stamp.under === undefined || stamp.value !== stored) return false;
  const own = cards.filter((card) => (lastOf(card, page)[hole] ?? 0) > 0);
  return own.length > 0 && cards.every((card) => own.includes(card) || (card.holes[hole]?.value ?? null) === null);
}

/** A page's one press, on every hole of the match: what `sendsAfter` is told of a Final result or a Clear. */
export const onEveryHole = (page: Page, press: number, holes: number): Page => ({ ...page, n: new Array<number>(holes).fill(press) });

/**
 * Is what the whole match holds this page's own last press on it? Its next hole then starts from that, whatever it has heard since.
 * A result that page put back is its own with the holes nobody played, which were blank before and are not written again.
 */
export function wholeIsOwn(input: { page: Page; sends: Sends; stored: readonly SavedCell[] }): boolean {
  const over = takenOf(input.sends, input.page)?.over ?? 0;
  const notPlayed = (cell: SavedCell, i: number) => cell === null && (input.sends.holes[i]?.no ?? 0) < over;
  return input.stored.length > 0 && input.stored.every((cell, i) => isOwn(input.sends, input.page, i, cell) || notPlayed(cell, i));
}

/** The pages to go on remembering, the one just heard last: at most eight of one writer's, and thirty-two in all. */
function remembered(pages: readonly Taken[]): Taken[] {
  const writer = (t: Taken) => t.key.split(".")[0];
  const ofOne = new Map<string, number>();
  const kept: Taken[] = [];
  for (const t of [...pages].reverse()) {
    const n = (ofOne.get(writer(t)) ?? 0) + 1;
    ofOne.set(writer(t), n);
    if (n <= PAGES_OF_ONE_WRITER && kept.length < PAGES_KEPT) kept.push(t);
  }
  return kept.reverse();
}

/** What is kept beside the card once a write has landed. */
export function sendsAfter(input: {
  sends: Sends;
  /** The card's write number once this write is in. */
  no: number;
  /** The card before it and after it. A hole that changed is stamped, whoever wrote it. */
  before: readonly SavedCell[];
  after: readonly SavedCell[];
  /** The page that sent it, or null where it says no order. */
  page: Page | null;
  /** The holes whose press it took (`Judged`), by index. */
  took: readonly number[];
  /** One press on the whole match: every hole is stamped, changed or not. */
  whole: boolean;
}): Sends {
  const { sends, no, before, after, page, took, whole } = input;
  const cell = (card: readonly SavedCell[], i: number): SavedCell => card[i] ?? null;
  const holes = after.map((_, i): Stamp | null => {
    const stamp = sends.holes[i] ?? null;
    if (whole || cell(before, i) !== cell(after, i)) return { no, value: cell(after, i) };
    // The same said again: the hole keeps the number it was written at, and is stamped now if nobody known had written it.
    return took.includes(i) && stamp?.value !== cell(after, i) ? { no: stamp?.no ?? 0, value: cell(after, i) } : stamp;
  });
  // What another page's last press said is no longer what the hole holds, wherever the hole was stamped just now.
  const said = (last: readonly number[]) => after.map((_, i) => (holes[i] !== (sends.holes[i] ?? null) ? -Math.abs(last[i] ?? 0) : (last[i] ?? 0)));
  const pages = sends.pages.map((t): Taken => ({ ...t, last: said(t.last) }));
  if (page === null || took.length === 0) return { holes, pages };
  const mine = pages.find((t) => t.key === page.key) ?? { key: page.key, last: after.map(() => 0) };
  // A save writes the holes it pressed and no other, but over a Final result: that comes off, or goes back, as a whole.
  const besides = after.some((_, i) => !took.includes(i) && cell(before, i) !== cell(after, i));
  const heard: Taken = { ...mine, last: mine.last.map((n, i) => (took.includes(i) ? (page.n[i] ?? n) : n)), ...(besides ? { over: no } : {}) };
  return { holes, pages: remembered([...pages.filter((t) => t.key !== page.key), heard]) };
}

/**
 * What a match's first stroke card starts from. A Clear takes the cards away and is kept on the match, so a card begun after it
 * starts from that Clear: a press from before it is an old one there too. Anything else the match holds is who won each hole,
 * and says nothing of a card's strokes: only the presses are taken over.
 */
export function sendsOfANewCard(match: Sends): Sends {
  // A hole a stroke card moved is no Clear; it was under the one it says (`clearedUnder`), and the card begins from that.
  const under = match.holes.map(clearedUnder);
  if (under.length > 0 && under.every((no) => no > 0)) return { holes: under.map((no): Stamp => ({ no, value: null })), pages: match.pages };
  return { holes: match.holes.map(() => null), pages: match.pages.map((t) => ({ key: t.key, last: t.last.map((n) => -Math.abs(n)) })) };
}

/** The number of the Clear a match's hole is under, 0 for none: a hole cleared and not written since, or one a stroke card moved under a Clear. */
function clearedUnder(stamp: Stamp | null): number {
  if (stamp === null) return 0;
  return stamp.under ?? (stamp.value === null ? stamp.no : 0);
}

/* ── A match kept on stroke cards, and a tap or a Final result on it (the late tap, cases 19c and 22, 25 Dec 2026) ─────────
 *
 * A stroke score is a press on its CARD, and the match is worked from the cards afterwards by a writer that says nothing of the
 * order (`storeFromCards`). So the match knew of no press: a page's older tap, still on its way, found the hole as it had read
 * it and was written over that same page's later stroke score; and a tap another phone had made before the score was written
 * over it unasked. Two rules, and nothing of a card's presses is copied onto its match:
 *   A  a tap or a Final result is judged beside the match's cards: that page's later press on ANY card of the match makes
 *      this one the older (`withTheCardsPresses`, line 2). For judging only; what is stored is worked from the match's own.
 *   B  a card that moves a hole says so on its match, in its own transaction (`sendsOfAMovedCard`): the hole is stamped at the
 *      match's next number and is no page's own any more, so a press from before it is asked about (line 6).
 */

/** A page's later press on a card of the match, hole by hole, laid over what the match keeps for that page: never its own (negative). */
export function withTheCardsPresses(match: Sends, cards: readonly Sends[], page: Page): Sends {
  const own = lastOf(match, page);
  const merged = match.holes.map((_, i) => {
    const mine = own[i] ?? 0;
    const later = Math.max(0, ...cards.map((card) => Math.abs(lastOf(card, page)[i] ?? 0)));
    return later > Math.abs(mine) ? -later : mine;
  });
  if (merged.every((n, i) => n === (own[i] ?? 0))) return match;
  return { holes: match.holes, pages: [...match.pages.filter((t) => t.key !== page.key), { ...takenOf(match, page), key: page.key, last: merged }] };
}

/**
 * Is the newer press on this hole that same page's own score, on a stroke card of the match, and still what that card holds?
 * Then the person's own latest entry is on the card and nothing of theirs is lost: the screen draws it, and says nothing (Golf
 * ruling 1, 25 Dec 2026). Where somebody else has changed the card's hole since, it is not: the sentence is said as ever.
 */
export function ownLaterScore(match: Sends, cards: readonly Sends[], page: Page, hole: number): boolean {
  const mine = Math.abs(lastOf(match, page)[hole] ?? 0);
  return cards.some((card) => (lastOf(card, page)[hole] ?? 0) > mine);
}

/**
 * What a match keeps once a stroke card has moved these holes (`moved`, by index: the cells that differ, never the presses).
 * Each is stamped at `no`, the match's next number, with what the match holds there, and is no page's own any more. The stamp
 * carries the Clear the hole was under (`under`), so that it is never read as a Clear itself and a card begun later still starts
 * from that Clear (`sendsOfANewCard`).
 */
export function sendsOfAMovedCard(input: { match: Sends; no: number; holds: readonly SavedCell[]; moved: readonly number[] }): Sends {
  const { match, no, holds, moved } = input;
  const holes = match.holes.map((was, i): Stamp | null => (moved.includes(i) ? { no, value: holds[i] ?? null, under: clearedUnder(was) } : was));
  const pages = match.pages.map((t) => ({ ...t, last: t.last.map((n, i) => (moved.includes(i) ? -Math.abs(n) : n)) }));
  return { holes, pages };
}

/** Did a page's later press reach one of these records (a Clear asks the cards it is about to take away)? */
export function laterPressIsIn(records: readonly Sends[], page: Page, press: number): boolean {
  return records.some((sends) => lastOf(sends, page).some((n) => Math.abs(n) >= press));
}

/* ── What a Clear of a round leaves behind (A082, serious row 49, 24 Dec 2026) ─────────────────────────────────────────
 *
 * WHATEVER A CLEAR TAKES AWAY LEAVES ITS NUMBER BEHIND, AND A CARD BEGUN AFTER IT STARTS FROM THAT NUMBER, CLEARED. A match's
 * cards leave it on the match (above). A card in no match leaves it on its round, under its own key (`Stage.cleared`): only a
 * card that was taken leaves one, so a player who never had a card is told nothing and refused nothing.
 */

/** A card's key on its round: a player's stroke card, or a side's card in no match (the player "" where the side keeps one card). */
export const cardKey = (card: { playerId: string } | { teamId: string; playerId: string }): string =>
  "teamId" in card ? `t:${card.teamId}:${card.playerId}` : `p:${card.playerId}`;

/** A card with every hole cleared at one number, and no page known: what `sendsOfANewCard` knows for a Clear. */
export function clearedAt(no: number, holes: number): Sends {
  return { holes: Array.from({ length: holes }, (): Stamp => ({ no, value: null })), pages: [] };
}

/** The round's column, whatever is in it: each key and the number its Clear was. Never throws: what cannot be read is no mark. */
export function readCleared(column: unknown): Map<string, number> {
  let raw: unknown = null;
  try {
    raw = typeof column === "string" && column !== "" ? JSON.parse(column) : null;
  } catch {
    raw = null;
  }
  const marks = new Map<string, number>();
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return marks;
  for (const [key, no] of Object.entries(raw)) if (wholeWithin(no, 1, Number.MAX_SAFE_INTEGER)) marks.set(key, no);
  return marks;
}

/** The column to store. "" while nothing was cleared. */
export function clearedColumn(marks: ReadonlyMap<string, number>): string {
  return marks.size === 0 ? "" : JSON.stringify(Object.fromEntries(marks));
}

/** What a card nobody has begun starts from: the number its last Clear left, or 0 where none took it. */
export function numberOfANewCard(column: unknown, key: string): number {
  return readCleared(column).get(key) ?? 0;
}

/**
 * A SEND FROM A PAGE OLDER THAN THE CARD'S LAST CLEAR (Golf Product Lead, 25 Dec 2026): the last number that page had seen for the card is
 * below the one the Clear left. A page drawn since is told that number, so it is never below it. False where the send says no order that
 * can be read, or nothing cleared the card. That is all the club knows: when the scores were entered, it does not.
 */
export function fromBeforeAClear(from: unknown, holes: number, column: unknown, key: string): boolean {
  const order = orderOnACopy(from, holes);
  return order !== null && order.seen < numberOfANewCard(column, key);
}

/** Every player whose stroke card a Clear took from the round, and the number it left: what Score entry tells a card nobody has begun since. */
export function numbersLeftForPlayers(column: unknown): Record<string, number> {
  const left: Record<string, number> = {};
  for (const [key, no] of readCleared(column)) if (key.startsWith("p:")) left[key.slice(2)] = no;
  return left;
}

/**
 * THE NUMBER OF ONE CLEAR, for the whole press: one more than the highest card it takes, and than what any of them left before.
 * So it never goes back below a number a page was told, whatever a card begun since was numbered from.
 */
export function numberOfAClear(marks: ReadonlyMap<string, number>, taken: readonly { key: string; writeNo: number }[]): number {
  const numbersTaken = taken.map((card) => card.writeNo);
  const marksTaken = taken.map((card) => marks.get(card.key) ?? 0);
  return Math.max(0, ...numbersTaken, ...marksTaken) + 1;
}

/** Were these holes, by index, left blank by the Clear whose number that is, and by nobody since? `no` 0: no Clear took this card. */
export function leftByAClear(input: { no: number; sends: Sends; stored: readonly SavedCell[]; holes: readonly number[] }): boolean {
  const { no, sends, stored, holes } = input;
  return no > 0 && holes.length > 0 && holes.every((i) => (stored[i] ?? null) === null && sends.holes[i]?.no === no && sends.holes[i]?.value === null);
}
