import "server-only";
import { prisma } from "@/lib/db";
import { lineupHidden, LINEUP_HIDDEN } from "@/lib/domain/cup-lineup";
import { myPlayerIds } from "@/lib/services/me";
import { keeperGate } from "@/lib/services/group-keeping";
import type { Session } from "@/lib/auth";
import { playerEntryRefusal } from "@/lib/domain/round-scoring";
import { allowsAutoConfirm, cleanSettings } from "@/lib/tournament-settings";
import { reviewsScores } from "@/lib/tournament-shape";
import { roundClosedRefusal } from "@/lib/services/scorecard-write";
import { effectiveScoreStatus } from "@/lib/services/tournament";
import { DISPUTED_MATCH_REFUSAL, SIGNED_OFF_MATCH_REFUSAL } from "@/lib/domain/pending-card";
import { ScoreRefused } from "@/lib/domain/score-refusal";
import { notInOpenEvent } from "@/lib/services/score-refusal";
import { leftTheFieldRefusal } from "@/lib/services/left-the-field";

/**
 * WHO IS IN A MATCH, and whether a player may write it — once (2026-11-04).
 *
 * "Being in a match" has two shapes. An individual match names its players in
 * `playerAId` / `playerBId`; a TEAM match names two sides and leaves those
 * columns empty by design, so membership is a `TeamMember` row on either side.
 * Reading only the player columns refused every four-ball partner their own
 * match — the fault each copy of this check records having had once.
 *
 * There were three copies: two inline in `actions/play.ts` (the round code's
 * hole-by-hole save and its phoned-in result) and `assertOwnMatch` in
 * `actions/tournament.ts` (the signed-in player's). They agreed, by being
 * written alike; now they are one, and the play-session twin of confirming a
 * result (sprint 2) asks the same one.
 */

export interface MatchSidesRow {
  playerAId: string;
  playerBId: string;
  teamAId?: string | null;
  teamBId?: string | null;
}

/** Whether any of `playerIds` plays in this match, on either side. */
export async function isInMatch(match: MatchSidesRow, playerIds: Iterable<string>): Promise<boolean> {
  const mine = new Set([...playerIds].filter(Boolean));
  if (mine.size === 0) return false;
  if ((match.playerAId && mine.has(match.playerAId)) || (match.playerBId && mine.has(match.playerBId))) return true;
  const teamIds = [match.teamAId, match.teamBId].filter((id): id is string => !!id);
  if (teamIds.length === 0) return false;
  const member = await prisma.teamMember.findFirst({
    where: { teamId: { in: teamIds }, playerId: { in: [...mine] } },
    select: { id: true },
  });
  return member !== null;
}

/** Everyone in the match, both sides, as player ids — what a write to it touches. */
export async function playersInMatch(match: MatchSidesRow): Promise<string[]> {
  const direct = [match.playerAId, match.playerBId].filter(Boolean);
  const teamIds = [match.teamAId, match.teamBId].filter((id): id is string => !!id);
  if (teamIds.length === 0) return direct;
  const members = await prisma.teamMember.findMany({ where: { teamId: { in: teamIds } }, select: { playerId: true } });
  return [...new Set([...direct, ...members.map((m) => m.playerId)])];
}

/**
 * A PLAYER MAY WRITE A MATCH: their own — or, on a round kept by ONE SCORER
 * PER GROUP, a match in the group whose card they keep (`keeperGate`).
 *
 * Returns the refusal in words, or the epoch the scorer holds. Staff never
 * come here: entering the whole field's cards is their job.
 *
 * B128 (27 Nov 2026): THE SINK FOR "WHEN", not only "who". Every player write
 * of a match's holes or result asks here (the round code's three, and the
 * signed-in player's through `assertOwnMatch`), so a CLOSED round and a
 * CONFIRMED result are refused once, for all of them, in the one sentence each
 * already has. A writer added later that asks "may I" gets the close for free.
 * Since 18 Dec 2026 a result in DISPUTE, and one that has CONFIRMED ITSELF
 * after a day where players approve, are refused here too: `settledRefusal`.
 * `a-closed-round-takes-no-taps.audit.test.ts` and
 * `every-player-match-write-asks-the-sink.test.ts` hold it.
 */
export async function mayWriteMatch(input: {
  eventId: string;
  match: MatchSidesRow & { id: string; stageId: string };
  actorIds: readonly string[];
  epoch: number | undefined;
}): Promise<{ ok: true; epoch: number | null } | { ok: false; error: string; keeperName?: string }> {
  const who = await mayWriteMatchWho(input);
  if (!who.ok) return who;
  const closed = await roundClosedRefusal(input.eventId, input.match.stageId);
  if (closed) return { ok: false, error: closed };
  // Read fresh: the caller's row may be older than a sign-off that has landed since.
  const row = await prisma.match.findFirst({ where: { id: input.match.id, eventId: input.eventId }, select: { scoreStatus: true, scoredAt: true, forfeitedBy: true } });
  if (row?.scoreStatus === "confirmed") return { ok: false, error: SIGNED_OFF_MATCH_REFUSAL };
  const settled = row ? await settledRefusal(input.eventId, row) : null;
  return settled ? { ok: false, error: settled } : who;
}

/**
 * WHAT ELSE A PLAYER'S LATE SAVE MAY NOT UNDO (2026-12-18). Every save puts the
 * result back to pending, so a phone resending an old card took a dispute off,
 * and opened again a result that had stood for a day where players approve.
 *
 *   in dispute         the committee settles it (Score entry, Confirm or
 *                      Reopen; the other side's Confirm is not asked here)
 *   confirmed itself   as signed off, which is how `clearMatch` and
 *                      `disputeMatch` already read it
 *
 * Not a casual round: nobody reviews one, and friends may correct a mis-tapped
 * score at any time (`reviewsScores`). Nor does a day close a CONCESSION: it
 * stands under a late hole until the card is won or a result is entered, by a
 * rule of its own (`tapped-holes-write.ts`). One in dispute is refused like any
 * other result, for the committee to settle.
 */
async function settledRefusal(eventId: string, row: { scoreStatus: string; scoredAt: Date | null; forfeitedBy: string }): Promise<string | null> {
  // Most saves stop here: pending under any setting, so the event is not read.
  if (effectiveScoreStatus(row, true) === "pending") return null;
  const event = await prisma.event.findUnique({ where: { id: eventId }, select: { shape: true, scoreApproval: true } });
  if (!event || !reviewsScores(event.shape)) return null;
  const status = effectiveScoreStatus(row, allowsAutoConfirm(cleanSettings(event)));
  if (status === "disputed") return DISPUTED_MATCH_REFUSAL;
  return status === "auto-confirmed" && !row.forfeitedBy ? SIGNED_OFF_MATCH_REFUSAL : null;
}

async function mayWriteMatchWho(input: {
  eventId: string;
  match: MatchSidesRow & { stageId: string };
  actorIds: readonly string[];
  epoch: number | undefined;
}): Promise<{ ok: true; epoch: number | null } | { ok: false; error: string; keeperName?: string }> {
  const kept = await keeperGate({
    eventId: input.eventId,
    stageId: input.match.stageId,
    actorIds: input.actorIds,
    targetIds: await playersInMatch(input.match),
    epoch: input.epoch,
  });
  if (kept.applies) {
    return kept.ok ? { ok: true, epoch: kept.epoch } : { ok: false, error: kept.error, keeperName: kept.keeperName };
  }
  return (await isInMatch(input.match, input.actorIds))
    ? { ok: true, epoch: null }
    : { ok: false, error: "You can only enter scores for your own match." };
}

/**
 * WHETHER A PLAYER MAY ENTER SCORES ON THIS ROUND, read from the rows: the one
 * gate (`playerEntryRefusal`) — the tournament's "staff" setting, then a round
 * the organizer keeps from paper cards. The sentence, or null.
 */
export async function playerRoundRefusal(eventId: string, stageId: string): Promise<string | null> {
  const [event, stage] = await Promise.all([
    prisma.event.findUnique({ where: { id: eventId }, select: { scoreEntryBy: true } }),
    prisma.stage.findFirst({ where: { id: stageId, eventId }, select: { scoreKeeping: true, endCheck: true } }),
  ]);
  if (!event) return null;
  return playerEntryRefusal(cleanSettings({ scoreEntryBy: event.scoreEntryBy }), stage);
}

/**
 * Why a match is not to be written from here, or null where it is the open event's (19 Dec 2026). Another event opened in a second tab
 * moves the whole browser, and a score entry screen left open in the first then named a match the open event does not have: it was told
 * "Match not found.", which a production build blanks, and the scorer read "Check your connection" (`notInOpenEvent` says which it is).
 * Asked BEFORE "is the tournament completed": the open event's answer to that is about an event the scorer is not looking at.
 */
export async function matchNotHere(eventId: string, matchId: string): Promise<Error | null> {
  const here = await prisma.match.findFirst({ where: { id: matchId, eventId }, select: { id: true } });
  return here ? null : notInOpenEvent(eventId, "match");
}

/**
 * A signed-in player may write scores for their own match and nobody else's.
 *
 * `requireScoreEntry` answers "may this role enter scores at all"; it never
 * asked "for whom". With the answer missing, any signed-in player could
 * overwrite any match or any card in the event — the round-code path had this
 * check from day one, and the console path did not. Staff pass through
 * untouched: entering the whole field's cards is their job.
 *
 * On a round kept by one scorer per group, "their own" is the group's, and
 * only its scorer may write (`mayWriteMatch`).
 *
 * STAFF are asked one thing: that the match is the open event's (`matchNotHere`), so every door that writes one says why it is not.
 *
 * Moved here from `actions/tournament.ts` (2026-11-04), unchanged otherwise.
 */
export async function assertOwnMatch(session: Session, eventId: string, matchId: string, epoch?: number): Promise<void> {
  if (session.role !== "player") {
    const gone = await matchNotHere(eventId, matchId);
    if (gone) throw gone;
    return;
  }
  const match = await prisma.match.findFirst({
    where: { id: matchId, eventId },
    include: { stage: { select: { type: true, lineupPublished: true } } },
  });
  if (!match) throw await notInOpenEvent(eventId, "match");
  // A cup match in a lineup nobody has announced: not playable yet. Every
  // match write a player can reach comes through here, so one check covers
  // the hole-by-hole, the result and the card paths alike.
  if (match.stage && lineupHidden(match.stage)) throw new ScoreRefused(LINEUP_HIDDEN);
  // A round the organizer keeps from paper cards takes nothing from a player.
  const refused = await playerRoundRefusal(eventId, match.stageId);
  if (refused) throw new ScoreRefused(refused);
  const own = await myPlayerIds(eventId, session.email);
  const may = await mayWriteMatch({ eventId, match, actorIds: [...own], epoch });
  // Withdrawn while the phone held the match: "your own match" is no answer about what was their own match.
  if (!may.ok) throw new ScoreRefused((own.size === 0 ? await leftTheFieldRefusal(session, eventId) : null) ?? may.error);
}
