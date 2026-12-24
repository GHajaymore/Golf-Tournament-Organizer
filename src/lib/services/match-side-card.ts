import "server-only";
import { prisma } from "@/lib/db";
import { asDrawn, STAMPED, STAMPED_NEW, type Sides } from "@/lib/domain/drawn-as-seen";
import { MATCH_CHANGED_ELSEWHERE } from "@/lib/domain/pending-card";
import { judgeSave, readSends, type Page } from "@/lib/domain/save-order";
import { cleanStrokes } from "@/lib/domain/score-payload";
import { ScoreRefused } from "@/lib/domain/score-refusal";
import { writeWhatChanged, cardConflictWords } from "@/lib/domain/card-write";
import { storedCard } from "@/lib/services/scorecard-write";
import { freezeRoundHandicaps, handicapsFollowAgain } from "@/lib/services/round-handicap";
import { isReturnedCard } from "@/lib/domain/round-handicap";
import { cardOfRow, savesAHole, type Card } from "@/lib/services/side-in-round";
import { ruleOnTheCard, type MatchThen, type OverAMatch, type RuledOnACard } from "@/lib/services/match-started-from";
import { EVENT_BUSY_REFUSAL, goOnIfBusy, redrawBusy, refusedIfBusy, whileSidesStand } from "@/lib/services/round-cards";
import { namedDisputed, namedNotIn, orderOfANewCard, pageOf, stampsOf, stampsOfTheFirst, type CardInOrder, type SaidOrder } from "@/lib/services/save-order";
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
 * A save that says its ORDER (`order`, `domain/save-order.ts`) is judged by that instead, hole by hole, under the match's lock. A
 * card nobody has begun starts from its match's last Clear, and its number goes on from the match's.
 *
 * It also FREEZES the round's handicaps once a returned card is stored
 * (`audit-guards.test.ts`: every door that stores a card does), so the two
 * callers cannot forget.
 *
 * AND ONLY WHILE IT IS STILL THE MATCH THE PAGE DREW (`seen`, n13). A slot is
 * whoever holds it now, so the card goes in under the match's own lock, with
 * its sides in the WHERE: Draw again waits for a card that got there first, and
 * is then refused, or this waits for Draw again and writes nothing.
 *
 * WITH WHAT BECOMES OF ITS MATCH (`ruleOnTheCard`, `domain/entry-under.ts`). An
 * entry the card goes over is kept, or put back, by the same transaction: with
 * the card or not at all. So two sides' cards of ONE match are taken in turn,
 * each judged on what the other stored, and the match is held FOR UPDATE and
 * not in share: two that shared it would each wait for the other to let go.
 * Cards of other matches never wait for each other. Freezing the round and
 * working the result stay after the commit.
 *
 * THE EVENT BEFORE THE MATCH (lock order B140, as `oneSaveASide` has it). A
 * side's FIRST card takes the Event row in share by its foreign key, whether
 * this asks for it or not. Asked for after the match, a card holding the match
 * and a Draw again holding the event waited for each other until the database
 * ended one of them (40P01). So the event is taken in share first
 * (`whileSidesStand`), and a card waits for a press in hand before it holds
 * anything that press could want.
 */
export type SideCardWrite =
  /** `then`: what the save did to its match (`ruleOnTheCard`), and `over`, the match it was let write over. */
  | { ok: true; stored: (number | null)[]; then: MatchThen; over: string; /** The card's number now, and the holes whose press here is an older one than what the card holds (`OrderAnswer`). */ writeNo: number; notIn?: number[] }
  /**
   * `theirs` where both changed a hole; none where the match is what refused it, or the tournament was busy.
   * `redrawn`: the match is no longer the one the page drew. No card goes back: it is another pair's (`drawn-again.ts` has the words).
   * `wait`: nothing is wrong with the card. Another save landed between this one's read and its write, or the tournament was busy: sent again, it is worked from the card as it is then.
   */
  | { ok: false; theirs?: (number | null)[]; words: string; /** The card's number now, and the holes in dispute (`OrderAnswer`). */ writeNo?: number; disputed?: number[]; redrawn?: boolean; /** With `redrawn`: the event holds the match no more. */ gone?: boolean; wait?: "moment" };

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
/** A file of cards is asked nothing here: its caller works each match after its last row, and keeps nothing under it (`onlyIfScored`). */
const FROM_A_FILE: RuledOnACard = { may: "yes", then: "work", over: "", finish: async () => undefined };

export async function writeMatchSideCard(
  input: SideCard & {
    stageId: string;
    readCard?: unknown;
    holes: number;
    firstHole?: number;
    /** The match as the caller read it, and what its screen names. */
    over: OverAMatch;
    /** Which page sends it, and which press on each hole is its last. */
    order?: SaidOrder;
  },
): Promise<SideCardWrite> {
  const { eventId, stageId, matchId, slot, readCard, holes, firstHole = 1, over } = input;
  const key = { matchId_slot: { matchId, slot } };
  const read = readCard === undefined ? null : cleanStrokes(readCard, holes);
  if (readCard !== undefined && !read) throw new ScoreRefused("The card you started from is not a scorecard. Reload the page and try again.");
  // What the row held, asked only until the round's day is marked (`markScoreDay`): a card merely sent again is not a day of play.
  const unmarked = !scoreDayMarked(stageId);
  const held: Card | null = unmarked ? cardOfRow(await prisma.matchScorecard.findUnique({ where: key, select: { strokes: true } })) : null;
  // Somebody is changing the draw or the sides: nothing was stored, and the person is told to send it again.
  const wrote = await refusedIfBusy(() => putSideCard(input, { read, holes, firstHole, over, page: pageOf(input.order, holes, matchId) }), EVENT_BUSY_REFUSAL);
  if ("error" in wrote) return { ok: false, words: wrote.error, wait: "moment" };
  // Net match play prices this card off a handicap too, so the same round is
  // frozen by the same rule as a stroke round.
  await goOnIfBusy(async () => {
    if (wrote.ok && isReturnedCard(wrote.stored)) await freezeRoundHandicaps(eventId, stageId);
    else if (wrote.ok) await handicapsFollowAgain(eventId, stageId);
  });
  if (wrote.ok && unmarked && savesAHole(held, wrote.stored)) await markScoreDay(eventId, stageId);
  return wrote;
}

/**
 * THE ONE WRITER OF A CARD'S ROW: the event held in share and then the match held for this save alone, the match asked for again
 * with the sides the card is for, the match ruled on, and the card, its write number moved on (A075), in one short transaction.
 * `read` null writes the card whole; `over` null is a file's card; `page` null is a save that says no order.
 */
async function putSideCard(card: SideCard, on: { read: (number | null)[] | null; holes: number; firstHole: number; over: OverAMatch | null; page: Page | null }): Promise<SideCardWrite> {
  const { eventId, matchId, slot, strokes } = card;
  const { read, holes, firstHole, over, page } = on;
  const key = { matchId_slot: { matchId, slot } };
  return whileSidesStand(eventId, async (tx): Promise<SideCardWrite> => {
    // After the event, which `whileSidesStand` holds by now, and before any row is asked for: the note at the top.
    await tx.$executeRaw`SELECT id FROM "Match" WHERE id = ${matchId} FOR UPDATE`;
    const match = await tx.match.findFirst({ where: { id: matchId, eventId, ...asDrawn(card.seen, card.teams) }, select: { id: true } });
    if (!match) {
      const there = await tx.match.findFirst({ where: { id: matchId, eventId }, select: { id: true } });
      return { ok: false, words: MATCH_CHANGED_ELSEWHERE, redrawn: true, gone: !there };
    }
    const existing = await tx.matchScorecard.findUnique({ where: key, select: { id: true, strokes: true, writeNo: true, sends: true } });
    const base = existing ? storedCard(existing.strokes, holes) : new Array<number | null>(holes).fill(null);
    const from = existing ? { writeNo: existing.writeNo, sends: readSends(existing.sends, holes) } : await orderOfANewCard(tx, { matchId }, holes);
    const was: CardInOrder = { ...from, before: base };
    let next = strokes;
    let took: number[] = [];
    let named: { notIn?: number[] } = {};
    if (page !== null) {
      const judged = judgeSave({ page, writeNo: was.writeNo, sends: was.sends, sent: strokes, stored: base, read: read ?? base });
      if (!judged.ok) {
        const conflicts = judged.disputed.map((index) => ({ index, read: null, theirs: base[index], mine: strokes[index] ?? null }));
        return { ok: false, theirs: base, words: cardConflictWords(conflicts, firstHole), writeNo: was.writeNo, ...namedDisputed(judged.disputed, firstHole) };
      }
      next = base.map((stroke, i) => (judged.write.includes(i) ? (strokes[i] ?? null) : stroke));
      took = judged.took;
      named = namedNotIn(matchId, judged.notIn, firstHole);
      // Every press here is an old one, and a Clear took the card away: no blank card is made for them.
      if (!existing && took.length === 0) return { ok: true, stored: base, then: "leave", over: "", writeNo: was.writeNo, ...named };
    } else if (read !== null) {
      const verdict = writeWhatChanged({ read, sent: strokes, stored: base });
      // Said with both numbers; nothing is written.
      if (!verdict.ok) return { ok: false, theirs: base, words: cardConflictWords(verdict.conflicts, firstHole), writeNo: was.writeNo };
      next = verdict.card;
    }
    const ruled = over === null ? FROM_A_FILE : await ruleOnTheCard(tx, over, slot, () => next, holes);
    if (ruled.may === "no") return { ok: false, words: ruled.words, writeNo: was.writeNo };
    let landed: boolean;
    if (read === null && page === null) {
      await tx.matchScorecard.upsert({
        where: key,
        update: { strokes: JSON.stringify(next), ...stampsOf(was, next, null, []), ...STAMPED },
        create: { eventId, matchId, slot, strokes: JSON.stringify(next), ...STAMPED_NEW, ...stampsOfTheFirst(was, next, null, []) },
      });
      landed = true;
    } else if (existing) {
      const won = await tx.matchScorecard.updateMany({
        where: { id: existing.id, strokes: existing.strokes, sends: existing.sends },
        data: { strokes: JSON.stringify(next), ...stampsOf(was, next, page, took), ...STAMPED },
      });
      landed = won.count > 0;
    } else {
      // Skipped rather than caught: a refused insert would take the transaction with it.
      const made = await tx.matchScorecard.createMany({
        data: [{ eventId, matchId, slot, strokes: JSON.stringify(next), ...STAMPED_NEW, ...stampsOfTheFirst(was, next, page, took) }],
        skipDuplicates: true,
      });
      landed = made.count > 0;
    }
    if (!landed) {
      // The row moved between the read above and this write: never overwritten.
      const now = await tx.matchScorecard.findUnique({ where: key, select: { strokes: true, writeNo: true } });
      return { ok: false, theirs: storedCard(now?.strokes ?? "[]", holes), words: CHANGED_WHILE_SAVING, writeNo: now?.writeNo ?? was.writeNo, wait: "moment" };
    }
    await ruled.finish();
    // Every write of this card moves its number on, a hole changed or not (`STAMPED`).
    return { ok: true, stored: next, then: ruled.then, over: ruled.over, writeNo: was.writeNo + 1, ...named };
  });
}

/**
 * A RESULTS FILE'S CARD, put on its side of the match its row was read for (n13). The file is its own round's: the caller
 * freezes the round once, after the last row, and has put the blanks of its card back from the club's (`blanksKeepSaved`).
 */
export async function fileMatchSideCard(card: SideCard & { seen: Sides }): Promise<"filed" | "redrawn" | "busy"> {
  try {
    const wrote = await putSideCard(card, { read: null, holes: card.strokes.length, firstHole: 1, over: null, page: null });
    return wrote.ok ? "filed" : wrote.redrawn ? "redrawn" : "busy";
  } catch (e) {
    if (redrawBusy(e)) return "busy";
    throw e;
  }
}
