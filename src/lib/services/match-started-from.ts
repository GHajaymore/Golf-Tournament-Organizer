import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { CardCell } from "@/lib/domain/card-write";
import {
  ROW_HELD,
  heldAs,
  leftOnTheRow,
  putBack,
  rulingOnACard,
  sideCardKey,
  underOnceWorked,
  type HeldMatch,
  type MatchCards,
  type RowHeld,
  type Sides,
} from "@/lib/domain/entry-under";
import {
  MATCH_STANDS,
  RESULT_STANDS_MEANWHILE,
  asRead,
  notFinishedToConfirm,
  holesWithScores,
  notClearedWords,
  notJudgedWords,
  resultInWords,
  sawThisResult,
  scoresNotClearedWords,
  standingInWords,
  standsKey,
  holesIn,
  strokesNotSavedOverHolesWords,
  strokesNotSavedWords,
  unnamedByClear,
  type CardHeld,
  type LeftOut,
  type MatchStands,
  type SeenByClear,
} from "@/lib/domain/match-started-from";
import { concessionOnRecord } from "@/lib/domain/concession-kept";
import type { MatchOfTheSheet } from "@/lib/domain/match-start";
import { asDrawn, sidesOf, STAMPED } from "@/lib/domain/drawn-as-seen";
import { readSends, sendsColumn, sendsOfAMovedCard, type Sends } from "@/lib/domain/save-order";
import { stillInOrder } from "@/lib/services/save-order";
import { underStillKept } from "@/lib/services/concession-kept";
import { matchStartsFor } from "@/lib/services/match-start";
import { matchSideNames } from "@/lib/services/side-names";
import { effectiveScoreStatus, settingsOf } from "@/lib/services/tournament";
import { allowsAutoConfirm } from "@/lib/tournament-settings";

/**
 * THE MATCH A SAVE STARTED FROM, ASKED OF THE DATABASE. The rule, and why, is in `domain/match-started-from.ts`; here are the
 * cards it needs, and the questions the writers ask: strokes, a Clear, a press that judges a result, and a result worked again
 * from its cards.
 */
type Db = Prisma.TransactionClient;
/** The match as the caller read it: its sides, and how it stood. */
export type StandingMatch = MatchOfTheSheet &
  MatchStands & { id: string; eventId: string; playerAId: string; playerBId: string; teamAId: string; teamBId: string; absentSide: string };

const list = (json: string): unknown[] => {
  try {
    const raw: unknown = JSON.parse(json);
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
};

/** Every stroke card of a match as stored, by `domain/entry-under.ts`'s keys. A pick-up is "P", and outranks a stroke beside it. */
async function matchCards(match: { id: string } & Sides, total: number, db: Db = prisma): Promise<MatchCards> {
  const cells = (strokes: string, pickedUp = "[]"): CardCell[] => {
    const [s, p] = [list(strokes), list(pickedUp)];
    return Array.from({ length: total }, (_, i): CardCell => {
      const stroke = s[i];
      return p[i] === true ? "P" : typeof stroke === "number" ? stroke : null;
    });
  };
  if (match.teamAId && match.teamBId) {
    const cards = await db.teamScorecard.findMany({ where: { matchId: match.id }, select: { teamId: true, playerId: true, strokes: true, pickedUp: true } });
    return Object.fromEntries(cards.map((c) => [sideCardKey(c.teamId, c.playerId), cells(c.strokes, c.pickedUp)]));
  }
  const cards = await db.matchScorecard.findMany({ where: { matchId: match.id }, select: { slot: true, strokes: true } });
  return Object.fromEntries(cards.map((c) => [c.slot, cells(c.strokes)]));
}

/** The match a stroke card is saved over: as the caller read it, and what its screen says it started from. */
export interface OverAMatch {
  match: StandingMatch;
  startedFrom: unknown;
  /** "The match shown stands over these scores" (`rulingOnACard`). */
  stands?: boolean;
  /** Who saves the card, for the history where an entry comes back with its concession. */
  by: string;
}
/** What becomes of the match: left as it is, worked from its cards next, or put back already. */
export type MatchThen = "leave" | "work" | "back";
export type RuledOnACard =
  | { may: "no"; words: string }
  /** `finish` writes what the match keeps, or the entry back: after the card has landed, in the same transaction. */
  | { may: "yes"; then: MatchThen; over: string; finish: () => Promise<void> };

/** What an entry put back says of its order: every hole is the entry's, as it says there, kept under the Clear the hole was under. */
const stampsOfAnEntryPutBack = (row: { writeNo: number; sends: string }, says: readonly (string | null)[]): string =>
  sendsColumn(sendsOfAMovedCard({ match: readSends(row.sends, says.length), no: row.writeNo + 1, holds: says, moved: says.map((_, i) => i) }));

/**
 * MAY THIS CARD BE SAVED, AND WHAT BECOMES OF ITS MATCH (`domain/entry-under.ts`)? Asked inside the card's own transaction,
 * before the card is written, so a refused card is not kept either.
 *
 * The Match row is held FOR UPDATE first, then its cards are read: two phones' saves of one match are judged one after the
 * other, each on what the other stored. Without it the last score could come off while the other side's went on, each seeing
 * no other, and the result would stand over a score. LOCK ORDER: Event, then Team (`side-in-round.ts`), then Match, then cards.
 *
 * An entry is its own pair's. Drawn again with other players, a match keeps none (`redrawMatchSides`), and what is written here is
 * written for the two sides the save was let in for, and stamped: the database refuses a result that names no draw (A075).
 *
 * A CARD THAT MOVES A HOLE SAYS SO ON ITS MATCH, HERE (the late tap, cases 19c and 22, 25 Dec 2026). The match is worked from
 * its cards after this transaction, by another write, and a tap from before the score could land in
 * between and be written over it. So `finish` stamps each hole whose cell differs (`sendsOfAMovedCard`) at the match's next
 * number, with `STAMPED`, always: the number and the stamp move together. It needs no page, so a card from a page that says
 * no order is covered too. A card sent again as it is moves no cell, and says nothing. An entry put back is on the whole match, so
 * every hole is stamped, with what the entry says there and under the Clear it was under. Where that is every hole (an absence recorded
 * after a Clear), a score from before the Clear is still asked about on a card nobody has begun since (27 Dec 2026).
 */
export async function ruleOnTheCard(tx: Prisma.TransactionClient, over: OverAMatch, key: string, now: (stored: readonly CardCell[]) => CardCell[], total: number): Promise<RuledOnACard> {
  const { match, startedFrom, stands } = over;
  const sides: Sides = { teamAId: match.teamAId, teamBId: match.teamBId };
  await tx.$queryRaw`SELECT "id" FROM "Match" WHERE "id" = ${match.id} FOR UPDATE`;
  const row = await tx.match.findUnique({ where: { id: match.id }, select: { ...ROW_HELD, scoredAt: true, writeNo: true, sends: true } });
  if (!row) return { may: "no", words: "That match is no longer in this tournament." };
  // A concession beneath a result the clock has approved is not kept again with the entry these scores go over.
  const standing = { ...row, under: await underStillKept(match.id, row, tx) };
  const cards = await matchCards({ id: match.id, ...sides }, total, tx);
  const sheet = { ...match, holes: row.holes };
  const startOf = await matchStartsFor(match.eventId, tx);
  const { startHole } = startOf(sheet);
  const before = cards[key] ?? new Array<CardCell>(total).fill(null);
  const after = now(before);
  /** The holes whose cell this save changes: what it moves, whatever was pressed. */
  const moved = Array.from({ length: total }, (_, i) => i).filter((i) => (after[i] ?? null) !== (before[i] ?? null));
  const ruling = rulingOnACard({ row: standing, sides, cards, key, now: after, total, startHole, startedFrom, seen: standsKey(match), stands });
  if (ruling.may === "no") {
    if (ruling.why === "signed") return { may: "no", words: RESULT_STANDS_MEANWHILE };
    if (ruling.why === "holes") return { may: "no", words: strokesNotSavedOverHolesWords(holesWithScores(row.holes, [])) };
    return { may: "no", words: strokesNotSavedWords(resultInWords(row.holes, startHole, await matchSideNames(match, tx)), sides.teamAId && sides.teamBId ? "sides" : "players") };
  }
  const left = ruling.then === "back" ? row : leftOnTheRow(standing, ruling);
  return {
    may: "yes",
    then: ruling.then,
    over: standsKey({ ...row, resultOnly: left.resultOnly }),
    finish: async () => {
      const holds = Array.from({ length: total }, (_, i) => {
        const hole = list(row.holes)[i];
        return typeof hole === "string" ? hole : null;
      });
      const stamped = moved.length > 0 ? sendsColumn(sendsOfAMovedCard({ match: readSends(row.sends, total), no: row.writeNo + 1, holds, moved })) : null;
      if (ruling.then === "back") {
        const { entry } = ruling;
        const startsAt = startOf({ ...match, holes: entry.holes }).startHole;
        const back = putBack(entry, new Date(), startsAt);
        const entered = holesIn(entry.holes);
        const says = Array.from({ length: total }, (_, i) => entered[i] ?? null);
        const { count } = await tx.match.updateMany({
          where: { id: match.id, ...asDrawn(sidesOf(match), match), ...asRead(row), ...stillInOrder(row) },
          data: { ...back, sends: stampsOfAnEntryPutBack(row, says), ...STAMPED },
        });
        const line = count > 0 ? concessionOnRecord({ ...match, forfeitedBy: row.forfeitedBy }, back, startsAt) : null;
        if (line) await tx.auditLog.create({ data: { eventId: match.eventId, matchId: match.id, actor: over.by || "system", ...line } });
      } else if (stamped !== null || left.under !== row.under || left.resultOnly !== row.resultOnly) {
        await tx.match.updateMany({
          where: { id: match.id, ...asDrawn(sidesOf(match), match), ...asRead(row) },
          data: { under: left.under, resultOnly: left.resultOnly, ...STAMPED, ...(stamped === null ? {} : { sends: stamped }) },
        });
      }
    },
  };
}

/** The match as the club holds it now, for the answer to a save (`heldAs`). */
export async function heldMatch(matchId: string): Promise<HeldMatch | undefined> {
  const row = await prisma.match.findUnique({ where: { id: matchId }, select: { ...ROW_HELD, writeNo: true } });
  return row ? heldAs(row) : undefined;
}

/** The same result pressed again, over a score on its way to it: it is the newest entry now, so it is not one kept under scores. */
export async function enteredAgain(match: MatchStands & { id: string; eventId: string; under: string }): Promise<void> {
  if (match.under !== "") await prisma.match.updateMany({ where: { id: match.id, eventId: match.eventId, ...asRead(match) }, data: { under: "" } });
}

/** What stands for this match now, in words, or null where it has no result. */
const standingOf = async (match: StandingMatch, db: Db = prisma): Promise<string | null> =>
  standingInWords(match, (await matchStartsFor(match.eventId, db))(match).startHole, await matchSideNames(match, db));

/** Every stroke card this match has, players' and sides', as a Clear reads them before it takes them off. */
type CardOnIt = CardHeld & { id: string; writeNo: number; sends: string };
export async function cardsOnTheMatch(match: { id: string; eventId: string }, db: Db): Promise<{ players: CardOnIt[]; sides: CardOnIt[] }> {
  const where = { eventId: match.eventId, matchId: match.id };
  const players = await db.matchScorecard.findMany({ where, select: { id: true, slot: true, strokes: true, writeNo: true, sends: true } });
  const sides = await db.teamScorecard.findMany({ where, select: { id: true, strokes: true, pickedUp: true, writeNo: true, sends: true } });
  return { players: players.map((c) => ({ ...c, pickedUp: "[]" })), sides: sides.map((c) => ({ ...c, slot: "" })) };
}

/** What each stroke card of a match keeps of its presses, for a tap or a Final result that is judged beside them (`withTheCardsPresses`, `pressInOrder`). */
export async function pressesOnTheCards(match: { id: string; eventId: string }, holes: number, db: Db = prisma): Promise<Sends[]> {
  const { players, sides } = await cardsOnTheMatch(match, db);
  return [...players, ...sides].map((card) => readSends(card.sends, holes));
}

/**
 * Why a Clear is refused, or null. Asked inside its own transaction, of the row and the cards it is about to empty. What it did
 * not name is said: who won, where the match has a result; how many holes have scores, where it has none yet.
 */
export async function whyNotCleared(match: StandingMatch, total: number, cards: readonly CardHeld[], seen: SeenByClear, db: Db): Promise<string | null> {
  const unnamed = unnamedByClear(match, cards, seen, total);
  if (unnamed === null) return null;
  // The concession was on the screen, so the holes are what it has not seen.
  const standing = unnamed === "strokes" ? null : await standingOf(unnamed === "holes" ? { ...match, forfeitedBy: "" } : match, db);
  return standing !== null ? notClearedWords(standing) : scoresNotClearedWords(holesWithScores(match.holes, cards), match.teamAId && match.teamBId ? "sides" : "players");
}

/** A card changed between a Clear's read of it and its delete. Thrown, so that nothing of the Clear is kept. */
export class CardChangedMeanwhile extends Error {}
/** Takes those cards off, each only while it is as it was read. One begun since was never on the match this Clear judged, and stays. */
export async function takeCardsOff({ players, sides }: { players: readonly CardOnIt[]; sides: readonly CardOnIt[] }, db: Db): Promise<void> {
  for (const { id, strokes } of players) {
    if ((await db.matchScorecard.deleteMany({ where: { id, strokes } })).count === 0) throw new CardChangedMeanwhile();
  }
  for (const { id, strokes, pickedUp } of sides) {
    if ((await db.teamScorecard.deleteMany({ where: { id, strokes, pickedUp } })).count === 0) throw new CardChangedMeanwhile();
  }
}

/** Why a Confirm or a Dispute is refused, or null: the result it was shown (`seen`, whatever was posted) is not the one that stands. */
export async function whyNotJudged(match: StandingMatch, seen: unknown, done: "confirmed" | "disputed"): Promise<string | null> {
  return sawThisResult(seen, match) ? null : notJudgedWords(await standingOf(match), done);
}

/**
 * Why each of these was left out of an approval, asked of the club as it stands after it. A result that confirmed itself, where
 * players approve, is signed off here as it is on every screen, though its row still says it waits.
 */
export async function whyLeftOut(eventId: string, ids: readonly string[], shown: ReadonlyMap<string, unknown>): Promise<LeftOut[]> {
  if (ids.length === 0) return [];
  const [event, rows] = await Promise.all([
    prisma.event.findUnique({ where: { id: eventId } }),
    prisma.match.findMany({ where: { id: { in: [...ids] }, eventId } }),
  ]);
  const confirmsItself = event !== null && allowsAutoConfirm(settingsOf(event));
  const startOf = await matchStartsFor(eventId);
  const left: LeftOut[] = [];
  for (const id of ids) {
    const row = rows.find((r) => r.id === id);
    const status = row ? effectiveScoreStatus(row, confirmsItself) : "pending";
    if (!row) left.push({ id, is: "not-here", standing: null });
    else if (!sawThisResult(shown.get(id), row)) left.push({ id, is: "changed", standing: await standingOf(row) });
    else if (status === "disputed") left.push({ id, is: "disputed", standing: null });
    else if (status === "confirmed" || status === "auto-confirmed") left.push({ id, is: "signed-off", standing: null });
    // Shown as it is, and still being played: there is no result to confirm.
    else if (notFinishedToConfirm(row, startOf(row).startHole, true) !== null) left.push({ id, is: "not-finished", standing: null });
    else left.push({ id, is: "changed", standing: await standingOf(row) });
  }
  return left;
}

/** What a row keeps once these holes, worked from its cards, are stored over it; null, and what is there stands (`underOnceWorked`). */
export async function keptOnceWorked(match: { id: string } & Sides, row: RowHeld, judged: ReadonlySet<string>, holes: string, total: number): Promise<string | null> {
  return underOnceWorked({ row, sides: match, cards: await matchCards(match, total), holes, total, judged });
}

/** A sign-off, dispute or reopening whose row had moved: true where somebody else had already done the same to the same result. */
export async function judgedMeanwhile(match: MatchStands & { id: string; eventId: string }, status: string): Promise<boolean> {
  const now = await prisma.match.findFirst({ where: { id: match.id, eventId: match.eventId }, select: MATCH_STANDS });
  return now !== null && now.scoreStatus === status && now.holes === match.holes && now.resultOnly === match.resultOnly && now.forfeitedBy === match.forfeitedBy;
}
