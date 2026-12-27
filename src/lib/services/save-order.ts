import "server-only";
import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { firstHoleForRound, holeNumber } from "@/lib/domain/hole-number";
import { asDrawn, type Sides } from "@/lib/domain/drawn-as-seen";
import { asRead, holesIn, type MatchStands } from "@/lib/domain/match-started-from";
import {
  cleanSaveFrom,
  clearedAt,
  clearedColumn,
  laterPressIsIn,
  leftByAClear,
  numberOfAClear,
  numberOfANewCard,
  onEveryHole,
  orderOfTheWhole,
  pressOnTheWhole,
  readCleared,
  readSends,
  sendsAfter,
  sendsColumn,
  sendsOfAMovedCard,
  sendsOfANewCard,
  type Page,
  type SavedCell,
  type Sends,
} from "@/lib/domain/save-order";

/**
 * THE PAGE A SAVE SAYS IT CAME FROM, read at the door (`domain/save-order.ts` holds the rule).
 *
 * A page names itself, so its name means something only beside the person who sent it: the club keeps the two together, and
 * never as they were sent. A save whose order cannot be read is judged with none, as a page from before this is; it is never
 * refused for it, and the fault is logged.
 */
export interface SaidOrder {
  /** `from`, whatever was posted. */
  from: unknown;
  /** Who is sending: `writerOf`, or a round code's own player. */
  writer: string;
}

/** The signed-in person, or the guest a player link speaks for, as the writer of a page's saves. */
export function writerOf(session: { userId: string; email: string; guest?: { playerId: string } | null }): string {
  if (session.guest) return `player:${session.guest.playerId}`;
  return session.userId ? `user:${session.userId}` : `mail:${session.email.toLowerCase()}`;
}
/** The player a round code's phone is keeping score as. */
export const codeWriter = (session: { playerId: string }): string => `player:${session.playerId}`;

const short = (text: string, size: number): string => createHash("sha256").update(text).digest("hex").slice(0, size);

/** The page, or null where the save says no order. `card` is the match's or the round's id, for the log. */
export function pageOf(said: SaidOrder | undefined, holes: number, card: string): Page | null {
  if (said === undefined) return null;
  const from = cleanSaveFrom(said.from, holes);
  if (from === "bad") console.warn(`[save-order] ${card}: a save's order could not be read, and it was judged without one`);
  if (from === "bad" || from === "none") return null;
  return { key: `${short(said.writer, 8)}.${short(`${said.writer} ${from.p}`, 10)}`, seen: from.seen, n: from.n };
}

/** The holes an answer names, by the number on the card, and one line in the log. Nothing where there is none. */
export function namedNotIn(card: string, notIn: readonly number[], firstHole: number): { notIn?: number[] } {
  if (notIn.length === 0) return {};
  const holes = notIn.map((i) => holeNumber(i, firstHole));
  console.info(`[save-order] ${card}: line 2, an older press was not written: holes ${holes.join(", ")}`);
  return { notIn: holes };
}

/** Of the holes not written, those where what stands is that page's own later score (`ownLaterScore`), by the number on the card: its screen says nothing of them. */
export const namedOwn = (own: readonly number[], firstHole: number): { own?: number[] } => (own.length === 0 ? {} : { own: own.map((i) => holeNumber(i, firstHole)) });

/** The holes a refusal is about, by the number on the card. */
export const namedDisputed = (disputed: readonly number[], firstHole: number): { disputed: number[] } => ({ disputed: disputed.map((i) => holeNumber(i, firstHole)) });

/**
 * A write that says no order is judged by its door's own question, which asks nothing of the presses. So where it missed because a
 * press came in and nothing else of the row moved, it is right as it stands, over the presses as they are now (24 Dec 2026).
 * `columns`: everything else the write named, as it was read.
 */
const pressesAlone = (was: { sends: string }, now: { sends: string } | null, columns: object): boolean =>
  now !== null && now.sends !== was.sends && Object.entries(columns).every(([column, value]) => (now as Record<string, unknown>)[column] === value);
/** Of a match. */
export const onlyAPressCame = <R extends { sends: string } & MatchStands>(was: R, now: R | null): now is R => pressesAlone(was, now, asRead(was));
/** Of a stroke card. */
export const onlyAPressOnTheCard = <C extends { sends: string; strokes: string; pickUpMarks: string | null; status: string }>(was: C, now: C | null): now is C =>
  pressesAlone(was, now, { strokes: was.strokes, pickUpMarks: was.pickUpMarks, status: was.status });

/** A card as its writer read it: the number of its last write, what is kept of its presses, and its holes. */
export interface CardInOrder {
  writeNo: number;
  sends: Sends;
  before: readonly SavedCell[];
}

/** What a write of that card says of its order: the number moved on where a hole changed, and whose press each one was. */
export function stampsOf(card: CardInOrder, after: readonly SavedCell[], page: Page | null, took: readonly number[]): { sends: string; writeNo?: { increment: 1 } } {
  const sends = sendsColumn(sendsAfter({ sends: card.sends, no: card.writeNo + 1, before: card.before, after, page, took, whole: false }));
  return after.some((v, i) => v !== (card.before[i] ?? null)) ? { sends, writeNo: { increment: 1 } } : { sends };
}

/**
 * What signing a card writes of its order (Rule 3.3b, 26 Dec 2026): the player has said every hole of it, so it is a press on them
 * all, as a Clear is. A score pressed before it and still on its way is then an older one (line 2), and a page that has not heard
 * the number is asked (line 6). The figures stay as they are: signed on hole 7 for a 4, the card took a 5 from before it.
 */
export const stampsOfTheWhole = (card: CardInOrder): { sends: string; writeNo: { increment: 1 } } => ({
  sends: sendsColumn(sendsAfter({ sends: card.sends, no: card.writeNo + 1, before: card.before, after: card.before, page: null, took: [], whole: true })),
  writeNo: { increment: 1 },
});

/** The card's number once that write is in: moved on where a hole changed. */
export const numberAfter = (card: CardInOrder, after: readonly SavedCell[]): number => (after.some((v, i) => v !== (card.before[i] ?? null)) ? card.writeNo + 1 : card.writeNo);

/** The same, for the first write of a card: its number goes on from what it starts from, so it is never one the match or a card before it had. */
export const stampsOfTheFirst = (card: CardInOrder, after: readonly SavedCell[], page: Page | null, took: readonly number[]): { sends: string; writeNo: number } => ({
  sends: stampsOf(card, after, page, took).sends,
  writeNo: card.writeNo + 1,
});

/**
 * A SCORE THE CLUB PUTS THERE ITSELF, FROM NO PAGE (27 Dec 2026): a file of scores, a match worked again from its cards, an entry put
 * back, a league's halved match. Each changed the figure and said nothing of it, so a phone whose press was made on the older figure
 * found no write since the one it had seen, and its save went over the club's with nobody asked. How each says it:
 *   holes   each hole whose figure changed, as an ordinary save's do
 *   whole   every hole, changed or not: a Final result stands over all of them
 *   worked  each hole whose result changed, kept under the Clear it was under: a match worked again is no Clear, whatever is blank after
 * One put over the whole match that leaves every hole blank (a concession put back, with no hole of its own) is no Clear either.
 * What changes nothing stamps nothing, and nobody is asked about it.
 */
export type PutByTheClub = "holes" | "whole" | "worked";
export function stampsOfTheClub(card: CardInOrder, after: readonly SavedCell[], how: PutByTheClub): { sends: string; writeNo?: { increment: 1 } } {
  if (how === "holes") return stampsOf(card, after, null, []);
  const no = card.writeNo + 1;
  if (how === "whole" && after.some((v) => v !== null)) {
    return { sends: sendsColumn(sendsAfter({ sends: card.sends, no, before: card.before, after, page: null, took: [], whole: true })), writeNo: { increment: 1 } };
  }
  const moved = after.flatMap((v, i) => (how === "whole" || v !== (card.before[i] ?? null) ? [i] : []));
  const sends = sendsColumn(sendsOfAMovedCard({ match: card.sends, no, holds: after, moved }));
  return moved.length > 0 ? { sends, writeNo: { increment: 1 } } : { sends };
}

/** The same, for a card a file begins. One with no figure on it is a blank card given out (`blankCardFrom`), and stays at the number it starts from. */
export const stampsOfTheClubsFirst = (starts: { writeNo: number; sends: Sends }, after: readonly SavedCell[]): { sends: string; writeNo: number } =>
  after.some((v) => v !== null) ? stampsOfTheFirst({ ...starts, before: [] }, after, null, []) : { writeNo: starts.writeNo, sends: sendsColumn(starts.sends) };

/** What a write of the club's own reads of a match to stamp it, and the match in the order of its writes, as its row was read. */
export const IN_ORDER = { holes: true, writeNo: true, sends: true } as const;
export const matchInOrder = (row: { writeNo: number; sends: string; holes: string }, holes: number): CardInOrder => ({
  writeNo: row.writeNo,
  sends: readSends(row.sends, holes),
  before: holesIn(row.holes),
});

/** Where a card nobody has begun is: in a match, or in no match, under its key on its round (`cardKey`, `domain/save-order.ts`). */
export type NewCardOf = { matchId: string } | { stageId: string; key: string };

/**
 * What a card nobody has begun starts from. In a match: the match's number and its last Clear (`sendsOfANewCard`). In no match:
 * the number its last Clear left on the round, with every hole cleared at it (A082), or nothing where no Clear ever took it.
 * ASKED ONLY ONCE THE CARD IS KNOWN TO BE MISSING, never before it is looked for: a save that found no card while the round
 * was scored and cleared would otherwise be judged against a round nobody had cleared, and written.
 */
export async function orderOfANewCard(db: Pick<typeof prisma, "match" | "stage">, where: NewCardOf, holes: number): Promise<{ writeNo: number; sends: Sends }> {
  if ("matchId" in where) {
    const match = where.matchId ? await db.match.findUnique({ where: { id: where.matchId }, select: { writeNo: true, sends: true } }) : null;
    return { writeNo: match?.writeNo ?? 0, sends: sendsOfANewCard(readSends(match?.sends, holes)) };
  }
  const stage = await db.stage.findUnique({ where: { id: where.stageId }, select: { cleared: true } });
  const n = numberOfANewCard(stage?.cleared, where.key);
  if (n === 0) return { writeNo: 0, sends: readSends("", holes) };
  return { writeNo: n, sends: clearedAt(n, holes) };
}

/** A first card was begun from a number its round no longer says: a Clear landed between its judging and its write. Nothing of it is kept. */
export class ClearedSince extends Error {}

/** Either client: a writer's own, or the transaction its write is already in. */
type CardDb = Prisma.TransactionClient | typeof prisma;

/** The insert, and the round asked again after it, on one transaction: thrown out of where the round has been cleared since. */
async function madeUnlessClearedSince(
  tx: Prisma.TransactionClient,
  where: { stageId: string; key: string },
  from: number,
  make: (tx: Prisma.TransactionClient) => Promise<{ count: number }>,
): Promise<boolean> {
  const made = await make(tx);
  if (made.count === 0) return false;
  const stage = await tx.stage.findUnique({ where: { id: where.stageId }, select: { cleared: true } });
  if (numberOfANewCard(stage?.cleared, where.key) !== from) throw new ClearedSince();
  return true;
}

/**
 * THE FIRST WRITE OF A CARD IN NO MATCH, GUARDED (24 Dec 2026). What the card starts from (`orderOfANewCard`) was read before
 * the save was judged, and a card of that key can be made, scored and cleared between that read and this insert: the insert
 * would then land a score from before the Clear at a number below it. So the insert and a second look at the round go in ONE
 * transaction, the look AFTER the insert: while this row is uncommitted nobody else can make a card of that key (the unique
 * key), so no Clear can take one and leave a number after the look. Where the number moved, `ClearedSince` is thrown: it takes
 * the insert, and anything else of its transaction, with it, and the caller judges the save again from the new number. It
 * takes no lock, so it can wait for nobody. False: the unique key refused the card (somebody made it first). On the plain client
 * this opens a transaction of its own, which ends after five seconds: an insert that waits that long behind a Clear of the same
 * key is thrown, the phone sends again, and that save is judged from the Clear's number.
 * `make` inserts with `skipDuplicates`. `from`: the number the save was judged from.
 */
export async function firstCardOf(db: CardDb, where: { stageId: string; key: string }, from: number, make: (tx: Prisma.TransactionClient) => Promise<{ count: number }>): Promise<boolean> {
  return "$transaction" in db ? db.$transaction(async (tx) => madeUnlessClearedSince(tx, where, from, make)) : madeUnlessClearedSince(db, where, from, make);
}

/**
 * THE CARDS A CLEAR IS ABOUT TO TAKE LEAVE THEIR NUMBER ON THE ROUND (A082, serious row 49): one number for the whole press
 * (`numberOfAClear`), kept under each card's key, and answered so that a blank card given back starts from it. Only the cards
 * handed over leave one: `taken` is every card in no match that the caller has read FOR UPDATE and will delete BY ITS ID, so a
 * card that lands while the Clear runs is neither taken nor marked. ONLY UNDER THE TOURNAMENT'S LOCK (`lockEventFirst`): two
 * Clears of one round then never read the same column and write over each other. A match's cards are not for here: they
 * leave their number on the match.
 *
 * A CARD NOBODY WROTE ON LEAVES NOTHING (25 Dec 2026): a blank card a cut gave out, or one dealt, still at the number it began
 * from (`blank`, and `writeNo` the round's number for its key). No save was ever made on it, so none can be on its way, and a
 * number left for it told its player's first score that the club had cleared a card they never wrote on.
 */
export async function cardsLeaveTheirNumber(tx: Pick<typeof prisma, "stage">, stageId: string, taken: readonly { key: string; writeNo: number; blank: boolean }[]): Promise<ReadonlyMap<string, number>> {
  const stage = await tx.stage.findUnique({ where: { id: stageId }, select: { cleared: true } });
  const marks = readCleared(stage?.cleared);
  const written = taken.filter((card) => !(card.blank && card.writeNo === (marks.get(card.key) ?? 0)));
  if (written.length === 0) return marks;
  const no = numberOfAClear(marks, written);
  for (const { key } of written) marks.set(key, no);
  await tx.stage.update({ where: { id: stageId }, data: { cleared: clearedColumn(marks) } });
  return marks;
}

/** Is this card as it was given out: no figure on it, and no hole marked picked up? `marks`: a stroke card's pick-up marks, or a side's. */
export const nobodyWroteOn = (card: { strokes: string; marks?: string | null }): boolean => !/\d|true/.test(`${card.strokes}${card.marks ?? ""}`);

/**
 * What a blank card GIVEN OUT starts from (a cut's field after a Clear, a round's cards dealt again, a player the cut lets
 * through after all): the number the round keeps under its key (`cardsLeaveTheirNumber` answers them), with every hole cleared
 * at it, as a card begun by a save does (`orderOfANewCard`). Nothing where no Clear ever took a card of that key.
 */
export const blankCardFrom = (marks: ReadonlyMap<string, number>, key: string, holes: number): { writeNo: number; sends: string } => {
  const no = marks.get(key) ?? 0;
  return { writeNo: no, sends: no > 0 ? sendsColumn(clearedAt(no, holes)) : "" };
};

/**
 * THE NUMBER OF A CLEAR OF ONE MATCH (`clearMatch` at Score entry, and each match of a round cleared): above the match's own
 * and above every card of it the Clear takes away, so a card begun after it never counts through a number one of them had.
 */
export const numberOfAMatchClear = (match: { writeNo: number }, cards: readonly { writeNo: number }[]): number => Math.max(match.writeNo, ...cards.map((card) => card.writeNo)) + 1;

/**
 * IS A REFUSAL ABOUT HOLES THE CLUB CLEARED WITH THE ROUND? True where every hole in dispute is blank and was left so by the
 * Clear whose number the round keeps for that card (`leftByAClear`): a hole another phone blanked has a later number, and is
 * said as it always was. One read, and only on a refusal about blank holes. `card`: what the save was judged from.
 */
export async function clearedByTheClub(db: Pick<typeof prisma, "stage">, where: { stageId: string; key: string }, card: CardInOrder, disputed: readonly number[]): Promise<boolean> {
  if (disputed.length === 0 || disputed.some((i) => (card.before[i] ?? null) !== null)) return false;
  const stage = await db.stage.findUnique({ where: { id: where.stageId }, select: { cleared: true } });
  return leftByAClear({ no: numberOfANewCard(stage?.cleared, where.key), sends: card.sends, stored: card.before, holes: disputed });
}

/** One press on the whole match, a Final result or a Clear, in its order (`orderOfTheWhole`), and what is kept of it. */
export interface PressOnTheWhole {
  is: "older" | "since" | "next";
  /** Older: the holes, by index, where the match says something else than this press does. */
  notIn: number[];
  /** `sends` once this press is written, as write `no`. */
  written: string;
  /** `sends` where the match holds this very thing already, and only the press is new. */
  pressed: string;
}
/**
 * How often a press on the whole match is judged, the first time among them. Its write lands only over the presses it was judged
 * by; where one has come in since, the match is read again and the press judged again, and after this many it is refused in words.
 */
export const JUDGED_AT_MOST = 4;

/** What a write of the club's own names in its WHERE beside what it read: the presses, and the number they were read at. */
export type StillInOrder = { writeNo: number; sends: string };
export const stillInOrder = (row: StillInOrder): StillInOrder => ({ writeNo: row.writeNo, sends: row.sends });
/**
 * A WRITE OF THE CLUB'S OWN, OVER THE PRESSES AS THEY ARE. A press can land between the read and the write and move nothing the write
 * names; written over, it would be gone from what is kept, and an older one still on its way would land. So the write names the presses
 * (`still`), and where only they have moved the row is read and written again, on the client it was given. `read` asks for the row as the
 * caller read it: null where anything else of it has moved, and then nothing is written, as before. Answers how many rows it wrote.
 */
export async function overThePresses<D, R extends StillInOrder>(db: D, read: (db: D) => Promise<R | null>, write: (db: D, row: R, still: StillInOrder) => Promise<number>): Promise<number> {
  for (let tried = 0; tried < JUDGED_AT_MOST; tried += 1) {
    const row = await read(db);
    if (row === null) return 0;
    const count = await write(db, row, stillInOrder(row));
    if (count > 0) return count;
  }
  return 0;
}

export function pressInOrder(input: {
  /** The save's page, or null: it says no order, and its door's own questions are all there is. */
  page: Page | null;
  match: { writeNo: number; sends: string };
  /** The number the write will have. */
  no: number;
  /** The match's holes as they are, and as this press leaves them. */
  stored: readonly SavedCell[];
  after: readonly SavedCell[];
  /** What is kept beside each stroke card of the match: a later press of that page on one is later than this, and a hole its own score moved is its own. */
  cards: readonly Sends[];
}): PressOnTheWhole {
  const { page, match, no, stored, after, cards } = input;
  const sends = readSends(match.sends, after.length);
  const press = page === null ? null : pressOnTheWhole(page);
  if (page === null || press === null) {
    const written = sendsColumn(sendsAfter({ sends, no, before: stored, after, page: null, took: [], whole: true }));
    return { is: "next", notIn: [], written, pressed: match.sends };
  }
  const whole = onEveryHole(page, press, after.length);
  const took = after.map((_, i) => i);
  const older = laterPressIsIn(cards, page, press);
  return {
    is: older ? "older" : orderOfTheWhole({ page, press, writeNo: match.writeNo, sends, stored, cards }),
    notIn: took.filter((i) => (stored[i] ?? null) !== (after[i] ?? null)),
    written: sendsColumn(sendsAfter({ sends, no, before: stored, after, page: whole, took, whole: true })),
    pressed: sendsColumn(sendsAfter({ sends, no: match.writeNo, before: stored, after: stored, page: whole, took, whole: false })),
  };
}

/**
 * A MATCH CLEARED WITH ITS ROUND (`clearRoundScores`): the same one press on the whole match as a Clear at Score entry, from no
 * page (the organizer names all the round shows, and says no order). What its write says of the order: the number moved on to
 * the Clear's (`numberOfAMatchClear`), and every hole stamped cleared at it, so a card begun after it starts from the Clear
 * (`sendsOfANewCard`) and a press from before it is an old one. `cards`: every stroke card of the match the Clear takes.
 *
 * A MATCH NOBODY HAD SCORED IS NOT CLEARED (`scored` false, 25 Dec 2026): no hole, no result, no card and no press kept, so no
 * save can be on its way from before. Its number moves by one as every write of a match does, and nothing is stamped: stamped
 * cleared, its players' first score was refused as one the club had cleared.
 */
export function clearedWithItsRound(
  match: { writeNo: number; sends: string },
  stored: readonly SavedCell[],
  cards: readonly { writeNo: number }[],
  scored: boolean,
): { writeNo: { increment: number }; sends: string } {
  if (!scored && cards.length === 0 && match.sends === "") return { writeNo: { increment: 1 }, sends: "" };
  const no = numberOfAMatchClear(match, cards);
  const after = stored.map(() => null);
  const sends = sendsAfter({ sends: readSends(match.sends, after.length), no, before: stored, after, page: null, took: [], whole: true });
  return { writeNo: { increment: no - match.writeNo }, sends: sendsColumn(sends) };
}

/** The number of a round's first hole, for an answer that names one. */
export async function firstHoleOf(stageId: string): Promise<number> {
  const stage = await prisma.stage.findUnique({ where: { id: stageId }, select: { holes: true, nine: true } });
  return firstHoleForRound(stage);
}

/**
 * A press that says what the match holds already is a press all the same: an older one still on its way must not land after it.
 * Kept beside the match and nothing else of it touched, only while the row is the one it was judged on, and holds the pair the
 * press was made for (`seen`, `domain/drawn-as-seen.ts`): one for an old pair is no press on the new one. False where it is not.
 */
export async function keepThePress(match: { id: string; eventId: string; sends: string; teamAId: string; teamBId: string } & MatchStands, seen: Sides | null, sends: string): Promise<boolean> {
  const kept = await prisma.match.updateMany({ where: { id: match.id, eventId: match.eventId, ...asDrawn(seen, match), ...asRead(match), sends: match.sends }, data: { sends } });
  return kept.count > 0;
}
