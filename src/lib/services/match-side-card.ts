import "server-only";
import { prisma } from "@/lib/db";
import { cleanStrokes } from "@/lib/domain/score-payload";
import { writeWhatChanged, cardConflictWords } from "@/lib/domain/card-write";
import { storedCard } from "@/lib/services/scorecard-write";

/**
 * Writing one side's card in a net match (`MatchScorecard`) — the console's
 * `saveMatchScorecard` and the round code's `savePlayMatchCard` both come here.
 *
 * Until 6 Dec 2026 both upserted the whole card, so a screen that had loaded a
 * side's card before a phone saved a hole wrote its old copy over that hole.
 * With a `readCard` the rule is the stroke card's (`writeWhatChanged`): only
 * the holes this caller changed are written, and only where the stored hole is
 * still the one it read; the write itself is conditional on the row still
 * being the one compared. Without one the card is written whole, as before.
 */
export type SideCardWrite =
  | { ok: true; stored: (number | null)[] }
  | { ok: false; theirs: (number | null)[]; words: string };

export async function writeMatchSideCard(input: {
  eventId: string;
  matchId: string;
  slot: "A" | "B";
  /** Already cleaned and fitted to the round (`cleanStrokes`). */
  strokes: (number | null)[];
  readCard?: unknown;
  holes: number;
  firstHole?: number;
}): Promise<SideCardWrite> {
  const { eventId, matchId, slot, strokes, readCard, holes, firstHole = 1 } = input;
  const key = { matchId_slot: { matchId, slot } };
  if (readCard === undefined) {
    const row = await prisma.matchScorecard.upsert({
      where: key,
      update: { strokes: JSON.stringify(strokes) },
      create: { eventId, matchId, slot, strokes: JSON.stringify(strokes) },
      select: { strokes: true },
    });
    return { ok: true, stored: storedCard(row.strokes, holes) };
  }
  const read = cleanStrokes(readCard, holes);
  if (!read) throw new Error("The card you started from is not a scorecard. Reload the page and try again.");
  const existing = await prisma.matchScorecard.findUnique({ where: key, select: { id: true, strokes: true } });
  const base = existing ? storedCard(existing.strokes, holes) : new Array<number | null>(holes).fill(null);
  const verdict = writeWhatChanged({ read, sent: strokes, stored: base });
  if (!verdict.ok) return { ok: false, theirs: base, words: cardConflictWords(verdict.conflicts, firstHole) };

  const lost = async (): Promise<SideCardWrite> => {
    const now = await prisma.matchScorecard.findUnique({ where: key, select: { strokes: true } });
    return {
      ok: false,
      theirs: storedCard(now?.strokes ?? "[]", holes),
      words: "This card was changed elsewhere while you were saving. Nothing was overwritten.",
    };
  };
  if (existing) {
    const won = await prisma.matchScorecard.updateMany({
      where: { id: existing.id, strokes: existing.strokes },
      data: { strokes: JSON.stringify(verdict.card) },
    });
    if (won.count === 0) return lost();
  } else {
    try {
      await prisma.matchScorecard.create({ data: { eventId, matchId, slot, strokes: JSON.stringify(verdict.card) } });
    } catch (e) {
      if ((e as { code?: string })?.code === "P2002") return lost();
      throw e;
    }
  }
  return { ok: true, stored: verdict.card };
}
