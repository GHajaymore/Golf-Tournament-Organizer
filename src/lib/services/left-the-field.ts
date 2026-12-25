import "server-only";
import { prisma } from "@/lib/db";
import { hasLeftTheField } from "@/lib/domain/left-the-field";
import { byAddress } from "@/lib/domain/my-entry";
import { leftTheFieldWords } from "@/lib/domain/score-refusal";
import type { Who } from "@/lib/services/me";

/** One of a person's own entries in an event, as the club holds it. */
export type Entry = { id: string; name: string; status: string };

/**
 * THIS PERSON'S OWN ENTRIES, WHATEVER BECAME OF THEM: `myPlayerIdsFor` gives only those still in the field. For a refusal, and for
 * what the club is told; it lets nobody in. A person with no address has none, and is never matched on the entries that have none.
 */
export async function entriesOf(who: Who, eventId: string): Promise<Entry[]> {
  if (who.guest ? who.guest.eventId !== eventId : !who.email.trim()) return [];
  return prisma.player.findMany({
    where: { eventId, ...(who.guest ? { id: who.guest.playerId } : byAddress(who.email)) },
    select: { id: true, name: true, status: true },
    orderBy: { id: "asc" },
  });
}

/**
 * WHY A CARD THAT WAS THEIRS NO LONGER IS: they were withdrawn, or disqualified, while their phone held it (19 Dec 2026). They were
 * told "You can only enter your own scorecard", about their own scorecard. The sentence to refuse with, or null.
 *
 * ASKED ONLY ONCE A PERSON IS BEING REFUSED: it lets nobody in, and a save that lands pays nothing for it. It reads this person's
 * OWN entries and no one else's, so it can tell nobody that somebody else has gone. Said when the card is that entry's, or when
 * none of their entries is left in the event: with one still playing, the refusal is about another person's card.
 */
export async function leftTheFieldRefusal(who: Who, eventId: string, playerIds: readonly string[] = []): Promise<string | null> {
  const mine = await entriesOf(who, eventId);
  const left = mine.filter((p) => hasLeftTheField(p.status));
  const theirs = left.find((p) => playerIds.includes(p.id)) ?? (left.length === mine.length ? left[0] : undefined);
  return theirs ? leftTheFieldWords(theirs.status) : null;
}
