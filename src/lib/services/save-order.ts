import "server-only";
import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";
import { firstHoleForRound, holeNumber } from "@/lib/domain/hole-number";
import { asDrawn, type Sides } from "@/lib/domain/drawn-as-seen";
import { asRead, type MatchStands } from "@/lib/domain/match-started-from";
import {
  cleanSaveFrom,
  laterPressIsIn,
  onEveryHole,
  orderOfTheWhole,
  pressOnTheWhole,
  readSends,
  sendsAfter,
  sendsColumn,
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

/** The holes a refusal is about, by the number on the card. */
export const namedDisputed = (disputed: readonly number[], firstHole: number): { disputed: number[] } => ({ disputed: disputed.map((i) => holeNumber(i, firstHole)) });

/**
 * A write that says no order is judged by its door's own question, which asks nothing of the presses. So where it missed because a
 * press came in and nothing else of the row moved, it is right as it stands, over the presses as they are now (24 Dec 2026).
 */
export const onlyAPressCame = <R extends { sends: string } & MatchStands>(was: R, now: R | null): now is R =>
  now !== null && now.sends !== was.sends && Object.entries(asRead(was)).every(([column, value]) => (now as Record<string, unknown>)[column] === value);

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

/** The card's number once that write is in: moved on where a hole changed. */
export const numberAfter = (card: CardInOrder, after: readonly SavedCell[]): number => (after.some((v, i) => v !== (card.before[i] ?? null)) ? card.writeNo + 1 : card.writeNo);

/** The same, for the first write of a card: its number goes on from what it starts from, so it is never one the match or a card before it had. */
export const stampsOfTheFirst = (card: CardInOrder, after: readonly SavedCell[], page: Page | null, took: readonly number[]): { sends: string; writeNo: number } => ({
  sends: stampsOf(card, after, page, took).sends,
  writeNo: card.writeNo + 1,
});

/** What a card nobody has begun starts from: its match's number and the match's last Clear (`sendsOfANewCard`), or nothing where it is in no match. */
export async function orderOfANewCard(db: Pick<typeof prisma, "match">, matchId: string, holes: number): Promise<{ writeNo: number; sends: Sends }> {
  const match = matchId ? await db.match.findUnique({ where: { id: matchId }, select: { writeNo: true, sends: true } }) : null;
  return { writeNo: match?.writeNo ?? 0, sends: sendsOfANewCard(readSends(match?.sends, holes)) };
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
export function pressInOrder(input: {
  /** The save's page, or null: it says no order, and its door's own questions are all there is. */
  page: Page | null;
  match: { writeNo: number; sends: string };
  /** The number the write will have. */
  no: number;
  /** The match's holes as they are, and as this press leaves them. */
  stored: readonly SavedCell[];
  after: readonly SavedCell[];
  /** What is kept beside the stroke cards the press takes away with it: a later press of that page on one of them is later than this. */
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
    is: older ? "older" : orderOfTheWhole({ page, press, writeNo: match.writeNo, sends, stored }),
    notIn: took.filter((i) => (stored[i] ?? null) !== (after[i] ?? null)),
    written: sendsColumn(sendsAfter({ sends, no, before: stored, after, page: whole, took, whole: true })),
    pressed: sendsColumn(sendsAfter({ sends, no: match.writeNo, before: stored, after: stored, page: whole, took, whole: false })),
  };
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
