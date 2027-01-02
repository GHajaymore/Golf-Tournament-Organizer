import { cache } from "react";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { heldFromBoard } from "../domain/board-hold";
import { everyFigureHoled } from "../domain/pick-up-mark";
import { isReturnedStatus } from "../domain/cards-returned";
import { matchResultStored } from "../domain/committee-figure";
import { redrawRefusal } from "../domain/tournament-status";
import { readDrawnFrom, sidesOf, type Sides } from "../domain/drawn-as-seen";
import { matchHasBegun } from "../domain/single-match";
import { roundOrWeekLabel } from "../domain/round-label";
import { leagueOf, type LockDb } from "./tournament-facts";

/**
 * How many cards a round already holds.
 *
 * Asked before anything that RE-SCORES a round rather than edits it. Changing
 * a round's venue or its format does not touch a single stored stroke — and
 * that is exactly why it is dangerous. Every number stays where it is and the
 * results computed from them change underneath: a different stroke index puts
 * the handicap shots on different holes, a different format counts the same
 * strokes a different way, and nothing on any screen says a thing.
 *
 * The app already refuses-then-reports for a field resize, which DELETES
 * scored matches. This is the quieter cousin: nothing is deleted, so there is
 * no gap to notice afterwards.
 *
 * Counts rows that hold strokes, across the three places a round's scores can
 * live. A row with no strokes on it is not a card somebody returned — it is a
 * placeholder — so it is not counted, and an untouched round reports zero and
 * changes without a fuss.
 */
export async function enteredCardCount(eventId: string, stageId?: string, db: LockDb = prisma): Promise<number> {
  /**
   * Omit the round to ask about the WHOLE EVENT.
   *
   * Added for the destructive organizer actions — regenerating flights,
   * resizing the field — which until now asked `scoredMatchCount`, and that
   * counted Round Robin matches and nothing else. For a medal, a knockout, a
   * team event or a bracket it returned zero, so the "this will destroy
   * results" confirmation never appeared and certified cards were discarded in
   * silence.
   *
   * This function already unions every place a score can live, and its own
   * header calls the resize guard "the app already refuses-then-reports". It
   * did not: it refused on a count that could not see most of the app. Asking
   * one question of one place is the point.
   */
  const round = stageId ? { stageId } : {};
  const throughMatch = stageId ? { match: { stageId } } : {};

  const [stroke, team, match, matchHoles, bracketWins] = await Promise.all([
    db.scorecard.findMany({
      where: { eventId, ...round },
      select: { strokes: true },
    }),
    db.teamScorecard.findMany({
      where: { eventId, ...round },
      select: { strokes: true },
    }),
    // Match cards are keyed on the match, so the round is reached through it.
    db.matchScorecard.findMany({
      where: { eventId, ...throughMatch },
      select: { strokes: true },
    }),
    /**
     * Match play does not store strokes at all.
     *
     * A hole-by-hole result or a final margin lives on the Match itself, so
     * counting only stroke blobs reported ZERO for a match-play round with
     * forty-eight results in it — and the change it was meant to guard sailed
     * through. Found by pointing the guard at a real round rather than by
     * reading it back.
     */
    db.match.findMany({
      where: stageId ? { stageId } : { eventId },
      select: { holes: true, forfeitedBy: true },
    }),
    /**
     * A KNOCKOUT FILES NEITHER A CARD NOR A FIXTURE, which made this count
     * zero for a whole class of tournament while its docstring above claimed
     * to union "every place a score can live".
     *
     * A Bracket Stage stores its results as `BracketWinner` rows. So a
     * straight knockout — one bracket, no qualifying round — returned 0 here
     * with five ties decided, and `scoredMatchCount` is what gates the
     * "this will destroy results" confirmation on resizing the field, moving
     * a player between flights, and changing the formation rule. All three
     * acted without asking.
     *
     * The same fourth-table omission CLAUDE.md records for progress counters,
     * arriving at a destructive guard instead of at a heading.
     *
     * ONLY AT EVENT LEVEL, because `BracketWinner` has no `stageId` — it is
     * keyed on `(eventId, key)`. That is exactly the form the three
     * destructive callers use (`scoredMatchCount(eventId)`), so the hole is
     * closed where it was open; a per-stage caller asks a question this table
     * cannot answer and is left as it was.
     */
    stageId
      ? Promise.resolve([] as { winnerId: string }[])
      : db.bracketWinner.findMany({ where: { eventId }, select: { winnerId: true } }),
  ]);

  const cards = [...stroke, ...team, ...match].filter((r) => hasAStroke(r.strokes)).length;
  // A CONCESSION IS A RESULT, with no hole on it: somebody's opponent has the points. Counting holes alone let a redraw
  // delete a conceded match without a word (review of #1780).
  const results = matchHoles.filter(matchResultStored).length;
  // A decided tie is a result. An empty winner is a slot nobody has filled.
  const decided = bracketWins.filter((w) => w.winnerId.trim() !== "").length;
  return cards + results + decided;
}

/**
 * Whether a stored strokes blob holds an actual score.
 *
 * `"[]"`, `"[null,null,...]"` and unparseable rubbish all mean "nobody has
 * written anything here". Treating those as cards would make an untouched
 * round refuse to have its venue set, which is the one moment setting it is
 * completely safe.
 */
export function hasAStroke(json: string): boolean {
  try {
    const arr = JSON.parse(json) as unknown;
    return Array.isArray(arr) && arr.some((v) => typeof v === "number" && v > 0);
  } catch {
    return false;
  }
}


/**
 * Whether a match holds a per-hole result.
 *
 * The array holds "A" | "B" | "H" | null, so the stroke check above — which
 * looks for a positive NUMBER — sees nothing in it. Two shapes of score, two
 * readers; one reader would have quietly meant "no scores here".
 */
export function hasAResult(json: string): boolean {
  try {
    const arr = JSON.parse(json) as unknown;
    return Array.isArray(arr) && arr.some((v) => typeof v === "string" && v.trim() !== "");
  } catch {
    return false;
  }
}

/**
 * WHICH OF THESE MATCHES HAVE BEEN PLAYED: a hole decided, a card with a stroke on it, or a side's card, which is filed under
 * its match and may be saved before any hole is. A concession with nothing else is not one: no card decides it.
 */
export async function playedOf<M extends { id: string; holes: string; matchScorecards: { strokes: string }[] }>(
  db: LockDb,
  matches: readonly M[],
): Promise<M[]> {
  const sideCards = matches.length ? await db.teamScorecard.findMany({ where: { matchId: { in: matches.map((m) => m.id) } }, select: { matchId: true, strokes: true } }) : [];
  return matches.filter(
    (m) => hasAResult(m.holes) || m.matchScorecards.some((c) => hasAStroke(c.strokes)) || sideCards.some((c) => c.matchId === m.id && hasAStroke(c.strokes)),
  );
}

/** One player's strokes for one round, whichever table they were stored in. */
export type PlayerStrokes = {
  readonly playerId: string;
  readonly stageId: string;
  readonly strokes: string;
  /**
   * What the scorer said of each hole (`Scorecard.pickUpMarks`, read through `storedPickUpMarks`). Null when the
   * card says nothing. A match's or a side's number is always a score holed out (`everyFigureHoled`). REQUIRED, so a reader
   * of these strokes can always tell a pick-up from a score holed in the same figure.
   */
  readonly pickUpMarks: string | null;
  /**
   * THE CARD IS RETURNED (Rule 3.3b; WA-2b, 6 Dec 2026; Golf Product Lead, 22 Dec 2026, Q2): a stroke `Scorecard` that is
   * `certified` or `approved` (`isReturnedStatus`). One only `entered` is written down and can still change, so before the
   * round is closed it holds the money (`cardHoldsTheMoney`). A MATCH's card is agreed, not certified (Rule 3.2), so it is
   * returned as it is in, as it always was: a round with fixtures is decided by them (`cardsCanSettle`). A SIDE's
   * stroke-play card (`bySide`) is never returned before the close. REQUIRED, so every reader of these strokes can ask it.
   */
  readonly returned: boolean;
  /**
   * ONE BALL OF A SIDE'S STROKE-PLAY CARD: a four-ball, best ball or shamble round with no fixtures (Golf Product Lead,
   * 24 Dec 2026). In stroke play a side has a card like anybody and one partner certifies it (Rules 3.3b and 23.2b), but
   * the app stores no signature for it. So the committee takes it when the round is closed, or the tournament completed,
   * and never before: `returned` is false until then, whichever door typed the last hole. REQUIRED, so a screen can say
   * the round's money is final at the close, and never "cards not returned yet", which nobody could act on.
   */
  readonly bySide: boolean;
  /**
   * Somebody has said this card is WRONG. Present only when true, so every
   * other row keeps exactly the shape it had.
   *
   * A stroke `Scorecard` says so itself. The match and team tables carry no
   * status: their card is in dispute when the MATCH it was played in is
   * (`Match.scoreStatus`), because what the two sides disagree about is the
   * holes on it. Money reads it: a disputed card's strokes can still change, so
   * a pot holding one waits (`roundMoneyFinality`, `gameNets`, `skinsPotFor`).
   */
  readonly disputed?: true;
};

/** Every card of one tournament, read once a draw: what `roundStrokes` answers from. */
const strokesThisDraw = cache((eventId: string) => readStrokes(eventId));

/**
 * EVERY STROKE A ROUND HOLDS, KEYED BY THE PLAYER WHO PLAYED IT.
 *
 * The counterpart to `enteredCardCount` above: that answers "how many cards
 * are there", this answers "whose, and what is on them". Both exist because a
 * round's scores live in THREE tables and no single one of them is the round.
 *
 *   Scorecard       a stroke round. One row per player.
 *   MatchScorecard  a match round played on full gross cards. One row per SIDE
 *                   of a fixture, keyed "A" or "B", reached through the match.
 *   TeamScorecard   a team round. One row per player — it carries its own
 *                   `playerId`, which is what makes a four-ball readable here.
 *
 * WHY THIS IS A FUNCTION RATHER THAN A QUERY EACH TIME. Every money reader
 * that asked `prisma.scorecard.findMany` alone was silently asking "what did
 * the STROKE players do", and answering nothing on a round that was not one.
 * Two of them were found that way and fixed in place, one at a time:
 *
 *   2026-09-08  a skins pot on a match-play round read zero cards and said
 *               "0 skins · provisional" for ever. £10 in a game that could
 *               not be decided.
 *   2026-09-08  the same pot on a FOUR-BALL, on the wrong assumption that a
 *               team card names no player. It does.
 *   2026-09-09  the derived pots — birdies, eagles, low gross, low net — in
 *               `expenses.ts`, which had never been asked the question at all
 *               and reasoned in a comment that a match round "has nothing to
 *               pay either way". That was true while a match round could not
 *               hold gross cards and stopped being true when it could.
 *
 * A third caller written later must not have to rediscover this, so the rule
 * lives where the data is built rather than in a comment at each sink — the
 * shape `standingRows` uses for manual formats, and for the same reason.
 *
 * GAP-FILLING, IN THAT ORDER, WHICH IS THE PROPERTY THAT MAKES IT SAFE TO PUT
 * UNDER MONEY. A player who already has a card keeps it: the later sources
 * only reach a (round, player) that had nothing. So a stroke round reads
 * exactly as it did before — it holds no rows in the other two tables at all —
 * and nothing that settles today can change its answer.
 *
 * FOURSOMES STAYS OUT, for a reason about golf rather than about storage.
 * Partners play one ball, so the side returns ONE card with nobody's id on it.
 * There is no individual score to attribute, and inventing one would pay a
 * skin to a player who never hit the shot.
 *
 * READ ONCE A DRAW, FOR THE WHOLE TOURNAMENT. One screen of money asks this nine times: each pot for its round, the
 * ledger for all of them. A card carries its round, and the first card wins by round AND player, so one round of the
 * whole list is exactly the list that round's own query gave. Remembered for one draw only (React's `cache`): an
 * action, and the draw that follows a save, read the cards as they are then. Shared, so it is `readonly`.
 */
export async function roundStrokes(eventId: string, stageId?: string): Promise<readonly PlayerStrokes[]> {
  const all = await strokesThisDraw(eventId);
  return stageId ? all.filter((c) => c.stageId === stageId) : all;
}

/** The same cards read NOW on the asker's own client, ONE round's only, and never remembered: for a check under the event's lock. */
export function roundStrokesUnder(db: LockDb, eventId: string, stageId: string): Promise<readonly PlayerStrokes[]> { return readStrokes(eventId, db, stageId); }

async function readStrokes(eventId: string, db: LockDb = prisma, stageId?: string): Promise<readonly PlayerStrokes[]> {
  // One round's, where one is asked for: by the tournament AND the round, in every table.
  const round = stageId ? { stageId } : {};
  const [stroke, match, team, fixtures] = await Promise.all([
    db.scorecard.findMany({
      where: { eventId, ...round },
      select: { playerId: true, stageId: true, strokes: true, status: true, pickUpMarks: true },
    }),
    /**
     * Match cards are keyed on the FIXTURE, so both the round and the player
     * are reached through it. Slot "A" is the match's `playerAId`, "B" its
     * `playerBId` — and a TEAM fixture leaves both empty, which is what keeps
     * a foursome's single card from being filed under somebody.
     */
    db.matchScorecard.findMany({
      where: { eventId, ...(stageId ? { match: { stageId } } : {}) },
      select: {
        slot: true,
        strokes: true,
        match: { select: { stageId: true, playerAId: true, playerBId: true, scoreStatus: true } },
      },
    }),
    db.teamScorecard.findMany({
      where: { eventId, ...round },
      select: { playerId: true, stageId: true, teamId: true, matchId: true, strokes: true },
    }),
    // Every fixture: which rounds are matches at all, and whether the one a side's cards were played in is disputed.
    db.match.findMany({
      where: { eventId, ...round },
      select: { id: true, stageId: true, teamAId: true, teamBId: true, scoreStatus: true },
    }),
  ]);

  const seen = new Set<string>();
  const out: PlayerStrokes[] = [];
  const take = (playerId: string | null, stage: string, strokes: string, pickUpMarks: string | null, held: boolean, returned: boolean, bySide: boolean) => {
    // An empty id is not a player. It is what a team fixture stores, and a
    // strokes list keyed on "" is a junk row every later reader then has to
    // reason about — cheaper to refuse it here than to explain it there.
    if (!playerId) return;
    const key = `${stage}:${playerId}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ playerId, stageId: stage, strokes, pickUpMarks, returned, bySide, ...(held ? { disputed: true as const } : {}) });
  };

  for (const c of stroke) {
    take(c.playerId, c.stageId, c.strokes, c.pickUpMarks, heldFromBoard(c.status), isReturnedStatus(c.status), false);
  }
  // A match's card is agreed, not certified (Rule 3.2): it is returned as it is in (`PlayerStrokes.returned`).
  for (const c of match) {
    take(c.slot === "A" ? c.match.playerAId : c.match.playerBId, c.match.stageId, c.strokes, everyFigureHoled(c.strokes), heldFromBoard(c.match.scoreStatus), true, false);
  }
  /**
   * A SIDE'S CARD IS A MATCH'S CARD ONLY WHERE THE ROUND HAS MATCHES, the question `cardsCanSettle` asks. Never by the
   * card's own `matchId`: a card may name only its side and round. With no fixture it is a stroke-play card, which the
   * committee takes at the close (`PlayerStrokes.bySide`).
   */
  const roundsWithFixtures = new Set(fixtures.map((m) => m.stageId));
  // A team card may name its match or only its side and round. A fixture between two players has no side to name.
  const held = fixtures.filter((m) => m.teamAId !== "" && heldFromBoard(m.scoreStatus));
  for (const c of team) {
    const inDispute = held.some((m) =>
      c.matchId ? m.id === c.matchId : m.stageId === c.stageId && (m.teamAId === c.teamId || m.teamBId === c.teamId),
    );
    const agreedInAMatch = roundsWithFixtures.has(c.stageId);
    take(c.playerId, c.stageId, c.strokes, everyFigureHoled(c.strokes), inDispute, agreedInAMatch, !agreedInAMatch);
  }

  /**
   * A DISQUALIFIED PLAYER'S CARD WINS NOTHING (2026-10-08).
   *
   * Disqualified from the competition is no score in it (Rule 3.3b), and the
   * side games are played off that same card: a player DQ'd for signing a card
   * lower than they took must not then collect the skins it shows. So their
   * strokes are left out here, under every pot at once. Their STAKE is not —
   * a stake is paid or it is not (`potMembership`'s `paidButGone`), and being
   * disqualified is not a refund.
   *
   * Disqualified only. A withdrawal is a different act with its own settled
   * rules for the money (`keepDefaultStakes`, the casual round's leaver), and
   * `roundMoneyFinality` already waits only on the playing field.
   */
  const dq = await db.player.findMany({ where: { eventId, status: "disqualified" }, select: { id: true } });
  if (dq.length === 0) return out;
  const ruledOut = new Set(dq.map((p) => p.id));
  return out.filter((r) => !ruledOut.has(r.playerId));
}

/**
 * The one redraw rule, asked with its words: a round holding any recorded result (a stroke card, a team card, a match
 * card, a tapped hole) is never redrawn. This is the PRE-check, asked on no transaction; the re-check inside a redraw's
 * transaction is `redrawRefusalUnderLock`, the only way to ask on `tx` (B134), so a redraw written later cannot re-check
 * without the locks.
 */
export async function redrawRefusalFor(eventId: string, stageId: string): Promise<string | null> {
  return redrawRefusalOn(prisma, eventId, stageId);
}

async function redrawRefusalOn(db: LockDb, eventId: string, stageId: string): Promise<string | null> {
  const stages = await db.stage.findMany({ where: { eventId }, select: { id: true, type: true, position: true } });
  // A club league's rounds are weeks: "Week 3 has scores", as every league screen says it.
  const event = await db.event.findUnique({ where: { id: eventId }, select: { playKind: true, leaguePoints: true, attendanceMode: true } });
  const league = event ? leagueOf(event) : false;
  const [results, conceded] = await Promise.all([
    enteredCardCount(eventId, stageId, db),
    db.match.findMany({ where: { eventId, stageId, forfeitedBy: { not: "" } }, select: { id: true } }),
  ]);
  return redrawRefusal(roundOrWeekLabel(stages, stageId, league), results, conceded.length);
}

/** Said when a redraw cannot get the round's rows because scores are being written to them this instant (B134). */
export const REDRAW_BUSY_REFUSAL = "Scores are being entered on this round right now. Try the redraw again in a moment.";

/**
 * The same, for a press that is no redraw: marking a round finished, its cut, deleting it. Anything may hold the event's
 * lock then, not only a score.
 */
export const EVENT_BUSY_REFUSAL = "Something else on this tournament is being saved right now. Try again in a moment.";

/**
 * A lock wait that ran out (55P03), a deadlock (40P01), a transaction that could not start (P2034) or one that timed out (P2028), or a
 * statement the database ended for taking too long (57014), which a wait does too — told in words.
 */
export function redrawBusy(e: unknown): boolean {
  const err = e as { code?: string; message?: string; meta?: { code?: string } } | null;
  const text = `${err?.code ?? ""} ${err?.meta?.code ?? ""} ${err?.message ?? ""}`;
  return /55P03|40P01|\b57014\b|P2034|P2028|lock timeout|statement timeout|deadlock detected/i.test(text);
}

/**
 * B145: run a staff write that takes `lockEventFirst`; a busy lock (`redrawBusy`) comes back as the refusal in words, said
 * where the press was, instead of a raw error. Anything else is rethrown. The one place the mapping is applied outside the redraws.
 */
export async function refusedIfBusy<T>(
  run: () => Promise<T>,
  said: string = REDRAW_BUSY_REFUSAL,
): Promise<T | { ok: false; error: string }> {
  try {
    return await run();
  } catch (e) {
    if (redrawBusy(e)) {
      reportBusy(e);
      return { ok: false, error: said };
    }
    throw e;
  }
}

/**
 * WHAT FOLLOWS A CARD ALREADY STORED, WHERE IT COULD WAIT NO LONGER (QA, 20 Dec 2026): the save goes on. A Best Ball round's freeze
 * takes a lock of its own after the card is in; when that wait ran out, the player read the database's words and the match was
 * never worked from the card the club held. The next card in the round asks for the freeze again. ONLY busy is let go, and it is
 * recorded (`reportBusy`); any other fault is thrown as it was. For a step a later save repeats, never for the card itself.
 */
export async function goOnIfBusy(follows: () => Promise<unknown>): Promise<void> {
  try {
    await follows();
  } catch (e) {
    if (!redrawBusy(e)) throw e;
    reportBusy(e);
  }
}

/**
 * A transaction that TIMED OUT (P2028), or a statement that did (57014), may be slow rather than contended (a large field written one
 * match at a time), and would be told as "busy" for ever. It is told in words AND logged, so it can be found; a lock wait or
 * deadlock is the ordinary busy and is not logged.
 */
export function reportBusy(e: unknown): void {
  const err = e as { code?: string; message?: string; meta?: { code?: string } } | null;
  const text = `${err?.code ?? ""} ${err?.meta?.code ?? ""} ${err?.message ?? ""}`;
  if (/P2028/.test(text)) console.error("[event-lock] transaction timed out (P2028), told as busy:", err?.message);
  else if (/\b57014\b|statement timeout/i.test(text)) console.error("[event-lock] the database ended a statement (57014), told as busy:", err?.message);
}

/**
 * THE FIRST LOCK OF EVERY STAFF TRANSACTION THAT WRITES MATCH OR TEAM ROWS (B134, B140): `SET LOCAL lock_timeout = '3s'`,
 * then the Event row `FOR UPDATE`. The redraws take Event before Team, Match and the card tables, so any other transaction
 * that locks those rows must take Event FIRST too, or two of them can each hold what the other wants (deadlock 40P01).
 * Call it before the transaction's first write. `SET LOCAL` is transaction-scoped, so it is safe on a pooled connection.
 */
export async function lockEventFirst(tx: LockDb, eventId: string): Promise<void> {
  await tx.$executeRaw`SET LOCAL lock_timeout = '3s'`;
  await tx.$queryRaw`SELECT id FROM "Event" WHERE id = ${eventId} FOR UPDATE`;
}

/**
 * THE LIMITS OF A WRITE THAT WAITS ITS TURN BEHIND `lockEventFirst` (below). Longer than the staff transactions it
 * waits for (the redraws and the side changes finish inside 10 to 15 s), because the caller is a player's card: he is
 * made to wait, not refused. The lock's own limit is shorter than the transaction's, so a wait that runs out is ended
 * by the database and leaves no connection behind it.
 */
const BEHIND_EVENT_LOCK = { maxWait: 5_000, timeout: 20_000 } as const;

/**
 * READ AND WRITE WHILE NOBODY JOINS OR LEAVES A SIDE (N-JOIN, 12 Dec 2026). `work` runs in one transaction that holds
 * the Event row FOR KEY SHARE: it waits for any transaction that took `lockEventFirst` (every join, removal, draw and
 * redraw) and then sees what it wrote, and the next one waits for this. Two of these do not wait for each other, so two
 * cards landing together are both saved at once. For a write worked out from a round's sides that is not itself staff
 * changing them: the round's first freeze, and a committee's correction that freezes one player.
 *
 * NEVER call it inside a transaction that holds `lockEventFirst`: it opens its own, which would wait for yours.
 */
export async function whileSidesStand<T>(eventId: string, work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL lock_timeout = '15s'`;
    await tx.$queryRaw`SELECT id FROM "Event" WHERE id = ${eventId} FOR KEY SHARE`;
    return work(tx);
  }, BEHIND_EVENT_LOCK);
}

/**
 * THE REDRAW'S RE-CHECK, MADE UNDER LOCK (B134). Asked inside the redraw's transaction: it takes, `FOR UPDATE` and in ONE
 * fixed order, the rows every result hangs from, and only then asks the one redraw rule on `tx`.
 *
 *   Event -> Team (this round's sides) -> Match -> MatchScorecard -> TeamScorecard, each `ORDER BY id`.
 *
 * A hole tap gains no statement: its `UPDATE "Match"` already takes that row's lock. A side's card takes the Event in share
 * and then holds the Match before its own row (`match-side-card.ts`, 23 Dec 2026), so it stands in this order too. So a tap in
 * flight is waited for and then SEEN by the re-check (refused in words), and a tap arriving after waits for this commit and finds its row gone (told,
 * never silently lost). Do not change the order: another order risks a deadlock with a second redraw.
 * `SET LOCAL lock_timeout` is transaction-scoped, so it is safe on a pooled connection.
 */
export async function redrawRefusalUnderLock(tx: LockDb, eventId: string, stageId: string): Promise<string | null> {
  await lockEventFirst(tx, eventId);
  await lockRoundRows(tx, eventId, stageId);
  return redrawRefusalOn(tx, eventId, stageId);
}

/**
 * THE ONE WRITER OF A KEPT MATCH'S SIDES (n13, 23 Dec 2026): two other players in the match already made, its row, its tee
 * time and its place kept. Only on a transaction whose first act was `lockEventFirst`; the match is held `FOR UPDATE` here,
 * so a hole landing this instant is waited for and counted, and one landing after finds other sides (`asDrawn`) and is told.
 *
 *   "begun"   a hole, a stroke, a concession or a result is on it: it stands, and nothing is written;
 *   "gone"    no such match in this event, or a match of sides, whose lineup has its own door;
 *   "drawn"   blank cards taken off, the new sides in, and the pair it had written down behind them (`Match.drawnFrom`).
 */
export async function redrawMatchSides(tx: LockDb, input: { eventId: string; matchId: string; to: Sides }): Promise<"begun" | "gone" | "drawn"> {
  const { eventId, matchId, to } = input;
  await tx.$queryRaw`SELECT id FROM "Match" WHERE id = ${matchId} AND "eventId" = ${eventId} FOR UPDATE`;
  const match = await tx.match.findFirst({
    where: { id: matchId, eventId },
    select: {
      holes: true,
      forfeitedBy: true,
      scoreStatus: true,
      drawnFrom: true,
      playerAId: true,
      playerBId: true,
      teamAId: true,
      teamBId: true,
      matchScorecards: { select: { strokes: true } },
    },
  });
  if (!match || match.teamAId || match.teamBId) return "gone";
  if (matchHasBegun(match, match.matchScorecards)) return "begun";
  const [a, b] = sidesOf(match);
  // Pressed twice, or worked out twice: it already holds these two, so nothing is taken off it and no history is made up.
  if (a === to[0] && b === to[1]) return "drawn";
  const drawnFrom = JSON.stringify([...readDrawnFrom(match.drawnFrom), { a, b, at: new Date().toISOString() }]);
  // Blank cards only, by the check above: each was opened for a player who may no longer be in the match.
  await tx.matchScorecard.deleteMany({ where: { matchId } });
  // An entry kept under scores was the old pair's (`domain/entry-under.ts`), and so was every press kept beside it (`domain/save-order.ts`).
  await tx.match.updateMany({ where: { id: matchId, eventId }, data: { playerAId: to[0], playerBId: to[1], drawnFrom, under: "", sends: "" } });
  return "drawn";
}

/**
 * The rows a round's results hang from, `FOR UPDATE` and in the one order above. Only AFTER `lockEventFirst`, on the same
 * transaction: a press that takes out one match of a round, and not the round, locks them here and asks about its own match
 * (a cup's lineup).
 */
export async function lockRoundRows(tx: LockDb, eventId: string, stageId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "Team" WHERE "eventId" = ${eventId} AND "stageId" = ${stageId} ORDER BY id FOR UPDATE`;
  await tx.$queryRaw`SELECT id FROM "Match" WHERE "eventId" = ${eventId} AND "stageId" = ${stageId} ORDER BY id FOR UPDATE`;
  await tx.$queryRaw`SELECT ms.id FROM "MatchScorecard" ms JOIN "Match" m ON m.id = ms."matchId" WHERE m."stageId" = ${stageId} ORDER BY ms.id FOR UPDATE OF ms`;
  await tx.$queryRaw`SELECT id FROM "TeamScorecard" WHERE "stageId" = ${stageId} ORDER BY id FOR UPDATE`;
}
