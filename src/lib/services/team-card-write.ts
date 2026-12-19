import "server-only";
import { prisma } from "@/lib/db";
import { cleanStrokes } from "@/lib/domain/score-payload";
import { writeWhatChanged, cardConflictWords, type CardCell } from "@/lib/domain/card-write";
import { storedCard } from "@/lib/services/scorecard-write";
import { cardOfRow, scoreWrite, type ScoreDb } from "@/lib/services/side-in-round";
import { freezeRoundHandicaps, handicapsFollowAgain } from "@/lib/services/round-handicap";
import { isReturnedCard } from "@/lib/domain/round-handicap";

/**
 * WRITING ONE CARD OF A SIDE (`TeamScorecard`): a partner's own ball in a four-ball, or the side's one card (N-F1b,
 * 12 Dec 2026). The console and the signed-in player (`saveTeamScorecard`) and the round code (`savePlayMatchCard`) both
 * come here; the twin of `writeMatchSideCard`.
 *
 * The console used to write the card whole, so a screen opened before a player saved the 10th put its blank 10th back over
 * it. With a `readCard` the rule is every card's (`writeWhatChanged`): only the holes this caller changed are written, only
 * where the stored hole is still the one it read, and a hole both changed writes nothing and comes back to be asked about.
 * The write lands only while the row still holds what was compared. Without one the card is written whole, as before.
 *
 * A HOLE IS ONE CELL: its strokes, or "P" where the ball was picked up there, on a card that takes pick-ups
 * (`sideTakesPickUps`, asked by `saveTeamScorecard` before it comes here; the round code's card is always in a match). So a
 * pick-up pressed or taken back is a change like any other. A caller whose card shows no pick-ups sends no `pickedUp`:
 * a hole it did not touch keeps its pick-up, and a score it types on a hole picked up elsewhere is a conflict.
 *
 * It also FREEZES the round's handicaps once a returned card is stored (`audit-guards.test.ts`).
 */
export type TeamCardWrite =
  | { ok: true; stored: CardCell[] }
  | { ok: false; words: string; theirs?: CardCell[] };

/** The strokes of a row's cells, as `strokes` stores them: a picked-up hole has none. */
export function strokesOfCells(cells: readonly CardCell[]): (number | null)[] {
  return cells.map((c) => (typeof c === "number" ? c : null));
}

const picksOf = (cells: readonly CardCell[]) => (cells.some((c) => c === "P") ? cells.map((c) => c === "P") : []);

/** A row's card as cells, fitted to the round. A pick-up beside a stroke (an older write) reads as picked up, as the match reads it. */
export function cellsOfRow(row: { strokes: string; pickedUp: string } | null, holes: number): CardCell[] {
  if (!row) return new Array<CardCell>(holes).fill(null);
  let picks: unknown = [];
  try {
    picks = JSON.parse(row.pickedUp);
  } catch {
    picks = [];
  }
  return storedCard(row.strokes, holes).map((s, i) => (Array.isArray(picks) && picks[i] === true ? "P" : s));
}

/** A side's card as a phone sends it, "P" where the ball was picked up: the strokes, and where it was. */
export function sentCells(sent: unknown): { strokes: unknown; pickedUp?: boolean[] } {
  if (!Array.isArray(sent) || !sent.includes("P")) return { strokes: sent };
  return { strokes: sent.map((c: unknown) => (c === "P" ? null : c)), pickedUp: sent.map((c: unknown) => c === "P") };
}

/** The card a caller says it read: a scorecard, where a hole may also be "P". Null: it is not one. */
function cleanRead(raw: unknown, holes: number): CardCell[] | null {
  if (!Array.isArray(raw)) return null;
  const strokes = cleanStrokes(raw.map((c: unknown) => (c === "P" ? null : c)), holes);
  return strokes && strokes.map((s, i) => (raw[i] === "P" ? "P" : s));
}

/** The stored card, where the one sent changes nothing on it (`strokesOverTheMatch`); null where it would. Writes nothing. */
export async function teamCardHeld(input: {
  stageId: string;
  matchId: string;
  teamId: string;
  playerId: string;
  strokes: (number | null)[];
  pickedUp?: boolean[];
  readCard?: unknown;
  holes: number;
}): Promise<CardCell[] | null> {
  const { stageId, matchId, teamId, playerId, strokes, pickedUp, holes } = input;
  const row = await prisma.teamScorecard.findUnique({ where: { stageId_matchId_teamId_playerId: { stageId, matchId, teamId, playerId } }, select: { strokes: true, pickedUp: true } });
  const stored = cellsOfRow(row, holes);
  const read = input.readCard === undefined ? stored : cleanRead(input.readCard, holes);
  if (!read) return null;
  // Sent whole with no pick-ups shown, the write would leave the stored ones as they are (below), so they are no change.
  const kept = (i: number) => !pickedUp && input.readCard === undefined && stored[i] === "P";
  const sent: CardCell[] = strokes.map((s, i) => (pickedUp?.[i] || kept(i) ? "P" : s));
  const verdict = writeWhatChanged<CardCell>({ read, sent, stored });
  return verdict.ok && verdict.wrote.length === 0 ? stored : null;
}

export async function writeTeamCard(input: {
  eventId: string;
  round: { id: string; format: string };
  matchId: string;
  teamId: string;
  /** Whose ball; "" where the side returns one card. */
  playerId: string;
  /** Already cleaned and fitted to the round (`cleanStrokes`). */
  strokes: (number | null)[];
  /** Per hole, picked up, as the caller's card shows it. Left out by a card that shows none. */
  pickedUp?: boolean[];
  /** The card as this caller READ it, "P" where it showed a pick-up. */
  readCard?: unknown;
  holes: number;
  firstHole: number;
}): Promise<TeamCardWrite> {
  const { eventId, round, matchId, teamId, playerId, pickedUp, readCard, holes, firstHole } = input;
  const key = { stageId_matchId_teamId_playerId: { stageId: round.id, matchId, teamId, playerId } };
  const who = { teamId, playerIds: playerId ? [playerId] : [] };
  const sent: CardCell[] = pickedUp ? input.strokes.map((s, i) => (pickedUp[i] ? "P" : s)) : input.strokes;
  const row = (cells: readonly CardCell[]) => ({ strokes: JSON.stringify(strokesOfCells(cells)), pickedUp: JSON.stringify(picksOf(cells)) });
  const held = { id: true, strokes: true, pickedUp: true } as const;

  let wrote: TeamCardWrite;
  if (readCard === undefined) {
    const card = strokesOfCells(sent);
    // What the row held, read inside the write's transaction (Best Ball only): the same card sent again starts no side.
    const before = async (db: ScoreDb) => cardOfRow(await db.teamScorecard.findUnique({ where: key, select: { strokes: true } }));
    const now = await scoreWrite(eventId, round, { ...who, card, before }, async (db) => ({
      landed: true,
      result: await db.teamScorecard.upsert({
        where: key,
        // `pickedUp` only when the caller sent it: a save from a screen that knows
        // nothing about picking up must not wipe the marks another one recorded.
        update: pickedUp ? row(sent) : { strokes: row(sent).strokes },
        create: { eventId, stageId: round.id, matchId, teamId, playerId, ...row(sent) },
        select: held,
      }),
    }));
    wrote = { ok: true, stored: cellsOfRow(now, holes) };
  } else {
    const read = cleanRead(readCard, holes);
    if (!read) return { ok: false, words: "The card you started from is not a scorecard. Reload the page and try again." };
    const existing = await prisma.teamScorecard.findUnique({ where: key, select: held });
    const base = cellsOfRow(existing, holes);
    const verdict = writeWhatChanged<CardCell>({ read, sent, stored: base });
    if (!verdict.ok) return { ok: false, words: cardConflictWords(verdict.conflicts, firstHole), theirs: base };
    const card = strokesOfCells(verdict.card);
    // The strokes compared: the swap lands only while the row still holds them.
    const before = async () => (existing ? cardOfRow(existing) : null);
    const swapped = await scoreWrite(eventId, round, { ...who, card, before }, async (db) => {
      if (existing) {
        const won = await db.teamScorecard.updateMany({
          where: { id: existing.id, strokes: existing.strokes, pickedUp: existing.pickedUp },
          data: { strokes: JSON.stringify(card), pickedUp: JSON.stringify(picksOf(verdict.card)) },
        });
        return { landed: won.count > 0, result: won.count > 0 };
      }
      // A first card the unique key refuses did not land: skipped rather than caught, so it never
      // aborts `scoreWrite`'s transaction (Best Ball).
      const made = await db.teamScorecard.createMany({
        data: [{ eventId, stageId: round.id, matchId, teamId, playerId, strokes: JSON.stringify(card), pickedUp: JSON.stringify(picksOf(verdict.card)) }],
        skipDuplicates: true,
      });
      return { landed: made.count > 0, result: made.count > 0 };
    });
    if (!swapped) {
      const now = await prisma.teamScorecard.findUnique({ where: key, select: held });
      return { ok: false, words: "This card was changed elsewhere while you were saving. Nothing was overwritten.", theirs: cellsOfRow(now, holes) };
    }
    wrote = { ok: true, stored: verdict.card };
  }
  // A side's card is aggregated net of each partner's handicap, so a team round freezes on its first card like any other.
  if (wrote.ok && isReturnedCard(strokesOfCells(wrote.stored))) await freezeRoundHandicaps(eventId, round.id);
  else if (wrote.ok) await handicapsFollowAgain(eventId, round.id);
  return wrote;
}
