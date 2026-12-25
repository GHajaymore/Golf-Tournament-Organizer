import "server-only";
import { prisma } from "@/lib/db";
import { cleanStrokes } from "@/lib/domain/score-payload";
import { writeWhatChanged, cardConflictWords, type CardCell } from "@/lib/domain/card-write";
import { sideCardKey } from "@/lib/domain/entry-under";
import { ruleOnTheCard, type MatchThen, type OverAMatch, type RuledOnACard } from "@/lib/services/match-started-from";
import { storedCard } from "@/lib/services/scorecard-write";
import { cardOfRow, scoreWrite, type ScoreDb } from "@/lib/services/side-in-round";
import { EVENT_BUSY_REFUSAL, goOnIfBusy, refusedIfBusy } from "@/lib/services/round-cards";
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
  /** `then`: what the save did to its match (`ruleOnTheCard`), and `over`, the match it was let write over. "leave" where there is none. */
  | { ok: true; stored: CardCell[]; then: MatchThen; over: string }
  | { ok: false; words: string; theirs?: CardCell[]; /** Refused only for now: another save landed first, or the tournament was busy (`SideCardWrite`). */ wait?: "later" };

/** The strokes of a row's cells, as `strokes` stores them: a picked-up hole has none. */
export function strokesOfCells(cells: readonly CardCell[]): (number | null)[] {
  return cells.map((c) => (typeof c === "number" ? c : null));
}

/** A card of no match leaves none to work. */
const NO_MATCH: RuledOnACard = { may: "yes", then: "leave", over: "", finish: async () => undefined };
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
  /** The match as the caller read it, and what its screen names. Null for a side's card in a round of no matches. */
  over: OverAMatch | null;
}): Promise<TeamCardWrite> {
  const { eventId, round, matchId, teamId, playerId, pickedUp, readCard, holes, firstHole, over } = input;
  const key = { stageId_matchId_teamId_playerId: { stageId: round.id, matchId, teamId, playerId } };
  const who = { teamId, playerIds: playerId ? [playerId] : [], overAMatch: over !== null };
  const rule = (db: ScoreDb, now: (stored: readonly CardCell[]) => CardCell[]): Promise<RuledOnACard> =>
    over === null ? Promise.resolve(NO_MATCH) : ruleOnTheCard(db, over, sideCardKey(teamId, playerId), now, holes);
  const sent: CardCell[] = pickedUp ? input.strokes.map((s, i) => (pickedUp[i] ? "P" : s)) : input.strokes;
  const row = (cells: readonly CardCell[]) => ({ strokes: JSON.stringify(strokesOfCells(cells)), pickedUp: JSON.stringify(picksOf(cells)) });
  const held = { id: true, strokes: true, pickedUp: true } as const;

  let wrote: TeamCardWrite;
  if (readCard === undefined) {
    const card = strokesOfCells(sent);
    // What the row held, read inside the write's transaction (Best Ball only): the same card sent again starts no side.
    const before = async (db: ScoreDb) => cardOfRow(await db.teamScorecard.findUnique({ where: key, select: { strokes: true } }));
    // Sent with no pick-ups shown, the stored ones stay as they are (below), so they are no change.
    const whole = (stored: readonly CardCell[]): CardCell[] => sent.map((s, i) => (!pickedUp && stored[i] === "P" ? "P" : s));
    const save = () => scoreWrite(eventId, round, { ...who, card, before }, async (db): Promise<{ landed: boolean; result: TeamCardWrite }> => {
      const ruled = await rule(db, whole);
      if (ruled.may === "no") return { landed: false, result: { ok: false, words: ruled.words } };
      const stored = await db.teamScorecard.upsert({
        where: key,
        // `pickedUp` only when the caller sent it: a save from a screen that knows
        // nothing about picking up must not wipe the marks another one recorded.
        update: pickedUp ? row(sent) : { strokes: row(sent).strokes },
        create: { eventId, stageId: round.id, matchId, teamId, playerId, ...row(sent) },
        select: held,
      });
      await ruled.finish();
      return { landed: true, result: { ok: true, stored: cellsOfRow(stored, holes), then: ruled.then, over: ruled.over } };
    });
    const now = await refusedIfBusy(save, EVENT_BUSY_REFUSAL);
    // Somebody is changing the draw or the sides: nothing was stored, and he is told to send it again.
    if ("error" in now) return { ok: false, words: now.error, wait: "later" };
    wrote = now;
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
    const save = () => scoreWrite(eventId, round, { ...who, card, before }, async (db): Promise<{ landed: boolean; result: TeamCardWrite | null }> => {
      const ruled = await rule(db, () => verdict.card);
      if (ruled.may === "no") return { landed: false, result: { ok: false, words: ruled.words } };
      const saved: TeamCardWrite = { ok: true, stored: verdict.card, then: ruled.then, over: ruled.over };
      if (existing) {
        const won = await db.teamScorecard.updateMany({
          where: { id: existing.id, strokes: existing.strokes, pickedUp: existing.pickedUp },
          data: { strokes: JSON.stringify(card), pickedUp: JSON.stringify(picksOf(verdict.card)) },
        });
        if (won.count > 0) await ruled.finish();
        return { landed: won.count > 0, result: won.count > 0 ? saved : null };
      }
      // A first card the unique key refuses did not land: skipped rather than caught, so it never
      // aborts `scoreWrite`'s transaction (Best Ball).
      const made = await db.teamScorecard.createMany({
        data: [{ eventId, stageId: round.id, matchId, teamId, playerId, strokes: JSON.stringify(card), pickedUp: JSON.stringify(picksOf(verdict.card)) }],
        skipDuplicates: true,
      });
      if (made.count > 0) await ruled.finish();
      return { landed: made.count > 0, result: made.count > 0 ? saved : null };
    });
    const swapped = await refusedIfBusy(save, EVENT_BUSY_REFUSAL);
    if (swapped !== null && "error" in swapped) return { ok: false, words: swapped.error, wait: "later" };
    if (swapped === null) {
      const now = await prisma.teamScorecard.findUnique({ where: key, select: held });
      return { ok: false, words: "This card was changed elsewhere while you were saving. Nothing was overwritten.", theirs: cellsOfRow(now, holes), wait: "later" };
    }
    wrote = swapped;
  }
  // A side's card is aggregated net of each partner's handicap, so a team round freezes on its first card like any other.
  await goOnIfBusy(async () => {
    if (wrote.ok && isReturnedCard(strokesOfCells(wrote.stored))) await freezeRoundHandicaps(eventId, round.id);
    else if (wrote.ok) await handicapsFollowAgain(eventId, round.id);
  });
  return wrote;
}
