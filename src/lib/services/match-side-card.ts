import "server-only";
import { cleanStrokes } from "@/lib/domain/score-payload";
import { writeWhatChanged, cardConflictWords } from "@/lib/domain/card-write";
import { storedCard } from "@/lib/services/scorecard-write";
import { freezeRoundHandicaps, handicapsFollowAgain } from "@/lib/services/round-handicap";
import { isReturnedCard } from "@/lib/domain/round-handicap";
import { cardOfRow, savesAHole, type Card } from "@/lib/services/side-in-round";
import { ruleOnTheCard, type MatchThen, type OverAMatch } from "@/lib/services/match-started-from";
import { EVENT_BUSY_REFUSAL, goOnIfBusy, refusedIfBusy, whileSidesStand } from "@/lib/services/round-cards";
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
  /** `then`: what the save did to its match (`ruleOnTheCard`), and `over`, the match it was let write over. */
  | { ok: true; stored: (number | null)[]; then: MatchThen; over: string }
  /** `theirs` where both changed a hole; none where the match is what refused it, or the tournament was busy. */
  | { ok: false; theirs?: (number | null)[]; words: string };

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
  /** The match as the caller read it, and what its screen names. */
  over: OverAMatch;
}): Promise<SideCardWrite> {
  const { eventId, stageId, matchId, slot, strokes, readCard, holes, firstHole = 1, over } = input;
  const key = { matchId_slot: { matchId, slot } };
  const read = readCard === undefined ? undefined : cleanStrokes(readCard, holes);
  if (read === null) throw new Error("The card you started from is not a scorecard. Reload the page and try again.");
  // What the row held, asked only until the round's day is marked (`markScoreDay`): a card merely sent again is not a day of play.
  const unmarked = !scoreDayMarked(stageId);
  let held: Card | null = null;
  // The card and what becomes of its match are one write: an entry kept, or put back, goes with the card or not at all.
  const save = () => whileSidesStand(eventId, async (tx): Promise<SideCardWrite> => {
    const existing = await tx.matchScorecard.findUnique({ where: key, select: { id: true, strokes: true } });
    held = cardOfRow(existing);
    const base = existing ? storedCard(existing.strokes, holes) : new Array<number | null>(holes).fill(null);
    let card = strokes;
    if (read !== undefined) {
      const verdict = writeWhatChanged({ read, sent: strokes, stored: base });
      // Said with both numbers; nothing is written.
      if (!verdict.ok) return { ok: false, theirs: base, words: cardConflictWords(verdict.conflicts, firstHole) };
      card = verdict.card;
    }
    const ruled = await ruleOnTheCard(tx, over, slot, () => card, holes);
    if (ruled.may === "no") return { ok: false, words: ruled.words };
    let landed: boolean;
    if (read === undefined) {
      await tx.matchScorecard.upsert({
        where: key,
        update: { strokes: JSON.stringify(card) },
        create: { eventId, matchId, slot, strokes: JSON.stringify(card) },
      });
      landed = true;
    } else if (existing) {
      const won = await tx.matchScorecard.updateMany({ where: { id: existing.id, strokes: existing.strokes }, data: { strokes: JSON.stringify(card) } });
      landed = won.count > 0;
    } else {
      // Skipped rather than caught: a refused insert would take the transaction with it.
      const made = await tx.matchScorecard.createMany({ data: [{ eventId, matchId, slot, strokes: JSON.stringify(card) }], skipDuplicates: true });
      landed = made.count > 0;
    }
    if (!landed) {
      // The row moved between the read above and this write: never overwritten.
      const now = await tx.matchScorecard.findUnique({ where: key, select: { strokes: true } });
      return { ok: false, theirs: storedCard(now?.strokes ?? "[]", holes), words: "This card was changed elsewhere while you were saving. Nothing was overwritten." };
    }
    await ruled.finish();
    return { ok: true, stored: card, then: ruled.then, over: ruled.over };
  });
  // Somebody is changing the draw or the sides: nothing was stored, and she is told to send it again.
  const wrote = await refusedIfBusy(save, EVENT_BUSY_REFUSAL);
  if ("error" in wrote) return { ok: false, words: wrote.error };
  // Net match play prices this card off a handicap too, so the same round is
  // frozen by the same rule as a stroke round.
  await goOnIfBusy(async () => {
    if (wrote.ok && isReturnedCard(wrote.stored)) await freezeRoundHandicaps(eventId, stageId);
    else if (wrote.ok) await handicapsFollowAgain(eventId, stageId);
  });
  if (wrote.ok && unmarked && savesAHole(held, wrote.stored)) await markScoreDay(eventId, stageId);
  return wrote;
}
