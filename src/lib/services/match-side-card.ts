import "server-only";
import { prisma } from "@/lib/db";
import { cleanStrokes } from "@/lib/domain/score-payload";
import { writeWhatChanged, cardConflictWords } from "@/lib/domain/card-write";
import { storedCard } from "@/lib/services/scorecard-write";
import { freezeRoundHandicaps, handicapsFollowAgain } from "@/lib/services/round-handicap";
import { isReturnedCard } from "@/lib/domain/round-handicap";
import { cardOfRow, savesAHole, type Card } from "@/lib/services/side-in-round";
import { markScoreDay, scoreDayMarked } from "@/lib/services/score-day";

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
 *
 * It also FREEZES the round's handicaps once a returned card is stored
 * (`audit-guards.test.ts`: every door that stores a card does), so the two
 * callers cannot forget.
 */
export type SideCardWrite =
  | { ok: true; stored: (number | null)[] }
  | { ok: false; theirs: (number | null)[]; words: string };

/** The stored card, where the one sent changes nothing on it (`strokesOverTheMatch`); null where it would. Writes nothing. */
export async function matchSideCardHeld(input: { matchId: string; slot: "A" | "B"; strokes: (number | null)[]; readCard?: unknown; holes: number }): Promise<(number | null)[] | null> {
  const row = await prisma.matchScorecard.findUnique({ where: { matchId_slot: { matchId: input.matchId, slot: input.slot } }, select: { strokes: true } });
  const stored = row ? storedCard(row.strokes, input.holes) : new Array<number | null>(input.holes).fill(null);
  const read = input.readCard === undefined ? stored : cleanStrokes(input.readCard, input.holes);
  if (!read) return null;
  const verdict = writeWhatChanged({ read, sent: input.strokes, stored });
  return verdict.ok && verdict.wrote.length === 0 ? stored : null;
}

export async function writeMatchSideCard(input: {
  eventId: string;
  stageId: string;
  matchId: string;
  slot: "A" | "B";
  /** Already cleaned and fitted to the round (`cleanStrokes`). */
  strokes: (number | null)[];
  readCard?: unknown;
  holes: number;
  firstHole?: number;
}): Promise<SideCardWrite> {
  const { eventId, stageId, matchId, slot, strokes, readCard, holes, firstHole = 1 } = input;
  const key = { matchId_slot: { matchId, slot } };
  let wrote: SideCardWrite;
  // What the row held, asked only until the round's day is marked (`markScoreDay`): a card merely sent again is not a day of play.
  const unmarked = !scoreDayMarked(stageId);
  const held: Card | null = unmarked ? cardOfRow(await prisma.matchScorecard.findUnique({ where: key, select: { strokes: true } })) : null;
  if (readCard === undefined) {
    const row = await prisma.matchScorecard.upsert({
      where: key,
      update: { strokes: JSON.stringify(strokes) },
      create: { eventId, matchId, slot, strokes: JSON.stringify(strokes) },
      select: { strokes: true },
    });
    wrote = { ok: true, stored: storedCard(row.strokes, holes) };
  } else {
    const read = cleanStrokes(readCard, holes);
    if (!read) throw new Error("The card you started from is not a scorecard. Reload the page and try again.");
    const existing = await prisma.matchScorecard.findUnique({ where: key, select: { id: true, strokes: true } });
    const base = existing ? storedCard(existing.strokes, holes) : new Array<number | null>(holes).fill(null);
    const verdict = writeWhatChanged({ read, sent: strokes, stored: base });
    // Said with both numbers; nothing is written.
    wrote = verdict.ok
      ? { ok: true, stored: verdict.card }
      : { ok: false, theirs: base, words: cardConflictWords(verdict.conflicts, firstHole) };
    if (verdict.ok) {
      let swapped = false;
      if (existing) {
        const won = await prisma.matchScorecard.updateMany({
          where: { id: existing.id, strokes: existing.strokes },
          data: { strokes: JSON.stringify(verdict.card) },
        });
        swapped = won.count > 0;
      } else {
        try {
          await prisma.matchScorecard.create({ data: { eventId, matchId, slot, strokes: JSON.stringify(verdict.card) } });
          swapped = true;
        } catch (e) {
          if ((e as { code?: string })?.code !== "P2002") throw e;
        }
      }
      if (!swapped) {
        // The row moved between the read above and this write: never overwritten.
        const now = await prisma.matchScorecard.findUnique({ where: key, select: { strokes: true } });
        wrote = {
          ok: false,
          theirs: storedCard(now?.strokes ?? "[]", holes),
          words: "This card was changed elsewhere while you were saving. Nothing was overwritten.",
        };
      }
    }
  }
  // Net match play prices this card off a handicap too, so the same round is
  // frozen by the same rule as a stroke round.
  if (wrote.ok && isReturnedCard(wrote.stored)) await freezeRoundHandicaps(eventId, stageId);
  else if (wrote.ok) await handicapsFollowAgain(eventId, stageId);
  if (wrote.ok && unmarked && savesAHole(held, wrote.stored)) await markScoreDay(eventId, stageId);
  return wrote;
}
