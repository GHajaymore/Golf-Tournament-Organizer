import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { asDrawn, STAMPED, STAMPED_NEW, type Sides } from "@/lib/domain/drawn-as-seen";
import { MATCH_CHANGED_ELSEWHERE } from "@/lib/domain/pending-card";
import { cleanStrokes } from "@/lib/domain/score-payload";
import { ScoreRefused } from "@/lib/domain/score-refusal";
import { writeWhatChanged, cardConflictWords } from "@/lib/domain/card-write";
import { storedCard } from "@/lib/services/scorecard-write";
import { freezeRoundHandicaps, handicapsFollowAgain } from "@/lib/services/round-handicap";
import { isReturnedCard } from "@/lib/domain/round-handicap";
import { cardOfRow, savesAHole, type Card } from "@/lib/services/side-in-round";
import { redrawBusy } from "@/lib/services/round-cards";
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
 *
 * AND ONLY WHILE IT IS STILL THE MATCH THE PAGE DREW (`seen`, n13). A slot is
 * whoever holds it now, so the card goes in under the match's own share lock,
 * with its sides in the WHERE: Draw again waits for a card that got there
 * first, and is then refused, or this waits for Draw again and writes nothing.
 * Two sides' cards share the lock and never wait for each other, so only the
 * card is written in here (`putSideCard`): freezing the round and working the
 * result update the match, and stay after the commit.
 *
 * THE EVENT BEFORE THE MATCH (lock order B140, as `oneSaveASide` has it). A
 * side's FIRST card takes the Event row in share by its foreign key, whether
 * this asks for it or not. Asked for after the match, a card holding the match
 * and a Draw again holding the event waited for each other until the database
 * ended one of them (40P01). So the event is taken in share first, and a card
 * waits for a press in hand before it holds anything that press could want.
 */
export type SideCardWrite =
  | { ok: true; stored: (number | null)[] }
  /** `redrawn`: the match is no longer the one the page drew. No card goes back: it is another pair's (`drawn-again.ts` has the words). */
  | { ok: false; theirs: (number | null)[]; words: string; redrawn?: true; /** With `redrawn`: the event holds the match no more. */ gone?: boolean; /** Another save landed between this one's read and its write. Sent again, it is worked from the card as it is then. */ wait?: "later" };

/** One side's card, and the pair whose match it is for. */
type SideCard = {
  eventId: string;
  matchId: string;
  slot: "A" | "B";
  /** The two sides the page drew, or the file's row was read for; null where the page said none (`cleanSeen`). */
  seen: Sides | null;
  /** The match's team ids as the door read them: what its sides are held by. */
  teams: { teamAId: string; teamBId: string };
  /** Already cleaned and fitted to the round (`cleanStrokes`). */
  strokes: (number | null)[];
};

const CHANGED_WHILE_SAVING = "This card was changed elsewhere while you were saving. Nothing was overwritten.";

export async function writeMatchSideCard(input: SideCard & { stageId: string; readCard?: unknown; holes: number; firstHole?: number }): Promise<SideCardWrite> {
  const { eventId, stageId, matchId, slot, readCard, holes, firstHole = 1 } = input;
  const key = { matchId_slot: { matchId, slot } };
  const read = readCard === undefined ? null : cleanStrokes(readCard, holes);
  if (readCard !== undefined && !read) throw new ScoreRefused("The card you started from is not a scorecard. Reload the page and try again.");
  // What the row held, asked only until the round's day is marked (`markScoreDay`): a card merely sent again is not a day of play.
  const unmarked = !scoreDayMarked(stageId);
  const held: Card | null = unmarked ? cardOfRow(await prisma.matchScorecard.findUnique({ where: key, select: { strokes: true } })) : null;
  const wrote = await putSideCard(input, { read, holes, firstHole });
  // Net match play prices this card off a handicap too, so the same round is
  // frozen by the same rule as a stroke round.
  if (wrote.ok && isReturnedCard(wrote.stored)) await freezeRoundHandicaps(eventId, stageId);
  else if (wrote.ok) await handicapsFollowAgain(eventId, stageId);
  if (wrote.ok && unmarked && savesAHole(held, wrote.stored)) await markScoreDay(eventId, stageId);
  return wrote;
}

/**
 * THE ONE WRITER OF A CARD'S ROW: the event and then the match held in share, the match asked for again with the sides the card
 * is for, and the card, its write number moved on (A075), in one short transaction. `read` null writes the card whole.
 */
async function putSideCard(card: SideCard, on: { read: (number | null)[] | null; holes: number; firstHole: number }): Promise<SideCardWrite> {
  const { eventId, matchId, slot, strokes } = card;
  const { read, holes, firstHole } = on;
  const key = { matchId_slot: { matchId, slot } };
  try {
    return await prisma.$transaction(
      async (tx: Prisma.TransactionClient): Promise<SideCardWrite> => {
        // In this order, and never the other: the note at the top.
        await tx.$executeRaw`SELECT id FROM "Event" WHERE id = ${eventId} FOR KEY SHARE`;
        await tx.$executeRaw`SELECT id FROM "Match" WHERE id = ${matchId} FOR SHARE`;
        const match = await tx.match.findFirst({ where: { id: matchId, eventId, ...asDrawn(card.seen, card.teams) }, select: { id: true } });
        if (!match) {
          const there = await tx.match.findFirst({ where: { id: matchId, eventId }, select: { id: true } });
          return { ok: false, theirs: [], words: MATCH_CHANGED_ELSEWHERE, redrawn: true, gone: !there };
        }
        if (read === null) {
          const row = await tx.matchScorecard.upsert({
            where: key,
            update: { strokes: JSON.stringify(strokes), ...STAMPED },
            create: { eventId, matchId, slot, strokes: JSON.stringify(strokes), ...STAMPED_NEW },
            select: { strokes: true },
          });
          return { ok: true, stored: storedCard(row.strokes, holes) };
        }
        const existing = await tx.matchScorecard.findUnique({ where: key, select: { id: true, strokes: true } });
        const base = existing ? storedCard(existing.strokes, holes) : new Array<number | null>(holes).fill(null);
        const verdict = writeWhatChanged({ read, sent: strokes, stored: base });
        // Said with both numbers; nothing is written.
        if (!verdict.ok) return { ok: false, theirs: base, words: cardConflictWords(verdict.conflicts, firstHole) };
        if (existing) {
          const won = await tx.matchScorecard.updateMany({
            where: { id: existing.id, strokes: existing.strokes },
            data: { strokes: JSON.stringify(verdict.card), ...STAMPED },
          });
          if (won.count === 0) {
            // The row moved between the read above and this write: never overwritten.
            const now = await tx.matchScorecard.findUnique({ where: key, select: { strokes: true } });
            return { ok: false, theirs: storedCard(now?.strokes ?? "[]", holes), words: CHANGED_WHILE_SAVING, wait: "later" };
          }
        } else {
          await tx.matchScorecard.create({ data: { eventId, matchId, slot, strokes: JSON.stringify(verdict.card), ...STAMPED_NEW } });
        }
        return { ok: true, stored: verdict.card };
      },
      { maxWait: 5_000, timeout: 15_000 },
    );
  } catch (e) {
    // The side's first card, from two screens at once: the other one is in, and this transaction wrote nothing.
    if ((e as { code?: string })?.code !== "P2002") throw e;
    const now = await prisma.matchScorecard.findUnique({ where: key, select: { strokes: true } });
    return { ok: false, theirs: storedCard(now?.strokes ?? "[]", holes), words: CHANGED_WHILE_SAVING, wait: "later" };
  }
}

/**
 * A RESULTS FILE'S CARD, put on its side of the match its row was read for (n13). The file is its own round's: the caller
 * freezes the round once, after the last row, and has put the blanks of its card back from the club's (`blanksKeepSaved`).
 */
export async function fileMatchSideCard(card: SideCard & { seen: Sides }): Promise<"filed" | "redrawn" | "busy"> {
  try {
    const wrote = await putSideCard(card, { read: null, holes: card.strokes.length, firstHole: 1 });
    return wrote.ok ? "filed" : wrote.redrawn ? "redrawn" : "busy";
  } catch (e) {
    if (redrawBusy(e)) return "busy";
    throw e;
  }
}
