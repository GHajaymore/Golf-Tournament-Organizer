import type { Prisma } from "@prisma/client";
import { teesChosenSince, type Saw, type SeenFact, type WhoseTees } from "@/lib/domain/seen-figure";
import { pressAsSeen } from "@/lib/services/seen-press";

/**
 * A SET OF TEES CHOSEN ON A PAGE THAT NEVER SHOWED THE ONE THE CLUB HOLDS (the Golf Product Lead, 23 and 24 Dec 2026, "The tee doors
 * and what the screen showed"). The tournament's tees, a flight's, one player's and a course's standard set are asked here alike,
 * after the rounds rule has had its say, and with `held` read in the same step as the write. Never writes.
 */

/** What a tee press says beside the set chosen: the set its control showed (null: none), or a list, the newest first, after a lost answer. */
export interface TeePress {
  saw?: Saw;
}

/** `changed`: the set held now, for the control to show. */
export type TeesRefusal = { ok: false; error: string; changed?: { teeId: string | null } };

const setId = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);
const THE_SET: readonly SeenFact[] = [{ name: "teeId", parts: ["teeId"], decides: true, clean: (_part, value) => setId(value) }];

/** The refusal, naming the set held; or null where the page showed it, or says nothing of what it showed. */
export async function chosenOverUnseen(
  db: Pick<Prisma.TransactionClient, "tee">,
  held: string | null,
  teeId: string | null,
  press: unknown,
  whose: WhoseTees,
): Promise<TeesRefusal | null> {
  const saw = press && typeof press === "object" && "saw" in press ? { saw: press.saw } : {};
  if (pressAsSeen(THE_SET, { teeId: held }, { teeId, ...saw }).ok) return null;
  const set = held ? await db.tee.findUnique({ where: { id: held }, select: { name: true } }) : null;
  return { ok: false, error: teesChosenSince(set?.name ?? null, whose), changed: { teeId: set ? held : null } };
}
