import "server-only";
import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";
import { holeNumber } from "@/lib/domain/hole-number";
import { asRead, type MatchStands } from "@/lib/domain/match-started-from";
import { cleanSaveFrom, readSends, sendsAfter, sendsColumn, sendsOfANewCard, type Page, type SavedCell, type Sends } from "@/lib/domain/save-order";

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

/** The signed-in person, as the writer of a page's saves. */
export const writerOf = (session: { userId?: string; email: string }): string => (session.userId ? `user:${session.userId}` : `mail:${session.email.toLowerCase()}`);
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

/**
 * A press that says what the match holds already is a press all the same: an older one still on its way must not land after it.
 * Kept beside the match and nothing else of it touched, only while the row is the one it was judged on; false where it is not.
 */
export async function keepThePress(match: { id: string; eventId: string; sends: string } & MatchStands, sends: string): Promise<boolean> {
  const kept = await prisma.match.updateMany({ where: { id: match.id, eventId: match.eventId, ...asRead(match), sends: match.sends }, data: { sends } });
  return kept.count > 0;
}
