import "server-only";
import { playedOnBy } from "./courses";
import { roundCourseHandicaps as roundHandicaps, flightTeeByPlayer, FIELD_PLAYER, type FieldPlayer, EVENT_CARD, TEE_CARD } from "./handicaps";
import { prisma } from "../db";
import { type CourseHandicaps } from "../domain/handicap";
import { findFormat } from "../formats";
import { playingHandicapPartsInRound, roundListPricing } from "../round-allowance";
import {
  acceptsHandicapChange,
  exactHandicapToFreeze,
  handicapToFreeze,
  indexToFreeze,
  isReturnedCard,
  type HandicapSource,
} from "../domain/round-handicap";
import { hasLeftTheField } from "../domain/left-the-field";
import {
  bestBallSideHasBegun,
  effectiveCountBest,
  figureAfterSideChange,
  joinerFrozenAllowance,
  recommendedAllowance,
  roundKeepsTheFigureItBeganAt,
  sideAllowancesFor,
  sidesOfRound,
} from "../round-allowance";
import { roundHandicapKey, type RoundHandicapRow } from "../domain/round-handicap";
import { countChangePlan, repriceWrites, type CountChangePlan } from "../domain/best-ball-count-change";
import { noFreezeToBeThereAt, sideStartsAgain, sidesHoldingACard, sidesThereAtFreeze, type ScoreDb } from "./side-in-round";
import { reworkFinishedRefusal, sideRework, type SideRework, type SideReworkRound } from "../domain/best-ball-side-rework";
import { hasAStroke, lockEventFirst, whileSidesStand } from "./round-cards";
import type { Prisma } from "@prisma/client";
import type { LockRefusal } from "./tournament-status";

/** What a side's figure needs of a team: which round it is for, and who was drawn on it. */
const DRAWN_SIDE = { id: true, stageId: true, members: { select: { playerId: true, player: { select: { status: true } } } } } as const;

/**
 * A BEST BALL ROUND'S SIDES AS DRAWN — every member, withdrawn or not (S7).
 *
 * The same choice `teamsForStage` makes: the round's own sides where it has
 * any, else the tournament's. A side's size is who was DRAWN, not who returns a
 * card: a partner who withdraws does not change the others' strokes.
 */
async function drawnSidesOf(db: ScoreDb, eventId: string, stageId: string): Promise<{ playerId: string; withdrawn: boolean }[][]> {
  const teams = await db.team.findMany({ where: { eventId, OR: [{ stageId }, { stageId: null }] }, select: DRAWN_SIDE });
  return drawnSidesIn(teams, stageId);
}

type DrawnTeam = { id: string; stageId: string | null; members: { playerId: string; player: { status: string } }[] };
/** A round's sides as drawn, from teams already read (`sidesOfRound` decides which). */
function drawnSidesIn(teams: readonly DrawnTeam[], stageId: string): { playerId: string; withdrawn: boolean }[][] {
  return sidesOfRound(teams, stageId).map((t) => t.members.map((m) => ({ playerId: m.playerId, withdrawn: hasLeftTheField(m.player.status) })));
}

/** What a round needs to say per side: its format, kind and count. */
type SideRound = { format: string; type: string; countBest: number };
/** And what it was when the figure went per side (`Stage.bestBallAtChange`, A061): "kept" plays the figure it began at. */
type MarkedRound = SideRound & { bestBallAtChange: string };

/** A round's `RoundHandicap` rows, as far as its allowance is concerned. */
type AllowanceRow = { playerId: string; frozen: number | null; frozenAllowance: number | null };

/**
 * EACH PLAYER'S FIGURE IN A ROUND THAT WORKS IT PER SIDE (Best Ball): the one
 * loader, asking the one rule (`sideAllowancesFor`) — a frozen row's stored
 * figure, then the old 85/90 pin, then the side's live shape. Empty for any other
 * format. A committee's flat figure wins over all of it, where the ball is priced.
 */
async function sideAllowancesOf(
  eventId: string,
  stageId: string,
  round: MarkedRound,
  rows: readonly AllowanceRow[],
): Promise<Map<string, number>> {
  if (findFormat(round.format).name !== "Best Ball") return new Map();
  return sideAllowancesFor(
    { format: round.format, type: round.type, countBest: effectiveCountBest(round.format, round.countBest) },
    await drawnSidesOf(prisma, eventId, stageId),
    new Map(rows.map((r) => [r.playerId, r])),
    round.bestBallAtChange,
  );
}

/**
 * What a Best Ball round's rules sheet needs to state its figures (S7): the size
 * of each side as drawn, the round's count, and whether it froze before the
 * per-side figure. Null for any other round, or before sides are drawn.
 */
export async function bestBallSheetFacts(
  eventId: string,
  stage: { id: string } & SideRound,
): Promise<{ sizes: number[]; countBest: number; pinned: boolean; sides: { size: number; pct: number }[] } | null> {
  if (findFormat(stage.format).name !== "Best Ball") return null;
  const [sides, rows, marked] = await Promise.all([
    drawnSidesOf(prisma, eventId, stage.id),
    prisma.roundHandicap.findMany({ where: { eventId, stageId: stage.id }, select: { playerId: true, frozen: true, frozenAllowance: true } }),
    // Read here rather than asked of every caller's select: the sheet, the print and the report say what the ball plays.
    prisma.stage.findFirst({ where: { id: stage.id, eventId }, select: { bestBallAtChange: true } }),
  ]);
  const drawn = sides.filter((s) => s.length > 0);
  if (drawn.length === 0) return null;
  const atChange = marked?.bestBallAtChange ?? "";
  // Each side's figure as the loader prices its balls (second read, point 6): the sheet states what the rows carry.
  const figures = await sideAllowancesOf(eventId, stage.id, { ...stage, bestBallAtChange: atChange }, rows);
  return {
    sizes: drawn.map((s) => s.length),
    countBest: effectiveCountBest(stage.format, stage.countBest),
    pinned: roundKeepsTheFigureItBeganAt(atChange, rows),
    sides: drawn.map((s) => ({ size: s.length, pct: sideFigureOf(s, figures, rows) })),
  };
}

/** One side's figure out of the loader's: a frozen member's where there is one (the figure the side began at), else the first member's. */
function sideFigureOf(side: readonly { playerId: string }[], figures: ReadonlyMap<string, number>, rows: readonly AllowanceRow[]): number {
  const frozen = side.find((m) => rows.some((r) => r.playerId === m.playerId && typeof r.frozen === "number"));
  return figures.get((frozen ?? side[0]).playerId) ?? 0;
}

/**
 * WHAT CHANGING A BEST BALL ROUND'S COUNT WOULD DO (Golf Product Lead ruling, point 5; `domain/best-ball-count-change.ts`):
 * each side's figure now, as the loader prices it, and after, at the new count. `toCount` is the new EFFECTIVE count.
 * Null for any other round.
 */
export async function bestBallCountChange(eventId: string, stageId: string, toCount: number): Promise<CountChangePlan | null> {
  const stage = await prisma.stage.findFirst({
    where: { id: stageId, eventId },
    select: { id: true, format: true, type: true, countBest: true, scoringBasis: true, handicapAllowance: true, bestBallAtChange: true },
  });
  if (!stage || findFormat(stage.format).name !== "Best Ball") return null;
  const [sides, rows] = await Promise.all([
    drawnSidesOf(prisma, eventId, stageId),
    prisma.roundHandicap.findMany({ where: { eventId, stageId }, select: { playerId: true, frozen: true, frozenAllowance: true } }),
  ]);
  const figures = await sideAllowancesOf(eventId, stageId, stage, rows);
  const drawn = sides.filter((s) => s.length > 0);
  return countChangePlan(
    { ...stage, pinned: roundKeepsTheFigureItBeganAt(stage.bestBallAtChange, rows) },
    drawn.map((s) => ({ size: s.length, from: sideFigureOf(s, figures, rows) })),
    toCount,
  );
}

/**
 * THE LIMITS OF A TRANSACTION THAT PUTS A PLAYER ON A SIDE, OR TAKES ONE OFF. The membership and the figure it needs are
 * written together (below), so the wait is said rather than left to Prisma's 2 s and 5 s: the redraw's 10 s to finish.
 */
export const SIDE_WRITE_TRANSACTION = { maxWait: 5_000, timeout: 10_000 } as const;

/**
 * CHANGE A BEST BALL ROUND'S COUNT AND RE-PRICE EVERY BALL IN IT, in one transaction (ruling point 5): `countBest`
 * is written as given (0 is "the format's default"), and every FROZEN row of the round has its `frozenAllowance`
 * rewritten to the figure for its side's shape as drawn now at the new count (`repricedSideFigure`, the resolver
 * the freeze asks, as if the first card had arrived now). Each frozen course handicap stays as frozen: only the
 * percentage moves. A round kept at the figure it began at is not re-priced (its rows keep the pin), and a
 * committee's flat figure, which wins where the ball is priced, is not touched. A frozen player on no side takes
 * the round's recommendation, as the freeze gives him.
 *
 * The caller has already asked the rounds rule and the confirm (`setStageCountBest`); this only writes.
 *
 * Under the event's lock (`lockEventFirst`), the sides and the rows read AFTER it: read before, a join or the round's
 * first card landing in between was priced at the old count and stayed there. The caller tells a busy lock in words.
 *
 * ONLY OVER THE COUNT THE PRESS READ (24 Dec 2026): `over` is that count, compared as the round plays it, behind the same lock and in
 * the same transaction as the write. Another desk's in its place answers "moved" with nothing written, and the caller judges the press
 * on what landed. Null is a press that says nothing of what it saw: taken over whatever is held. Answers the count it replaced, for
 * Recent changes, and how many rows were re-priced.
 */
export async function setBestBallCount(
  eventId: string,
  stageId: string,
  stored: number,
  toCount: number,
  over: number | null,
): Promise<{ replaced: number; repriced: number } | "moved"> {
  return prisma.$transaction(async (tx) => {
    await lockEventFirst(tx, eventId);
    const stage = await tx.stage.findFirst({
      where: { id: stageId, eventId },
      select: { format: true, type: true, countBest: true, bestBallAtChange: true },
    });
    if (!stage) return "moved";
    const played = (count: number) => effectiveCountBest(stage.format, count);
    if (over !== null && played(stage.countBest) !== played(over)) return "moved";
    const sides = await drawnSidesOf(tx, eventId, stageId);
    const rows = await tx.roundHandicap.findMany({ where: { eventId, stageId }, select: { playerId: true, frozen: true, frozenAllowance: true } });
    const writes = repriceWrites(
      { format: stage.format, type: stage.type, countBest: toCount },
      sides,
      rows.filter((r) => typeof r.frozen === "number").map((r) => r.playerId),
      roundKeepsTheFigureItBeganAt(stage.bestBallAtChange, rows),
    );
    let repriced = 0;
    await tx.stage.update({ where: { id: stageId }, data: { countBest: stored } });
    for (const w of writes) {
      const { count } = await tx.roundHandicap.updateMany({
        where: { eventId, stageId, playerId: { in: w.playerIds }, frozen: { not: null } },
        data: { frozenAllowance: w.figure },
      });
      repriced += count;
    }
    return { replaced: stage.countBest, repriced };
  }, SIDE_WRITE_TRANSACTION);
}

/**
 * THE ALLOWANCE TO WRITE BESIDE A FROZEN HANDICAP (`RoundHandicap.frozenAllowance`).
 * For Best Ball, each player's side's figure as a JOINER takes it
 * (`joinerFrozenAllowance`): the figure a partner already froze at, else the
 * side's shape — so at the first card every side freezes at its shape, and a
 * player frozen later joins his side's figure. For any other format, the round's
 * recommendation. All null when the round already froze without one, so a player
 * frozen into it later keeps it one round.
 */
async function allowancesToFreeze(
  db: ScoreDb,
  eventId: string,
  stageId: string,
  round: MarkedRound,
  rows: readonly AllowanceRow[],
): Promise<(playerId: string) => number | null> {
  // A round kept at the figure its event began at freezes the old way too, so once played it stays there
  // whatever the committee later does to the event's unplayed rounds.
  if (roundKeepsTheFigureItBeganAt(round.bestBallAtChange, rows)) return () => null;
  const fallback = recommendedAllowance(round.format, round.type);
  if (findFormat(round.format).name !== "Best Ball") return () => fallback;
  const sides = await drawnSidesOf(db, eventId, stageId);
  const byPlayer = new Map(rows.map((r) => [r.playerId, r]));
  const counted = { format: round.format, type: round.type, countBest: effectiveCountBest(round.format, round.countBest) };
  return (playerId) => {
    const side = sides.find((s) => s.some((m) => m.playerId === playerId));
    if (!side) return fallback;
    const others = side.filter((m) => m.playerId !== playerId).map((m) => byPlayer.get(m.playerId));
    return joinerFrozenAllowance(counted, others, false, side.length);
  };
}

/**
 * The figure to freeze for one player (the committee's correction writes one row). `db` is the transaction that writes
 * it (`whileSidesStand`), so the side it is read from is the side he is on when it is written.
 */
export async function allowanceToFreezeFor(db: ScoreDb, eventId: string, stageId: string, playerId: string): Promise<number | null> {
  const [stage, rows] = await Promise.all([
    db.stage.findFirst({ where: { id: stageId, eventId }, select: { format: true, type: true, countBest: true, bestBallAtChange: true } }),
    db.roundHandicap.findMany({ where: { eventId, stageId }, select: { playerId: true, frozen: true, frozenAllowance: true } }),
  ]);
  if (!stage) return null;
  return (await allowancesToFreeze(db, eventId, stageId, stage, rows))(playerId);
}

/**
 * A PLAYER HAS JOINED A SIDE — moved from another, a substitute, a late add — in a
 * round already under way (Golf Pro ruling golfpro-f1515-1). On a side that has
 * BEGUN (`bestBallSideHasBegun`: a hole score has been saved for one of its members on it)
 * he joins at the RECEIVING side's frozen figure, written on his row, so one side
 * holds one figure and nobody already on it is re-priced. On a side not yet begun,
 * whenever it was made, the whole side is written the figure for its shape now
 * (`figureAfterSideChange`), so a side built one player at a time ends at its own
 * shape's figure, never the side of one it started as.
 *
 * For every Best Ball round the side plays in that has a frozen row; a round with
 * no card yet is priced from its live shape and needs nothing. The joiner is frozen
 * first if he was not (the freeze the next card would make), then given the side's
 * figure. Returns how many rounds were written.
 *
 * `db` IS THE TRANSACTION THAT PUT HIM ON THE SIDE (QA and the Fable second read of #1716, 10 Dec 2026). The
 * membership and the figure are ONE write: asked after the commit, a failure here left a substitute on a side of
 * four at 85% for good, and nothing on any screen said so. Everything below reads and writes on it, so the member
 * just written is seen, and a failure takes the membership back with it. The caller locks the Event first
 * (`lockEventFirst`): two joins to one side pressed together each price the side with the other on it, not alone.
 * `every-side-joiner-takes-the-side-figure.test.ts` holds every caller in `src` to its transaction.
 */
export async function joinerTakesSideFigure(db: ScoreDb, eventId: string, teamId: string, playerId: string): Promise<number> {
  return sideMembershipChanged(db, eventId, teamId, playerId);
}

/**
 * SIDES DRAWN WHOLE INTO A ROUND ALREADY FROZEN (`autoDrawTeams`): the draw's door to the same rule, for every side of
 * the rounds it has just filled. Each side is made in this press, so it has not begun (GPL ruling 10 Dec 2026: a score
 * entered before a player was put on the side does not start it) and is written the figure for its shape on EVERY
 * member (`figureAfterSideChange`): a pair counting both balls, drawn after the first card, plays 100%, not the 85% its
 * players froze at on no side. A member not yet frozen is frozen first. A round with no card, and any other format, costs one read.
 *
 * One write a FIGURE, not one a side, so sixty sides stay inside the draw's transaction, which is what `db` is, as in
 * `joinerTakesSideFigure`. Returns how many rounds were written.
 */
export async function drawnSidesTakeTheirFigure(db: ScoreDb, eventId: string, stageIds: readonly string[]): Promise<number> {
  const stages = await db.stage.findMany({
    where: { id: { in: [...stageIds] }, eventId },
    select: { id: true, format: true, type: true, countBest: true, bestBallAtChange: true },
  });
  let written = 0;
  for (const stage of stages) {
    if (findFormat(stage.format).name !== "Best Ball") continue;
    const rows = await db.roundHandicap.findMany({
      where: { eventId, stageId: stage.id },
      select: { playerId: true, frozen: true, frozenAllowance: true },
    });
    const frozen = new Set(rows.filter((r) => typeof r.frozen === "number").map((r) => r.playerId));
    if (frozen.size === 0) continue;
    const pinned = roundKeepsTheFigureItBeganAt(stage.bestBallAtChange, rows);
    const sides = (await db.team.findMany({ where: { eventId, stageId: stage.id }, select: { members: { select: { playerId: true } } } })).map((t) =>
      t.members.map((m) => m.playerId),
    );
    if (sides.some((side) => side.some((id) => !frozen.has(id)))) await freezeRoundHandicaps(eventId, stage.id, db);
    const round = { format: stage.format, type: stage.type, countBest: effectiveCountBest(stage.format, stage.countBest) };
    const at = new Map<number | null, string[]>();
    for (const side of sides) {
      const change = figureAfterSideChange(round, { joining: true, others: [], sizeAfter: side.length }, pinned, false);
      if (change && side.length > 0) at.set(change.figure, [...(at.get(change.figure) ?? []), ...side]);
    }
    for (const [figure, playerIds] of at) await writeSideFigure(db, eventId, stage.id, playerIds, figure);
    if (at.size > 0) written += 1;
  }
  return written;
}

/** The one write of a membership change: these players' frozen rows in this round take this figure. */
async function writeSideFigure(db: ScoreDb, eventId: string, stageId: string, playerIds: string[], figure: number | null): Promise<void> {
  await db.roundHandicap.updateMany({
    where: { eventId, stageId, playerId: { in: playerIds }, frozen: { not: null } },
    data: { frozenAllowance: figure },
  });
}

/**
 * A PLAYER HAS LEFT A SIDE (removed under a correction). A side that has begun keeps
 * the figure it froze at and nothing is written (golfpro-f1515-1 (a)); a side not yet
 * begun is written the figure for the shape it is now.
 * Call it after the membership row is gone, on the transaction that took it (`db`, as `joinerTakesSideFigure`).
 * Returns how many rounds were written.
 */
export async function sideLostAMember(db: ScoreDb, eventId: string, teamId: string): Promise<number> {
  return sideMembershipChanged(db, eventId, teamId, null);
}

/**
 * Whether a side has returned a card of its own in a round: a side card, or one of its members' own. The one
 * answer is `sidesHoldingACard` (`side-in-round.ts`), which the save path also asks when a card is cleared.
 */
async function sidePlayedIn(db: ScoreDb, eventId: string, stageId: string, teamId: string, memberIds: readonly string[]): Promise<boolean> {
  return (await sidesHoldingACard(db, eventId, stageId, [{ id: teamId, memberIds }])).has(teamId);
}

/** The one writer behind a join and a removal: asks `figureAfterSideChange` for every frozen Best Ball round of the side. */
async function sideMembershipChanged(db: ScoreDb, eventId: string, teamId: string, joiner: string | null): Promise<number> {
  const team = await db.team.findFirst({ where: { id: teamId, eventId }, select: { stageId: true } });
  if (!team) return 0;
  // A SIDE EMPTIED OF EVERY MEMBER STARTS AGAIN (A062): after a removal that leaves nobody, and on a join that
  // leaves the joiner alone — the backstop for a side emptied without passing here (a deleted `Player` row
  // takes its `TeamMember` by cascade). Its old cards then start nobody who refills it.
  const left = await db.teamMember.findMany({ where: { teamId }, select: { playerId: true } });
  if (left.length === 0 || (joiner !== null && left.length === 1 && left[0].playerId === joiner)) await sideStartsAgain(db, { eventId, teamId });
  // A round's own side, or a tournament-wide side in every round that has no sides of its own:
  // every round whose sides (`sidesOfRound`, the one answer) include this team.
  const teams = await db.team.findMany({ where: { eventId }, select: { id: true, stageId: true } });
  const stages = (
    await db.stage.findMany({
      where: team.stageId ? { id: team.stageId, eventId } : { eventId },
      select: { id: true, format: true, type: true, countBest: true, bestBallAtChange: true },
    })
  ).filter((s) => sidesOfRound(teams, s.id).some((t) => t.id === teamId));
  let written = 0;
  for (const stage of stages) {
    if (findFormat(stage.format).name !== "Best Ball") continue;
    const before = await db.roundHandicap.findMany({
      where: { eventId, stageId: stage.id },
      select: { playerId: true, frozen: true, frozenAllowance: true },
    });
    if (!before.some((r) => typeof r.frozen === "number")) continue;
    const pinned = roundKeepsTheFigureItBeganAt(stage.bestBallAtChange, before);
    if (joiner && (before.find((r) => r.playerId === joiner)?.frozen ?? null) === null) await freezeRoundHandicaps(eventId, stage.id, db);
    // The side AS DRAWN, every member, withdrawn or not (as `drawnSidesOf` reads it).
    const side = (await db.teamMember.findMany({ where: { teamId }, select: { playerId: true } })).map((m) => m.playerId);
    if (joiner && !side.includes(joiner)) continue;
    const start = await db.sideInRound.findUnique({ where: { stageId_teamId: { stageId: stage.id, teamId } }, select: { beganAt: true, thereAtFreeze: true } });
    const begun = bestBallSideHasBegun({
      beganAt: start?.beganAt ?? null,
      thereAtFreeze: start?.thereAtFreeze ?? false,
      members: side.length,
      holdsCard: await sidePlayedIn(db, eventId, stage.id, teamId, side),
    });
    const byPlayer = new Map(before.map((r) => [r.playerId, r]));
    const change = figureAfterSideChange(
      { format: stage.format, type: stage.type, countBest: effectiveCountBest(stage.format, stage.countBest) },
      { joining: joiner !== null, others: side.filter((id) => id !== joiner).map((id) => byPlayer.get(id)), sizeAfter: side.length },
      pinned,
      begun,
    );
    if (!change) continue;
    const who = change.everyone ? side : joiner ? [joiner] : [];
    if (who.length === 0) continue;
    await writeSideFigure(db, eventId, stage.id, who, change.figure);
    written += 1;
  }
  return written;
}

/** A client the re-work reads on: the pool, or the transaction that holds the event's lock. */
type ReworkDb = Prisma.TransactionClient | typeof prisma;

/** One round's sides, each with what re-working it would do (`sideRework`), and what the door asks of the round. */
export interface SideReworkFacts {
  round: SideReworkRound & { bestBall: boolean; pinned: boolean; finished: boolean };
  sides: { id: string; name: string; memberIds: string[]; plan: SideRework | null }[];
}

/**
 * WHAT RE-WORKING EACH OF A ROUND'S SIDES WOULD DO (F-1515-2): the round's sides (`sidesOfRound`, the one answer),
 * each AS DRAWN (every member, withdrawn or not), the figures its FROZEN members' rows carry, and the plan
 * `sideRework` makes of them (null: nothing to re-work). The team row's line, the button and the action all read
 * this, so none can disagree with the write, which reads it again under the event's lock (`reworkSide`). Null when
 * the round is not this tournament's.
 */
export async function sideReworksOn(db: ReworkDb, eventId: string, stageId: string): Promise<SideReworkFacts | null> {
  const stage = await db.stage.findFirst({
    where: { id: stageId, eventId },
    select: { format: true, type: true, scoringBasis: true, countBest: true, handicapAllowance: true, bestBallAtChange: true, closedAt: true },
  });
  if (!stage) return null;
  const teams = await db.team.findMany({
    where: { eventId },
    orderBy: [{ seed: "asc" }, { createdAt: "asc" }],
    select: { id: true, stageId: true, name: true, members: { select: { playerId: true } } },
  });
  const rows = await db.roundHandicap.findMany({ where: { eventId, stageId }, select: { playerId: true, frozen: true, frozenAllowance: true } });
  const round: SideReworkRound = {
    format: stage.format,
    type: stage.type,
    scoringBasis: stage.scoringBasis,
    countBest: effectiveCountBest(stage.format, stage.countBest),
    handicapAllowance: stage.handicapAllowance,
  };
  const bestBall = findFormat(stage.format).name === "Best Ball";
  const pinned = roundKeepsTheFigureItBeganAt(stage.bestBallAtChange, rows);
  // A frozen row's own figure: what its ball is priced at (`sideAllowancesFor`, step 1).
  const held = new Map<string, number>();
  for (const r of rows) if (typeof r.frozen === "number" && typeof r.frozenAllowance === "number" && r.frozenAllowance > 0) held.set(r.playerId, r.frozenAllowance);
  return {
    round: { ...round, bestBall, pinned, finished: stage.closedAt !== null },
    sides: sidesOfRound(teams, stageId).map((t) => {
      const memberIds = t.members.map((m) => m.playerId);
      const figures = memberIds.flatMap((id) => (held.has(id) ? [held.get(id)!] : []));
      return { id: t.id, name: t.name, memberIds, plan: bestBall ? sideRework(round, { name: t.name, size: memberIds.length }, figures, pinned) : null };
    }),
  };
}

/**
 * THE CARDS A SIDE HAS IN A ROUND: those filed under the side and its members' own, each counted as `enteredCardCount`
 * counts a card (`hasAStroke`). What the re-work's confirm and its record say: a press that touches four players'
 * figures is not "24 cards" because the round holds 24.
 */
export async function sideCardCount(eventId: string, stageId: string, teamId: string, memberIds: readonly string[]): Promise<number> {
  const [filed, own] = await Promise.all([
    prisma.teamScorecard.findMany({ where: { eventId, stageId, teamId }, select: { strokes: true } }),
    memberIds.length > 0 ? prisma.scorecard.findMany({ where: { eventId, stageId, playerId: { in: [...memberIds] } }, select: { strokes: true } }) : [],
  ]);
  return [...filed, ...own].filter((c) => hasAStroke(c.strokes)).length;
}

/**
 * RE-WORK ONE SIDE'S ALLOWANCE IN ONE ROUND (F-1515-2): every FROZEN member's row of that side, in that round, is given
 * the figure for the side's shape as drawn now (`SideRework.to`). Nothing else is written: not `frozen`, `frozenExact`,
 * the par strokes, an override, the round's count or allowance, a card, the side's start (`SideInRound`), another side,
 * or another round. Each frozen course handicap stays as frozen; only the percentage moves, so the allowance is still
 * taken of the exact figure and rounded once where the ball is priced.
 *
 * A member confirmed since the round's first card is frozen first (the freeze the next card would make, as a join
 * does), so he is re-worked with his partners. Then, under the event's lock (`lockEventFirst`, B140's order: it queues
 * behind a redraw or a tee-sheet Replace), the side is read again and re-worked only if it still has something to
 * re-work, so two presses at once write once. Returns the plan written and the rows it wrote, or null for nothing.
 *
 * The caller has asked who, the lock, the finished round and the rounds rule (`reworkSideAllowance`). Two of them are
 * asked AGAIN here, under the event's lock (PE review of #1748, M2; the league draw's pattern, B124): the round is
 * priced, and may be frozen, between that first look and this write, so a colleague can complete the tournament or
 * mark the round finished in the gap, and a final result would be re-priced. `completedNow` is the caller's one
 * completion check, given this transaction (handed in, because the status service reads this file); the finished round
 * is the re-read's. Either refusal is returned in the first check's words and nothing is written.
 *
 * The freeze stays BEFORE the transaction. If it is ever moved inside, hand it `tx`: on its own connection its insert
 * waits on the Event row held here.
 */
export async function reworkSide(
  eventId: string,
  stageId: string,
  teamId: string,
  door: { label: string; completedNow: (tx: Prisma.TransactionClient) => Promise<LockRefusal | null> },
): Promise<{ plan: SideRework; rows: number } | LockRefusal | { ok: false; error: string } | null> {
  if (await prisma.roundHandicap.count({ where: { eventId, stageId, frozen: { not: null } } })) await freezeRoundHandicaps(eventId, stageId);
  return prisma.$transaction(async (tx) => {
    await lockEventFirst(tx, eventId);
    const completed = await door.completedNow(tx);
    if (completed) return completed;
    const facts = await sideReworksOn(tx, eventId, stageId);
    if (facts?.round.finished) return { ok: false as const, error: reworkFinishedRefusal(door.label) };
    const side = facts?.sides.find((s) => s.id === teamId);
    if (!side?.plan) return null;
    const { count } = await tx.roundHandicap.updateMany({
      where: { eventId, stageId, playerId: { in: side.memberIds }, frozen: { not: null } },
      data: { frozenAllowance: side.plan.to },
    });
    return { plan: side.plan, rows: count };
  });
}

/**
 * Freezing what a round is scored against, the moment it starts being scored.
 *
 * The rule itself lives in `src/lib/domain/round-handicap.ts`; this is the one
 * place that writes it down. Everything here is a COURSE handicap, the same
 * unit the board resolves and the same one the round's allowance is applied to
 * afterwards.
 *
 * WHEN: at the round's first card, not at its completion. Ten cards scored
 * against a handicap that is still moving is exactly the thing this feature
 * exists to prevent, and the app puts a card on the board as soon as it is
 * entered — no board here filters on `Scorecard.status` — so entry is the
 * moment the number starts counting.
 *
 * WHAT VALUE: whatever the board was already using for that player in that
 * round, taken through the same `courseHandicapMap` the read path uses. A
 * freeze that computed the number a different way would re-score the very card
 * that triggered it, which is the one thing it must never do.
 *
 * WHO: every confirmed player in the round, not only the player whose card
 * arrived. The round is what freezes. A field where one card is in and the
 * rest are on the way is the ordinary case, and the last card in must not be
 * priced differently from the first.
 */

/**
 * WHAT THE TWO FUNCTIONS BELOW NEED IN ORDER TO PRICE ONE ROUND — loaded here,
 * converted by `roundCourseHandicaps` in `handicaps.ts`.
 *
 * Both had the whole thing inline and both had it EVENT-WIDE: the tee came from
 * `teeSetupFor`, a single `Event.defaultTeeId` for the tournament, and the
 * ratings map was built without `courseId`, which `courseHandicapMap` reads as
 * "this caller cannot be judged, keep behaving as it did" and so lets every rung
 * through. `loadEventState` resolved both properly, per round, so on a
 * tournament played over two clubs the board and these two disagreed by eleven
 * strokes, the board being right.
 *
 * WHICH WOULD BE A SCREEN DEFECT IF ONE OF THEM DID NOT WRITE. The freeze puts
 * its answer in `RoundHandicap.frozen`, permanently, at the round's first card,
 * and `resolveRoundHandicap` prefers `frozen` over everything — so the wrong
 * number did not merely display, it OVERRULED the board's correct one for the
 * life of the tournament. Measured on the two-venue fixture: 17 playing strokes
 * where 7 is right.
 *
 * The QUERIES stay here rather than moving with the rule, because the freeze
 * must be able to decide not to make them: it runs on every card write, and a
 * round whose players are all frozen has to stop at two indexed reads.
 *
 * Deliberately NOT `loadEventState`, which resolves the same thing for the
 * boards — that runs inside a card write too, and loading a whole tournament to
 * price one round is the expensive way to ask a cheap question. The two are
 * pinned to each other by
 * `round-handicaps-follow-the-round-venue.audit.test.ts` rather than merged,
 * because two readers that agree by construction agree whether or not they are
 * right.
 */
async function roundCourseHandicaps(
  db: ScoreDb,
  eventId: string,
  stage: { holes: number; teeId: string | null; courseId: string | null },
  /**
   * WITHOUT `flightTeeId` — this function supplies it. `IndexHolder` requires it
   * on purpose (eight callers once omitted it and every flight was priced off
   * the default set), so taking the whole type here would ask each caller for
   * the one field the whole point of this function is to resolve for them.
   */
  players: FieldPlayer[],
): Promise<CourseHandicaps> {
  const [event, tees, flightTee] = await Promise.all([
    db.event.findUnique({
      where: { id: eventId },
      select: { teePolicy: true, defaultTeeId: true, ...EVENT_CARD },
    }),
    db.tee.findMany({
      // This club's tees only: an unscoped read lets a player's `teeId` resolve
      // to another organization's rating and quietly changes the number being
      // written into history.
      where: { course: playedOnBy(eventId) },
      include: TEE_CARD,
      orderBy: [{ position: "asc" }],
    }),
    /**
     * The tees each player's FLIGHT plays from, under the `flight` policy.
     * Without it the freeze wrote the DEFAULT set's number into history
     * permanently, and the round's own screen showed a different handicap from
     * the card the player was handed.
     */
    flightTeeByPlayer(eventId, db),
  ]);

  /**
   * THE ARITHMETIC ITSELF IS `roundCourseHandicaps` IN `handicaps.ts`.
   *
   * This function was that arithmetic when it was written, for two callers. The
   * sweep that followed found six more, three of which WRITE what they compute,
   * so the rule moved to where `teeForPlay` lives and this became its loader:
   * the queries stay here, where the freeze can decide not to make them until
   * there is something to freeze, and the conversion is shared.
   *
   * Two copies of it would have been the defect this whole class is — one rule,
   * transcribed, drifting. `a-card-is-priced-by-its-own-round.test.ts` is what
   * noticed: it flagged this file for building a ratings map by hand, which was
   * correct even though the map was right.
   */
  return roundHandicaps({
    tees,
    players,
    // Both callers hand this the whole confirmed field.
    field: players,
    flightTeeOf: flightTee,
    stage,
    event,
  });
}

/**
 * Write `frozen` for every player in a round that does not already have one.
 *
 * Idempotent and safe to call on every card write: a round whose players are
 * all frozen costs two indexed reads and writes nothing. Call it AFTER the card
 * is stored, so a card that fails validation never freezes a round that was
 * not played.
 *
 * Returns how many players were frozen by this call — 0 on every call after
 * the first.
 *
 * `db` is the transaction of a join that needs the joiner frozen first (`joinerTakesSideFigure`): every read and
 * write below then runs on it, so a guest made in it is seen and a failure freezes nobody. Every card write leaves
 * it out, and the freeze opens its own.
 *
 * A BEST BALL ROUND'S FIRST CARD WAITS FOR A JOIN BEING WRITTEN (N-JOIN, 12 Dec 2026). There each player's allowance is
 * his side's, so it is worked out from the sides. A join that had not yet committed was not seen here, and the join in
 * turn saw no frozen row and so wrote no figure: a pair counting both balls that became a three was frozen at 100 for
 * the two and 85 for the third, one side at two figures, with nothing left to put it right. So the sides are read and
 * the figures written while no side can change (`whileSidesStand`): a join in hand is waited for and counted, and one
 * pressed after waits and finds the round frozen. Here rather than at the callers, so every door that saves a card has
 * it. If the wait runs out the card is already stored and only the freeze is left, which the next card makes.
 */
export async function freezeRoundHandicaps(eventId: string, stageId: string, db: ScoreDb = prisma): Promise<number> {
  const stage = await db.stage.findFirst({
    where: { id: stageId, eventId },
    // `teeId` and `courseId` because the number being written into history is a
    // conversion off THIS ROUND'S tees — see `roundCourseHandicaps`.
    select: { holes: true, teeId: true, courseId: true, format: true, type: true, countBest: true, bestBallAtChange: true },
  });
  if (!stage) return 0;

  const [rows, players] = await Promise.all([
    db.roundHandicap.findMany({
      where: { eventId, stageId },
      select: { playerId: true, override: true, frozen: true, frozenAllowance: true },
    }),
    db.player.findMany({
      where: { eventId, status: "confirmed" },
      select: FIELD_PLAYER,
    }),
  ]);

  const byPlayer = new Map(rows.map((r) => [r.playerId, r]));
  const pending = players.filter((p) => (byPlayer.get(p.id)?.frozen ?? null) === null);
  if (pending.length === 0) return 0;
  if (db === prisma && findFormat(stage.format).name === "Best Ball") {
    return whileSidesStand(eventId, (tx) => freezeRoundHandicaps(eventId, stageId, tx));
  }

  // Only resolve the tees once there is something to freeze. Steady state —
  // every later card in the round — stops at the line above.
  const courseHcp = await roundCourseHandicaps(db, eventId, stage, players);

  const frozenAt = new Date();
  const inputFor = (p: (typeof pending)[number]) => ({
    override: byPlayer.get(p.id)?.override ?? null,
    // The board's own fallback: an unrated field has no conversion to make,
    // so the roster number is the Course Handicap.
    member: courseHcp.get(p.id) ?? p.handicap,
    memberExact: courseHcp.exact(p.id) ?? p.handicap,
  });
  const valueFor = (p: (typeof pending)[number]) => handicapToFreeze(inputFor(p));
  /**
   * AND THE FIGURE IT WAS ROUNDED FROM, in the same statement as the whole
   * number. An allowance is taken of the unrounded Course Handicap (Rule 6.2a),
   * so a round that froze only `frozen` would be priced by the Rule until its
   * first card and off the rounded figure for ever after — re-scoring the very
   * card that triggered the freeze, which is the one thing it must never do.
   */
  const exactFor = (p: (typeof pending)[number]) => exactHandicapToFreeze(inputFor(p));
  /**
   * AND THE STROKES FOR TEES OF A HIGHER PAR (Rule 6.2b), as the field stands
   * at this moment — frozen with the handicap for the same reason it is frozen.
   * The figure is the field's; whether this round's format takes it is asked
   * where the round is priced (`parStrokesApply`).
   */
  const parFor = (p: (typeof pending)[number]) => courseHcp.parStrokes(p.id);
  /**
   * AND THE PAR OF THE CARD IT WAS WORKED FROM (`cardParOf`, the eighteen's, before a nine halves it).
   * 0 for a player on no tees (nothing was worked from a par), so null stays "the old code". A fact written once, so a round frozen BEFORE this column existed (null) is known to have been
   * priced off the typed `Tee.par` with no clock to guess it from (`frozenParNotice`).
   */
  const cardParFor = (p: (typeof pending)[number]) => courseHcp.cardPar(p.id) ?? 0;
  /** AND THE INDEX IT WAS WORKED FROM (A065), for a match of this round played at its own course (`rowForMatch`). */
  const indexFor = (p: (typeof pending)[number]) => indexToFreeze(p);
  /**
   * AND THE ALLOWANCE THE PLAYER'S BALL IS RECOMMENDED (S7): their side's figure
   * for Best Ball, the round's for any other format — or none at all when the
   * round already froze without one, so it stays one round under one rule.
   */
  const allowanceFor = await allowancesToFreeze(db, eventId, stageId, stage, rows);

  const missing = pending.filter((p) => !byPlayer.has(p.id));
  const held = pending.filter((p) => byPlayer.has(p.id));
  // AND THE SIDES THERE WHEN A BEST BALL ROUND FIRST FROZE (A062), in the same transaction: only at the round's
  // first freeze (no row frozen before this call), never touching when a side began. Never inside a join, which freezes
  // only into a round that has a frozen row.
  const thereAtFreeze = rows.every((r) => r.frozen === null) ? await sidesThereAtFreeze(db, eventId, { id: stageId, format: stage.format }) : [];

  // `frozen: null` in the update and `skipDuplicates` on the insert are the
  // guard, not the `pending` filter above: two cards saved at the same instant
  // both read an unfrozen round, and the database is the only thing that can
  // decide which of them wins. Neither statement can overwrite a frozen row.
  const writes = [
    ...(missing.length
      ? [
          db.roundHandicap.createMany({
            data: missing.map((p) => ({
              eventId,
              stageId,
              playerId: p.id,
              frozen: valueFor(p),
              frozenExact: exactFor(p),
              frozenParStrokes: parFor(p),
              frozenPar: cardParFor(p),
              frozenIndex: indexFor(p),
              frozenAllowance: allowanceFor(p.id),
              frozenAt,
            })),
            skipDuplicates: true,
          }),
        ]
      : []),
    ...held.map((p) =>
      db.roundHandicap.updateMany({
        where: { eventId, stageId, playerId: p.id, frozen: null },
        data: { frozen: valueFor(p), frozenExact: exactFor(p), frozenParStrokes: parFor(p), frozenPar: cardParFor(p), frozenIndex: indexFor(p), frozenAllowance: allowanceFor(p.id), frozenAt },
      }),
    ),
    ...thereAtFreeze,
  ];
  // Statements, not yet sent (Prisma sends one when it is awaited). On the shared client they are one transaction of
  // their own; handed a transaction, they are part of that one, in turn.
  if (db === prisma) await prisma.$transaction(writes);
  else for (const write of writes) await write;

  return pending.length;
}

/**
 * A ROUND WITH NO CARD LEFT IN IT FOLLOWS THE INDEX AGAIN (U4, 12 Dec 2026), as it did before its first card.
 *
 * The freeze says what the round's cards were scored against (Rule 3.3b(4): the handicap that applies is the one for
 * the round that was played). One stroke typed by mistake froze the whole field; taking that card out again left every
 * handicap fixed for a round nobody had played, and a later change of index was refused by a round with nothing in it.
 * The counterpart of `freezeRoundHandicaps`, asked by the same doors when what they stored is NOT a returned card,
 * and by a clear. A committee's override is its decision and stays.
 *
 * Call it after the write commits. A card landing while this releases is never left unfrozen: its own freeze ran into
 * a round still frozen, so the cards are asked for again afterwards and the round is frozen by the same rule.
 * Returns whether the round was released.
 */
export async function handicapsFollowAgain(eventId: string, stageId: string): Promise<boolean> {
  const frozen = await prisma.roundHandicap.count({ where: { eventId, stageId, frozen: { not: null } } });
  if (frozen === 0 || (await roundHasReturnedCard(eventId, stageId))) return false;
  await prisma.roundHandicap.updateMany({
    where: { eventId, stageId },
    data: { frozen: null, frozenExact: null, frozenParStrokes: null, frozenPar: null, frozenIndex: null, frozenAllowance: null, frozenAt: null },
  });
  // A match that kept its course read the figures just released (`courseKept`): from here it is priced at that course as any other.
  await prisma.match.updateMany({ where: { eventId, stageId, courseKept: true }, data: { courseKept: false } });
  await noFreezeToBeThereAt(prisma, eventId, stageId);
  if (!(await roundHasReturnedCard(eventId, stageId))) return true;
  await freezeRoundHandicaps(eventId, stageId);
  return false;
}

/**
 * Whether this round has a card with a score on it — in any of the three
 * shapes a round can be scored in.
 *
 * The question `acceptsHandicapChange` was always meant to be asked. Asking
 * "is there a frozen row" instead gives the same answer for every round played
 * since the freeze existed, and the WRONG answer for every round played before
 * it: those have cards and no frozen row, so the screen would offer to change a
 * handicap that re-scores cards already in.
 */
export async function roundHasReturnedCard(eventId: string, stageId: string): Promise<boolean> {
  const [stroke, match, team] = await Promise.all([
    prisma.scorecard.findMany({ where: { eventId, stageId }, select: { strokes: true } }),
    prisma.matchScorecard.findMany({
      where: { eventId, match: { stageId } },
      select: { strokes: true },
    }),
    prisma.teamScorecard.findMany({ where: { eventId, stageId }, select: { strokes: true } }),
  ]);
  return [...stroke, ...match, ...team].some((c) => {
    try {
      return isReturnedCard(JSON.parse(c.strokes) as (number | null)[]);
    } catch {
      // A card nobody can parse is not a score.
      return false;
    }
  });
}

/** What one round says about its players: the committee's decision and the frozen fact. */
export type RoundHandicapRows = Map<
  string,
  {
    frozen: number | null;
    frozenExact: number | null;
    frozenParStrokes: number | null;
    /** The index it froze at (A065). REQUIRED here: a loader without it would price a match played elsewhere at the round's course. */
    frozenIndex: number | null;
    override: number | null;
    /**
     * The player's side's figure, in a round that works it per side (Best Ball, S7); null in any other.
     * REQUIRED (PE review M1, 9 Dec 2026): a loader that leaves it out does not compile.
     */
    sideAllowance: number | null;
  }
>;

/** A round's stored rows, as far as the scoring paths read them. */
type StoredRow = {
  playerId: string;
  override: number | null;
  frozen: number | null;
  frozenExact: number | null;
  frozenParStrokes: number | null;
  frozenIndex: number | null;
  frozenAllowance: number | null;
};

/**
 * ONE ROUND'S ROWS WITH EACH PLAYER'S SIDE FIGURE ON THEM — the one builder both loaders use
 * (`roundHandicapRows` for one round, `eventRoundHandicapRows` for every round of an event), so the
 * board, the player's own card, the side games and the result read one figure per player. A side
 * member with nothing else to say has a row holding only that.
 */
function withSideFigures(rows: readonly StoredRow[], sideFigures: ReadonlyMap<string, number>): RoundHandicapRows {
  const out: RoundHandicapRows = new Map(
    rows.map((r) => [
      r.playerId,
      {
        frozen: r.frozen,
        frozenExact: r.frozenExact,
        frozenParStrokes: r.frozenParStrokes,
        frozenIndex: r.frozenIndex,
        override: r.override,
        sideAllowance: sideFigures.get(r.playerId) ?? null,
      },
    ]),
  );
  for (const [playerId, sideAllowance] of sideFigures) {
    if (!out.has(playerId)) out.set(playerId, { frozen: null, frozenExact: null, frozenParStrokes: null, frozenIndex: null, override: null, sideAllowance });
  }
  return out;
}

/**
 * EVERY ROUND'S ROWS FOR ONE EVENT, keyed by `roundHandicapKey`, with each Best Ball player's side figure
 * (PE review M1, 9 Dec 2026). `loadEventState` asks this, so the player's own card, `/play`, `/me/card`, net
 * side games, pick-ups and the result price a Best Ball ball at the same figure as the board. One teams read
 * for the whole event, and none at all when no round is Best Ball.
 */
export async function eventRoundHandicapRows(
  eventId: string,
  stages: ReadonlyArray<{ id: string } & MarkedRound>,
  rows: readonly (StoredRow & { stageId: string })[],
  db: Prisma.TransactionClient = prisma,
): Promise<Map<string, RoundHandicapRow>> {
  const bestBall = stages.filter((s) => findFormat(s.format).name === "Best Ball");
  const teams = bestBall.length > 0 ? await db.team.findMany({ where: { eventId }, select: DRAWN_SIDE }) : [];
  const out = new Map<string, RoundHandicapRow>();
  const stageIds = new Set([...rows.map((r) => r.stageId), ...bestBall.map((s) => s.id)]);
  for (const stageId of stageIds) {
    const own = rows.filter((r) => r.stageId === stageId);
    const stage = bestBall.find((s) => s.id === stageId);
    const figures = stage
      ? sideAllowancesFor(
          { format: stage.format, type: stage.type, countBest: effectiveCountBest(stage.format, stage.countBest) },
          drawnSidesIn(teams, stageId),
          new Map(own.map((r) => [r.playerId, r])),
          stage.bestBallAtChange,
        )
      : new Map<string, number>();
    for (const [playerId, row] of withSideFigures(own, figures)) out.set(roundHandicapKey(stageId, playerId), row);
  }
  return out;
}

/**
 * What a round says about each of its players, for the scoring paths that
 * build their own handicaps.
 *
 * `loadEventState` supplies the same rows to the board through
 * `strokeHandicapResolver`. Net match play, the team engines and the net
 * importer each convert their own handicaps, so each of them needs this too —
 * otherwise an organizer sets an override and one round type quietly ignores
 * it, which is worse than not offering the control at all.
 *
 * Empty for a round nobody has said anything about, and `roundHandicapOf` then
 * hands back the roster number unchanged.
 *
 * A BEST BALL ROUND ALSO SAYS EACH PLAYER'S SIDE FIGURE (S7): `sideAllowance`,
 * from the sides as drawn, or the figure the round began at when it froze
 * before that was written down. So every reader that prices a ball through
 * `playingHandicapPartsInRound` with these rows — the Teams screen and board,
 * a team match's stored result, the league table, skins, the printed cards —
 * prices it per side without a line of its own. A side member with nothing else
 * to say has a row holding only that.
 */
export async function roundHandicapRows(eventId: string, stageId: string): Promise<RoundHandicapRows> {
  const [rows, stage] = await Promise.all([
    prisma.roundHandicap.findMany({
      where: { eventId, stageId },
      select: { playerId: true, override: true, frozen: true, frozenExact: true, frozenParStrokes: true, frozenIndex: true, frozenAllowance: true },
    }),
    prisma.stage.findFirst({ where: { id: stageId, eventId }, select: { format: true, type: true, countBest: true, bestBallAtChange: true } }),
  ]);
  return withSideFigures(rows, stage ? await sideAllowancesOf(eventId, stageId, stage, rows) : new Map());
}

/** One player's handicap for one round, as the round configuration screen shows it. */
export interface RoundHandicapView {
  playerId: string;
  name: string;
  /** What the roster says today, converted for this round's tees and holes. */
  member: number;
  /** The committee's decision for this round, or null. */
  override: number | null;
  /** What the round was scored against, once its first card landed. */
  frozen: number | null;
  /** The number this round actually uses — a Course Handicap, before allowance. */
  handicap: number;
  /**
   * That handicap before it was rounded: what the round's allowance is taken of
   * (Rule 6.2a). Equal to `handicap` for a committee's figure, and for a round
   * frozen before the exact figure was kept.
   */
  exact: number;
  /** The round's allowance, in per cent — the committee's, or the format's own. */
  allowance: number;
  /**
   * WHAT THEIR OWN BALL PLAYS OFF in this round: the allowance of `exact`,
   * rounded once. Null where a side shares one ball and only the side has a
   * playing handicap.
   *
   * On the screen because the board scores off it, and the two could be read as
   * disagreeing: a course handicap of 7 at 95% is 6 when the figure before
   * rounding was 6.6, and an organizer working 95% of 7 by hand gets 7.
   */
  playing: number | null;
  /**
   * Of those, the strokes given for playing tees of a higher par than the
   * lowest in the field (Rule 6.2b). Nought in a format the Rule does not
   * cover, and for a field all off one par. Already inside `playing`.
   */
  parStrokes: number;
  source: HandicapSource;
  /** False once the round is frozen: the screen says why rather than disabling a box. */
  editable: boolean;
  /** What today's number would be, when a frozen round disagrees with it. */
  differsFromCurrent: number | null;
}

/**
 * Every player's handicap for one round, resolved.
 *
 * Through `resolveRoundHandicap`, the same reader the board uses, so the number
 * an organizer is shown here is the number their cards are being priced off. A
 * screen computing its own would be the 2026-08-12 defect all over again: two
 * places pricing one card, and only one of them right.
 *
 * In roster order, because that is the order the organizer just read the
 * handicaps in on the previous screen.
 */
export async function roundHandicapsFor(eventId: string, stageId: string): Promise<RoundHandicapView[]> {
  const stage = await prisma.stage.findFirst({
    where: { id: stageId, eventId },
    // As the freeze does, and for the same reason: the number shown here is the
    // number the round's cards are priced off, converted for THIS round's tees.
    select: {
      holes: true,
      teeId: true,
      courseId: true,
      format: true,
      handicapAllowance: true,
      type: true,
      scoringBasis: true,
      event: { select: { status: true, completedAt: true } },
    },
  });
  if (!stage) return [];
  // Sides that play each other are priced as a match, as their result is. An individual round keeps the figure its board plays off.
  const pricing = roundListPricing(stage, stage.event);
  const ownBall = findFormat(stage.format).ball !== "single";

  // Scored, whether or not anything is frozen. A round played before the freeze
  // existed has cards and no rows, and offering to change its handicaps would
  // be offering to re-score them.
  const returned = await roundHasReturnedCard(eventId, stageId);

  // The rows every scoring path reads, a Best Ball side's figure included (S7).
  const [byPlayer, players] = await Promise.all([
    roundHandicapRows(eventId, stageId),
    prisma.player.findMany({
      where: { eventId, status: "confirmed" },
      select: { ...FIELD_PLAYER, name: true },
      orderBy: { seed: "asc" },
    }),
  ]);

  const courseHcp = await roundCourseHandicaps(prisma, eventId, stage, players);

  return players.map((p) => {
    const row = byPlayer.get(p.id) ?? null;
    const member = courseHcp.get(p.id) ?? p.handicap;
    // The parts this list shows and the figure they add up to, from the one
    // calculation the board prices the round with.
    const { resolved, allowance, parStrokes, playing } = playingHandicapPartsInRound(pricing, row, {
      whole: member,
      exact: courseHcp.exact(p.id) ?? p.handicap,
      parStrokes: courseHcp.parStrokes(p.id),
    });
    return {
      playerId: p.id,
      name: p.name,
      member,
      override: row?.override ?? null,
      frozen: row?.frozen ?? null,
      handicap: resolved.handicap,
      exact: resolved.exact,
      allowance,
      parStrokes,
      playing: ownBall ? playing : null,
      source: resolved.source,
      editable: resolved.editable && acceptsHandicapChange(returned),
      differsFromCurrent: resolved.differsFromCurrent,
    };
  });
}
