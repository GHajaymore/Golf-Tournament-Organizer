import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { EVENT_BUSY_REFUSAL, lockEventFirst, refusedIfBusy } from "./round-cards";
import { scoringCardOf } from "./course-played";
import type { LockDb } from "./tournament-facts";
import { getSession } from "@/lib/auth";
import { logAudit } from "./action-shared";
import {
  CHAMPION_CONFIRM_AGAIN,
  CONTEST_CONFIRM_AGAIN,
  CONTEST_WINNERS,
  PLAYER_DISQUALIFIED,
  PRIZE_CONFIRM_AGAIN,
  contestTakenBackDetail,
  contestsTakenBack,
  measuredGoesBack,
  namedIn,
  championTakenBackDetail,
  prizeTakenBackDetail,
  scoresDecideThePrize,
  takenBackFrom,
  takenBackPrizeNotes,
  confirmAgainWords,
  type Cause,
  type MeasuredRuling,
} from "@/lib/domain/confirm-again";
import { contestTitle } from "@/lib/domain/contest-board";
import { cardCells, storedPickUpMarks } from "@/lib/domain/pick-up-mark";

/**
 * A RESULT REOPENED TAKES ITS WINNERS BACK TO "CONFIRM AGAIN" (fix group 5, U1). The one writer: the champion on the
 * club's board and every prize a score can decide, each with its line on the record in the same transaction, so an
 * award is never gone without the sentence that says why. See `domain/confirm-again.ts` for the rule and the words.
 *
 * WHAT IT NEVER TOUCHES: a stake, a fund line, a settlement. The ledger is a record of what happened and no reopening
 * changes it. And a prize measured on the course, or a contest's winner, only on the one ruling that moves it
 * (`MeasuredRuling`): its own winner's disqualification, and his reinstatement after it was given to somebody else.
 *
 * Runs on the caller's transaction, which holds the Event lock the awards are written under (`setPrizeWinner`).
 * Nothing awarded: two reads and no write.
 */
export async function takeBackAwards(tx: Prisma.TransactionClient, eventId: string, cause: Cause, actor: string, ruling?: MeasuredRuling): Promise<number> {
  const awarded = await tx.prize.findMany({
    where: { eventId, winnerId: { not: null } },
    orderBy: { position: "asc" },
    select: { id: true, category: true, winnerId: true },
  });
  // What was taken from him while he was disqualified: asked only of a reinstatement.
  const his = ruling && "reinstated" in ruling ? await takenFrom(tx, eventId, ruling.reinstated) : [];
  const prizes = awarded.filter(
    (p) => scoresDecideThePrize(p.category) || (!!ruling && !!p.winnerId && measuredGoesBack(ruling, [p.winnerId], his.some((l) => l.prize === p.category))),
  );
  const contests = !ruling
    ? []
    : (await wonContests(tx, eventId)).filter((c) => measuredGoesBack(ruling, c.winners, his.some((l) => l.contestId === c.id)));
  const champions = await tx.honoursEntry.findMany({ where: { eventId }, select: { id: true, championName: true, note: true } });
  if (prizes.length + champions.length + contests.length === 0) return 0;
  if (contests.length) await tx.contestEntry.updateMany({ where: { contestId: { in: contests.map((c) => c.id) } }, data: { won: false } });
  if (prizes.length) await tx.prize.updateMany({ where: { eventId, id: { in: prizes.map((p) => p.id) } }, data: { winnerId: null } });
  if (champions.length) await tx.honoursEntry.deleteMany({ where: { eventId, id: { in: champions.map((c) => c.id) } } });
  await tx.auditLog.createMany({
    data: [
      ...champions.map((c) => ({ eventId, actor, action: CHAMPION_CONFIRM_AGAIN, detail: championTakenBackDetail(c.note ? `${c.championName} (${c.note})` : c.championName, cause) })),
      ...prizes.map((p) => ({ eventId, actor, action: PRIZE_CONFIRM_AGAIN, detail: prizeTakenBackDetail(p.category, p.winnerId ?? "", cause) })),
      // `matchId` is the line's subject: two contests may share a title, and only this one waits.
      ...contests.map((c) => ({ eventId, actor, action: CONTEST_CONFIRM_AGAIN, matchId: c.id, detail: contestTakenBackDetail(c.title, c.winners, cause) })),
    ],
  });
  return prizes.length + champions.length + contests.length;
}

/**
 * WHETHER AN AWARD STANDS ON THE SCORES: a prize the scores decide has a winner, or a champion is on the board. What
 * `takeBackAwards` takes back with no ruling, asked without taking it: the same two reads and the same filter. For a door that
 * keeps what the award was given on instead of taking the award back (a casual round's handicap, `updateSignup`).
 */
export async function scoredAwardsStand(db: Pick<Prisma.TransactionClient, "prize" | "honoursEntry">, eventId: string): Promise<boolean> {
  const awarded = await db.prize.findMany({ where: { eventId, winnerId: { not: null } }, select: { category: true } });
  if (awarded.some((p) => scoresDecideThePrize(p.category))) return true;
  return (await db.honoursEntry.count({ where: { eventId } })) > 0;
}

/**
 * ONLY THE PRIZES OF THE PLAYERS WHO WERE LEVEL (ruling 1, 14 Dec 2026). A play-off moves them and nobody else, so the
 * prizes given to anybody else stand, and one measured on the course stands whoever holds it. The champion's line is never
 * here: it goes up after the results are final, and a play-off is said before. On the caller's transaction, under its lock.
 */
export async function takeBackPrizesOf(tx: Prisma.TransactionClient, eventId: string, playerIds: readonly string[], cause: Cause, actor: string): Promise<number> {
  const given = await tx.prize.findMany({
    where: { eventId, winnerId: { in: [...playerIds] } },
    orderBy: { position: "asc" },
    select: { id: true, category: true, winnerId: true },
  });
  const prizes = given.filter((p) => scoresDecideThePrize(p.category));
  if (prizes.length === 0) return 0;
  await tx.prize.updateMany({ where: { eventId, id: { in: prizes.map((p) => p.id) } }, data: { winnerId: null } });
  await tx.auditLog.createMany({
    data: prizes.map((p) => ({ eventId, actor, action: PRIZE_CONFIRM_AGAIN, detail: prizeTakenBackDetail(p.category, p.winnerId ?? "", cause) })),
  });
  return prizes.length;
}

/**
 * THE PRIZES FOR 1ST THAT SOMEBODY ELSE HOLDS (Golf, 24 Dec 2026), when the only player of a flight is recorded as its winner. Nobody
 * was 1st and now she is, and no other place has moved, so nothing else is asked: hers stands if she was given it before, and so does
 * every other line, a skill prize among them ("Longest drive winner"). `for1st` says which lines are for a place the record has just
 * given her, and leaves out every line whose words do not say (`firstPlaceLineOf`).
 * On the caller's transaction, under its lock.
 */
export async function takeBackFirstPrizes(
  tx: Prisma.TransactionClient,
  eventId: string,
  asked: { winner: string; for1st: (category: string) => boolean; cause: Cause; actor: string },
): Promise<void> {
  const given = await tx.prize.findMany({
    where: { eventId, winnerId: { not: null } },
    orderBy: { position: "asc" },
    select: { id: true, category: true, winnerId: true },
  });
  const prizes = given.filter((p) => p.winnerId !== asked.winner && asked.for1st(p.category));
  if (prizes.length === 0) return;
  await tx.prize.updateMany({ where: { eventId, id: { in: prizes.map((p) => p.id) } }, data: { winnerId: null } });
  await tx.auditLog.createMany({
    data: prizes.map((p) => ({ eventId, actor: asked.actor, action: PRIZE_CONFIRM_AGAIN, detail: prizeTakenBackDetail(p.category, p.winnerId ?? "", asked.cause) })),
  });
}

/** Every contest somebody is named as winning, with the title its line carries. */
async function wonContests(db: Prisma.TransactionClient, eventId: string) {
  const rows = await db.contest.findMany({
    where: { eventId, entrants: { some: { won: true } } },
    orderBy: { createdAt: "asc" },
    select: { id: true, kind: true, name: true, hole: true, buyInCents: true, entrants: { where: { won: true }, orderBy: { id: "asc" }, select: { playerId: true } } },
  });
  return rows.map((c) => ({ id: c.id, title: contestTitle(c), pot: c.buyInCents > 0, winners: c.entrants.map((e) => e.playerId) }));
}

/** The prizes and contests his standing disqualification took from him: the lines since he was last reinstated. */
async function takenFrom(db: Prisma.TransactionClient, eventId: string, playerId: string): Promise<Array<{ prize: string | null; contestId: string | null }>> {
  const back = await db.auditLog.findFirst({ where: { eventId, action: "reinstated", matchId: playerId }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
  const lines = await db.auditLog.findMany({
    where: { eventId, action: { in: [PRIZE_CONFIRM_AGAIN, CONTEST_CONFIRM_AGAIN] }, detail: { contains: playerId }, ...(back ? { createdAt: { gt: back.createdAt } } : {}) },
    select: { matchId: true, detail: true },
  });
  return lines.flatMap((l) => {
    const what = l.detail.slice(0, l.detail.lastIndexOf(": "));
    const was = takenBackFrom(l.detail, what);
    if (!was || was.cause !== PLAYER_DISQUALIFIED || !namedIn(was).includes(playerId)) return [];
    return [l.matchId ? { prize: null, contestId: l.matchId } : { prize: what, contestId: null }];
  });
}

/**
 * THE WINNER TO CONFIRM AGAIN, for the one job What's next, the status card and the button all name (G3), or null. The
 * contests that wait; and, once a prize can be awarded (`prizes`), the lines a ruling emptied that were measured on the
 * course. The scored ones are awarded with the rest once the results are final, as they always were.
 */
export async function winnerToConfirmAgain(eventId: string, prizes: boolean): Promise<{ what: string; count: number; stageId: string } | null> {
  const contests = await contestsToConfirmAgain(eventId);
  const [waits, empty] = await Promise.all([
    contests.size ? prisma.contest.findMany({ where: { id: { in: [...contests.keys()] } }, orderBy: { createdAt: "asc" }, select: { stageId: true, kind: true, name: true, hole: true } }) : [],
    prizes ? prisma.prize.findMany({ where: { eventId, winnerId: null }, orderBy: { position: "asc" }, select: { id: true, category: true, winnerId: true } }) : [],
  ]);
  const measured = empty.filter((p) => !scoresDecideThePrize(p.category));
  const notes = await prizesToConfirmAgain(eventId, measured);
  const all = [...waits.map((c) => ({ what: contestTitle(c), stageId: c.stageId })), ...measured.filter((p) => notes.has(p.id)).map((p) => ({ what: p.category, stageId: "" }))];
  return all.length ? { what: all[0].what, count: all.length, stageId: all[0].stageId } : null;
}

/** The measured prizes and contests each player is the recorded winner of, for the line said before he is disqualified. */
export async function measuredHeldBy(eventId: string): Promise<Map<string, Array<{ what: string; pot: boolean }>>> {
  const [prizes, contests] = await Promise.all([
    prisma.prize.findMany({ where: { eventId, winnerId: { not: null } }, orderBy: { position: "asc" }, select: { category: true, winnerId: true } }),
    wonContests(prisma, eventId),
  ]);
  const held = new Map<string, Array<{ what: string; pot: boolean }>>();
  const say = (playerId: string, what: string, pot: boolean) => held.set(playerId, [...(held.get(playerId) ?? []), { what, pot }]);
  for (const p of prizes) if (p.winnerId && !scoresDecideThePrize(p.category)) say(p.winnerId, p.category, false);
  for (const c of contests) for (const id of c.winners) say(id, c.title, c.pot);
  return held;
}

/**
 * WHICH CONTESTS WAIT FOR THEIR WINNER TO BE CONFIRMED AGAIN, with the line said on each, by contest id. The one answer:
 * `contestStatesFor` asks it for the money, the close for what it may settle, and What's next for the job.
 */
export async function contestsToConfirmAgain(eventId: string, db: Pick<Prisma.TransactionClient, "auditLog" | "contest" | "player"> = prisma): Promise<Map<string, string>> {
  const lines = await db.auditLog.findMany({
    where: { eventId, action: { in: [CONTEST_CONFIRM_AGAIN, CONTEST_WINNERS] }, matchId: { not: null } },
    orderBy: { createdAt: "desc" },
    select: { matchId: true, action: true, detail: true },
  });
  if (!lines.some((l) => l.action === CONTEST_CONFIRM_AGAIN)) return new Map();
  const [contests, players] = await Promise.all([
    db.contest.findMany({ where: { eventId, entrants: { none: { won: true } } }, orderBy: { createdAt: "asc" }, select: { id: true, kind: true, name: true, hole: true } }),
    db.player.findMany({ where: { eventId }, select: { id: true, name: true } }),
  ]);
  const names = new Map(players.map((p) => [p.id, p.name]));
  return contestsTakenBack(contests.map((c) => ({ id: c.id, title: contestTitle(c) })), lines, (id) => names.get(id));
}

/** What the caller's own write answers when it finds nothing to write: the awards are then left as they were too. */
type NotWritten = { ok: false; error: string };
/** Thrown to end the transaction, and nothing else: never shown. */
class Undone extends Error {
  constructor(readonly answer: NotWritten) {
    super("undone");
  }
}

/**
 * THE AWARDS TAKEN BACK AND THE WRITE THAT MOVES THEM, AS ONE (S3 of the review of #1775, 13 Dec 2026). The caller's write
 * ran after this had committed, so a write that then failed left the prize reading "Was Ann until a player was
 * disqualified" with Ann still in the field, and between the two a second phone could award the old winner again. Now
 * both commit or neither does, under the one Event lock an award is written under (`setPrizeWinner`).
 *
 * Asked once every check has passed. `write` uses the client it is handed and nothing else; the record and the screens
 * are told after. A tournament busy with another save is refused in words, with nothing written.
 *
 * `cause` null: the write moves nothing an award stands on, so every award is left, and it still commits whole or not at all.
 */
export async function takeBackAwardsWith(
  eventId: string,
  cause: Cause | null,
  write: (tx: Prisma.TransactionClient) => Promise<void | NotWritten>,
  ruling?: MeasuredRuling,
): Promise<{ ok: true } | NotWritten> {
  return awardsTakenBack(eventId, cause, await actorName(), write, ruling);
}

async function awardsTakenBack(
  eventId: string,
  cause: Cause | null,
  actor: string,
  write: (tx: Prisma.TransactionClient) => Promise<void | NotWritten>,
  ruling?: MeasuredRuling,
): Promise<{ ok: true } | NotWritten> {
  const run = () =>
    prisma.$transaction(
      async (tx): Promise<{ ok: true }> => {
        await lockEventFirst(tx, eventId);
        if (cause !== null) await takeBackAwards(tx, eventId, cause, actor, ruling);
        const answer = await write(tx);
        if (answer) throw new Undone(answer);
        return { ok: true };
      },
      { maxWait: 5_000, timeout: 15_000 },
    );
  try {
    return await refusedIfBusy(run, EVENT_BUSY_REFUSAL);
  } catch (e) {
    if (e instanceof Undone) return e.answer;
    throw e;
  }
}

const AWARDS_STILL_STAND =
  "The result is saved, but the prizes given on the old one could not be taken back just now. Check Prizes and award them again.";

/**
 * THE ROUND'S RESULTS AS THEY ARE STORED, to be compared after a correction, or null when nothing has been awarded: then
 * there is nothing to take back, and a save on the course costs two counts. Holes as the board reads them, so a save that
 * changes none of them is no change: "P" where a pick-up was said, and never who signed the card or when.
 *
 * AND THE TWO THINGS THAT MOVE A NET RESULT WITH NO STROKE MOVING (rows N6 and M4, 27 Dec 2026):
 *   the card the round is scored on (`scoringCardOf`): the same strokes on other pars or another stroke index are other
 *   points, another net score and another countback, so a corrected course card changes a medal's or a Stableford's winner;
 *   the handicaps the round has stored (`RoundHandicap`): the strokes a committee gave, corrected, are another net score.
 * Whichever changed, the prize goes back even where the same player still leads (golf ruling of 27 Dec 2026, no. 4): the
 * question is what the prize stood on, never who would win now. A figure saved as the one already there is no change, so
 * nothing about WHEN a row was written is kept here.
 *
 * ONLY THE HANDICAPS OF PLAYERS WITH A SCORE OF THEIR OWN IN THE ROUND, where every card in it is one player's. Any card saved
 * freezes whoever entered after the round began (`freezeRoundHandicaps`), and he has no result yet: a group's cards saved
 * again as they were would otherwise take every prize back for a row nobody's score stands on. Where sides return cards, a
 * side's figure is worked from all its members, so every row is kept.
 *
 * `db`: the caller's transaction where it holds the lock an award is written under, so an award made a moment before is seen.
 *
 * Two of these are compared by `sameResultsUnderAwards` and by nothing else: it knows which stored handicap is a change.
 */
export async function resultsUnderAwards(eventId: string, stageId: string, db: LockDb = prisma): Promise<string | null> {
  const [prizes, champions] = await Promise.all([
    db.prize.count({ where: { eventId, winnerId: { not: null } } }),
    db.honoursEntry.count({ where: { eventId } }),
  ]);
  if (prizes + champions === 0) return null;
  const list = (json: string): unknown[] => {
    try {
      const parsed: unknown = JSON.parse(json);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };
  const orderBy = { id: "asc" } as const;
  const [cards, sideCards, matches, matchCards, handicaps, scoredOn] = await Promise.all([
    db.scorecard.findMany({ where: { eventId, stageId }, orderBy, select: { playerId: true, strokes: true, pickUpMarks: true } }),
    db.teamScorecard.findMany({ where: { eventId, stageId }, orderBy, select: { id: true, strokes: true, pickedUp: true } }),
    db.match.findMany({ where: { eventId, stageId }, orderBy, select: { id: true, holes: true, forfeitedBy: true } }),
    db.matchScorecard.findMany({ where: { eventId, match: { stageId } }, orderBy, select: { id: true, strokes: true } }),
    db.roundHandicap.findMany({ where: { eventId, stageId }, orderBy, select: { playerId: true, frozen: true, override: true, frozenParStrokes: true, frozenAllowance: true } }),
    scoringCardOf(eventId, stageId, db),
  ]);
  const own = cards.map((c) => ({ playerId: c.playerId, strokes: list(c.strokes) as (number | null)[], marks: c.pickUpMarks }));
  const scores = new Set(own.filter((c) => c.strokes.some((s) => s !== null)).map((c) => c.playerId));
  const playedOff = sideCards.length + matchCards.length > 0 ? handicaps : handicaps.filter((h) => scores.has(h.playerId));
  return JSON.stringify([
    own.map((c) => [c.playerId, cardCells(c.strokes, storedPickUpMarks(c.marks, c.strokes.length))]),
    sideCards.map((c) => [c.id, list(c.strokes), list(c.pickedUp).map((p) => p === true)]),
    matches.map((m) => [m.id, list(m.holes), m.forfeitedBy]),
    matchCards.map((c) => [c.id, list(c.strokes)]),
    scoredOn,
    playedOff.map((h) => [h.playerId, h.frozen, h.override, h.frozenParStrokes, h.frozenAllowance]),
  ]);
}

/** A stored handicap as `resultsUnderAwards` keeps it: the player, `frozen`, `override`, the strokes for par and the allowance. */
type StoredStrokes = [string, number | null, number | null, number | null, number | null];
/** Where the stored handicaps are in what `resultsUnderAwards` answers: its last part. */
const HANDICAPS_PART = 5;

/**
 * WHETHER A SAVE MOVED WHAT THE PRIZES STAND ON (28 Dec 2026): the one compare of two answers of `resultsUnderAwards`.
 *
 * THE SAME AGAIN MOVES NOTHING. Every part but the handicaps is the same or it is not. A handicap is the same where the
 * committee's figure for the player is the one it was, and where the round had frozen him before, every figure it froze. A
 * player the round had NOT frozen before the save was playing off his handicap as it was read, and the freeze only writes that
 * figure down (`freezeRoundHandicaps`, made by any card saved): the first card saved again in a round scored before its
 * handicaps were stored, or after they were released, took every prize back with not a stroke nor a handicap moved. So a row
 * that appears, or that is frozen for the first time, is no change. The strokes a committee gives or corrects are written as
 * its figure too (`correctRoundStrokes`), so they are seen whether or not he was frozen. A row frozen before and gone, or
 * released, is a change.
 */
export function sameResultsUnderAwards(stood: string, now: string): boolean {
  if (stood === now) return true;
  const parts = (answer: string): unknown[] => {
    try {
      const parsed: unknown = JSON.parse(answer);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };
  const [was, is] = [parts(stood), parts(now)];
  // One written before the handicaps were kept (a correction left on record) has no handicaps to compare: it is another answer.
  if (was.length !== HANDICAPS_PART + 1 || is.length !== HANDICAPS_PART + 1) return false;
  if (JSON.stringify(was.slice(0, HANDICAPS_PART)) !== JSON.stringify(is.slice(0, HANDICAPS_PART))) return false;
  const rows = (part: unknown) => new Map((Array.isArray(part) ? (part as StoredStrokes[]) : []).map((row) => [row[0], row]));
  const [before, after] = [rows(was[HANDICAPS_PART]), rows(is[HANDICAPS_PART])];
  for (const playerId of new Set([...before.keys(), ...after.keys()])) {
    const [b, a] = [before.get(playerId), after.get(playerId)];
    if ((b?.[2] ?? null) !== (a?.[2] ?? null)) return false;
    if (b === undefined || b[1] === null) continue;
    if (a === undefined || JSON.stringify(a) !== JSON.stringify(b)) return false;
  }
  return true;
}

/**
 * A RESULT CORRECTED UNDER AN AWARD TAKES THE AWARD BACK (G4, 13 Dec 2026), as reopening it does: Ann's 70 won low gross and
 * was paid; corrected to 72 without reopening anything, the prize list and the report went on saying Ann. `stood` is
 * `resultsUnderAwards`, read before the write, so it is asked of what the save CHANGED: a group's cards saved again as
 * they were take nothing back. Called after the write by every door that writes a result
 * (`a-corrected-card-asks-the-draw-again.test.ts`).
 *
 * `player`: a phone holding a round code, by the name of who is on it. His round is open, but a knockout decided in its
 * Final has had its prizes given with its medal never closed. He is never told that his score was not saved, which is what
 * a throw reads as there: what could not be taken back is put on the record for the Committee instead.
 */
export async function takeBackAwardsIfChanged(eventId: string, stageId: string, stood: string | null, cause: Cause, player?: string): Promise<void> {
  if (stood === null) return;
  const now = await resultsUnderAwards(eventId, stageId);
  if (now !== null && sameResultsUnderAwards(stood, now)) return;
  // The result is saved, so a tournament that is busy is asked again before it is said.
  const actor = player ?? (await actorName());
  for (let tries = 0; tries < 3; tries += 1) {
    if ((await awardsTakenBack(eventId, cause, actor, async () => {})).ok) return;
  }
  if (player === undefined) throw new Error(AWARDS_STILL_STAND);
  await logAudit(eventId, PRIZE_CONFIRM_AGAIN, AWARDS_STILL_STAND, { actor });
}

/** Who the line names, as `logAudit` names them. Read before a transaction opens, never inside one. */
export async function actorName(): Promise<string> {
  return (await getSession())?.name || "system";
}

/** What each empty prize line says beside its picker, by prize id. */
export async function prizesToConfirmAgain(
  eventId: string,
  prizes: ReadonlyArray<{ id: string; category: string; winnerId: string | null }>,
): Promise<Map<string, string>> {
  if (prizes.every((p) => p.winnerId)) return new Map();
  const lines = await prisma.auditLog.findMany({
    where: { eventId, action: PRIZE_CONFIRM_AGAIN },
    orderBy: { createdAt: "desc" },
    select: { detail: true },
  });
  if (lines.length === 0) return new Map();
  const players = await prisma.player.findMany({ where: { eventId }, select: { id: true, name: true } });
  const names = new Map(players.map((p) => [p.id, p.name]));
  return takenBackPrizeNotes(prizes, lines.map((l) => l.detail), (id) => names.get(id));
}

/** What each finished tournament waiting for the board says of the champion a reopening took off it, by event id. */
export async function championsToConfirmAgain(eventIds: readonly string[]): Promise<Map<string, string>> {
  const said = new Map<string, string>();
  if (eventIds.length === 0) return said;
  const lines = await prisma.auditLog.findMany({
    where: { eventId: { in: [...eventIds] }, action: CHAMPION_CONFIRM_AGAIN },
    orderBy: { createdAt: "desc" },
    select: { eventId: true, detail: true },
  });
  for (const l of lines) {
    const was = takenBackFrom(l.detail);
    if (was && !said.has(l.eventId)) said.set(l.eventId, confirmAgainWords(was.who, was.cause));
  }
  return said;
}
