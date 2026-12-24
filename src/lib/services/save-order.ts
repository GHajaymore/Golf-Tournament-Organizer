import "server-only";
import { createHash } from "node:crypto";
import { holeNumber } from "@/lib/domain/hole-number";
import { cleanSaveFrom, type Page } from "@/lib/domain/save-order";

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
