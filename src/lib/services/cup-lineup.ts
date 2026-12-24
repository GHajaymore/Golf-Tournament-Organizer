import "server-only";
import type { Prisma } from "@prisma/client";
import { getSession } from "../auth";
import { prisma } from "../db";
import { STAMPED } from "../domain/drawn-as-seen";
import { holesPlayed } from "../domain/handicap";
import { matchHasBegun } from "../domain/single-match";
import { matchesFollowingTheRound } from "../domain/venue";
import { isMatch } from "../tournament-shape";
import { PUT_IT_BACK_BEFORE_NEW_HOLES, absenceOf } from "../domain/absent-pair";
import {
  CUP_LINEUP_ANNOUNCED,
  CUP_PAIRS_DOOR,
  ROUND_MATCH_HAS_SCORES,
  cupFormatAsk,
  cupLineupHoldsTheTeams,
  cupSideSize,
  inLineupWords,
  leftInLineupWords,
  misplacedWords,
  needsItsWholeSide,
  outOfLineupWords,
  playedForWords,
  type CupFormatAsk,
} from "../domain/cup-lineup";
import { logAudit } from "./action-shared";
import { TEAM_SESSION, cupBoard, sessionKind } from "./cup";
import { roundChangedMeanwhile, type RoundTerms } from "./round-as-read";
import { cardStopsTheChange } from "./round-card-lines";
import { EVENT_BUSY_REFUSAL, lockEventFirst, redrawRefusalUnderLock, refusedIfBusy } from "./round-cards";
import { SIDE_WRITE_TRANSACTION } from "./round-handicap";
import { potsFollowTheRound } from "./skins-holes";
import type { LockDb } from "./tournament-facts";

/**
 * THE LINEUP HAS ONE DOOR (H10 F1, F3, F4, F5 and F6; rulings of 14 Dec 2026, piece F).
 *
 * A team cup's lineup is made and changed on Team cup, and every other press that would reach it asks here. Four screens
 * wrote to it: Teams deleted a pair and left its match, Flights moved a player to the other team and the board stopped
 * counting his match, Rounds & formats made a session of pairs a session of singles, and Withdraw said nothing at all.
 * Each was one press, and each took a point out of the cup, or the total, without a word.
 *
 * Each question is asked twice: before the press does anything, and again on the transaction that holds the event
 * (`lockEventFirst`), because a colleague may have added the match, or a player tapped a hole, while it waited.
 */

/** One match of a lineup, and whether anything at all is recorded in it. */
export interface LineupMatch {
  id: string;
  stageId: string;
  /** "Singles", "Four-Ball": what a golfer calls its session. */
  kind: string;
  playerAId: string;
  playerBId: string;
  teamAId: string;
  teamBId: string;
  /** A hole, ONE STROKE on either card, a pick-up, a concession or a result being settled (`matchHasBegun`). */
  begun: boolean;
  /** A pair is recorded as not turning up for it, and that still stands (a league of clubs; `absenceOf`). */
  absence: boolean;
}

/** The cup's matches, or one session's, or one. The one reader of "has this match begun" for a lineup. */
export async function lineupMatches(db: LockDb, eventId: string, only: { id?: string; stageId?: string } = {}): Promise<LineupMatch[]> {
  return matchesAsked(db, eventId, { stage: { type: TEAM_SESSION }, ...only });
}

/** The same question of any round's matches: a round robin's and a league week's have their holes changed too. */
async function matchesAsked(db: LockDb, eventId: string, which: Prisma.MatchWhereInput): Promise<LineupMatch[]> {
  const rows = await db.match.findMany({
    where: { eventId, ...which },
    orderBy: [{ round: "asc" }, { id: "asc" }],
    select: {
      id: true, stageId: true, holes: true, forfeitedBy: true, scoreStatus: true, absentSide: true, resultOnly: true, playerAId: true, playerBId: true, teamAId: true, teamBId: true,
      stage: { select: { format: true, position: true } },
      matchScorecards: { select: { strokes: true } },
    },
  });
  // In the order the sessions are played, which is the order they are named in.
  rows.sort((x, y) => x.stage.position - y.stage.position);
  const sideIds = rows.flatMap((m) => [m.teamAId, m.teamBId]).filter(Boolean);
  const cards = sideIds.length
    ? await db.teamScorecard.findMany({ where: { eventId, teamId: { in: sideIds } }, select: { stageId: true, teamId: true, strokes: true, pickedUp: true } })
    : [];
  return rows.map((m) => {
    // A side made for the whole event plays every round: only this round's cards are this match's.
    const own = cards.filter((c) => c.stageId === m.stageId && (c.teamId === m.teamAId || c.teamId === m.teamBId));
    return {
      id: m.id,
      stageId: m.stageId,
      kind: sessionKind(m.stage.format),
      playerAId: m.playerAId,
      playerBId: m.playerBId,
      teamAId: m.teamAId,
      teamBId: m.teamBId,
      begun: matchHasBegun(m, [...m.matchScorecards, ...own]) || own.some((c) => c.pickedUp.includes("true")),
      absence: absenceOf(m) !== null,
    };
  });
}

/** F1. Why a cup session's pairs are not changed on Teams: asked by the round a side would join, or by the side. Null for any other side. */
export async function cupPairsRefusal(eventId: string, at: { stageId: string | null } | { teamId: string }): Promise<string | null> {
  if ("teamId" in at) {
    const pair = await prisma.team.count({ where: { id: String(at.teamId), eventId, stage: { type: TEAM_SESSION } } });
    return pair > 0 ? CUP_PAIRS_DOOR : null;
  }
  if (!at.stageId) return null;
  return (await prisma.stage.count({ where: { id: String(at.stageId), eventId, type: TEAM_SESSION } })) > 0 ? CUP_PAIRS_DOOR : null;
}

/**
 * F3. WHETHER A PLAYER MAY CHANGE TEAMS, asked by both doors that move one: Team cup (`setCupPlayerTeam`) and Flights
 * (`intoFlight`). Refused wherever he is in a lineup, played or not, with no "move anyway": his match would have both its
 * sides on one team, and the board can count that for nobody.
 *
 * One move is let through: back to the team his matches were made for (or off the one he is on, the first half of it), when
 * he is not on it. A cup that was moved about before this rule can hold a played match nobody counts, and putting him back
 * is the only press that gives the point back.
 */
export async function cupMoveRefusal(db: LockDb, eventId: string, playerId: string, toGroupId: string): Promise<string | null> {
  const all = await lineupMatches(db, eventId);
  if (all.length === 0) return null;
  const [flights, player, pairs] = await Promise.all([
    db.group.findMany({ where: { eventId, stageId: null, isCarrier: false }, orderBy: { position: "asc" }, select: { id: true, name: true } }),
    db.player.findFirst({ where: { id: playerId, eventId }, select: { name: true, groupId: true } }),
    db.team.findMany({ where: { eventId, stage: { type: TEAM_SESSION }, members: { some: { playerId } } }, select: { id: true, clubGroupId: true } }),
  ]);
  if (!player) return null;
  const opponents = new Map(
    (
      await db.player.findMany({
        where: { eventId, id: { in: all.flatMap((m) => [m.playerAId, m.playerBId]).filter(Boolean) } },
        select: { id: true, groupId: true },
      })
    ).map((p) => [p.id, p.groupId]),
  );
  const isTeam = (id: string | null | undefined) => flights.some((f) => f.id === id);
  const his = all.flatMap((m) => {
    const pair = pairs.find((p) => p.id === m.teamAId || p.id === m.teamBId);
    if (pair) return [{ m, team: pair.clubGroupId ?? "" }];
    const slot = m.playerAId === playerId ? 0 : m.playerBId === playerId ? 1 : null;
    if (slot === null) return [];
    const other = opponents.get(slot === 0 ? m.playerBId : m.playerAId) ?? null;
    // On the board as it stands: the team he is on. Not on it: the team whose place he was put in.
    const placed = isTeam(player.groupId) && isTeam(other) && player.groupId !== other;
    return [{ m, team: placed ? player.groupId! : (flights[slot]?.id ?? "") }];
  });
  if (his.length === 0) return null;
  if (his.every((h) => h.team !== player.groupId && (toGroupId === h.team || toGroupId === ""))) return null;
  const begun = his.find((h) => h.m.begun);
  if (begun) return playedForWords(player.name, flights.find((f) => f.id === begun.team)?.name || "their team");
  return inLineupWords(player.name, his.map((h) => h.m.kind), his.length);
}

/** The flights are the cup's teams: drawn again, every player of a lineup may be on the other one. `then` is what the press was for. */
export async function cupLineupHoldsFlights(db: LockDb, eventId: string, then: string): Promise<string | null> {
  return (await db.match.count({ where: { eventId, stage: { type: TEAM_SESSION } } })) > 0 ? cupLineupHoldsTheTeams(then) : null;
}

/**
 * F5. WHY A SESSION MAY NOT BE ANNOUNCED AS IT STANDS, or null. Both lineups go out together and each player is told his
 * match, so a match nobody can play may not be in it: one the board cannot place, and a single or a one-ball side with
 * somebody who has gone. A four-ball may go out short (Rule 23.4). A match already begun is left alone: it may not be
 * removed, and the Committee concedes it or lets it finish.
 */
export async function announceRefusal(db: LockDb, eventId: string, stage: { id: string; format: string }): Promise<string | null> {
  const open = (await lineupMatches(db, eventId, { stageId: stage.id })).filter((m) => !m.begun);
  const [flights, pairs, singles] = await Promise.all([
    db.group.findMany({ where: { eventId, stageId: null, isCarrier: false }, orderBy: { position: "asc" }, select: { id: true } }),
    db.team.findMany({
      where: { eventId, id: { in: open.flatMap((m) => [m.teamAId, m.teamBId]).filter(Boolean) } },
      select: { id: true, clubGroupId: true, members: { orderBy: { position: "asc" }, select: { player: { select: { name: true, status: true } } } } },
    }),
    db.player.findMany({
      where: { eventId, id: { in: open.flatMap((m) => [m.playerAId, m.playerBId]).filter(Boolean) } },
      select: { id: true, name: true, status: true, groupId: true },
    }),
  ]);
  const teams = flights.map((f) => f.id);
  const sideOf = (teamId: string, playerId: string): { flight: string; people: { name: string; status: string }[] } | null => {
    const pair = teamId ? pairs.find((p) => p.id === teamId) : undefined;
    if (pair) return { flight: pair.clubGroupId ?? "", people: pair.members.map((m) => m.player) };
    const one = singles.find((p) => p.id === playerId);
    return one ? { flight: one.groupId ?? "", people: [one] } : null;
  };
  const gone = new Set<string>();
  let matches = 0;
  for (const m of open) {
    const sides = [sideOf(m.teamAId, m.playerAId), sideOf(m.teamBId, m.playerBId)] as const;
    const named = (s: (typeof sides)[number]) => (s ? { flight: s.flight, names: s.people.map((p) => p.name) } : null);
    const why = misplacedWords([named(sides[0]), named(sides[1])], [teams[0] ?? "", teams[1] ?? ""], cupSideSize(stage.format), m.begun);
    if (why) return `${sides.map((s) => named(s)?.names.join(" & ") || "Nobody").join(" v ")}: ${why}`;
    const out = sides.flatMap((s) => {
      const left = (s?.people ?? []).filter((p) => p.status !== "confirmed");
      return needsItsWholeSide(stage.format) || left.length === (s?.people.length ?? 0) ? left : [];
    });
    if (out.length > 0) matches += 1;
    for (const p of out) gone.add(p.name);
  }
  return matches > 0 ? outOfLineupWords([...gone], matches) : null;
}

/**
 * F5. What is said when a player leaves the field by withdrawal or disqualification: the cup matches he leaves still to be
 * decided, by name, and what the Committee may do. Nothing where there is no cup, or none of his is left.
 */
export async function leftInLineup(eventId: string, player: { id: string; name: string }): Promise<string[]> {
  if ((await prisma.stage.count({ where: { eventId, type: TEAM_SESSION } })) === 0) return [];
  const read = await cupBoard(eventId, { staff: true });
  if (!read.ok || read.board.settled) return [];
  const his = read.board.sessions.flatMap((s) =>
    s.matches.filter((m) => m.playerIds.includes(player.id) && m.state.status !== "final").map((m) => ({ s, m })),
  );
  if (his.length === 0) return [];
  const [matches, field] = await Promise.all([
    lineupMatches(prisma, eventId),
    prisma.player.findMany({ where: { eventId, status: "confirmed", id: { in: his.flatMap(({ m }) => m.playerIds) } }, select: { id: true } }),
  ]);
  return leftInLineupWords(
    player.name,
    his.map(({ s, m }) => {
      const [ids, names] = m.aIds.includes(player.id) ? [m.aIds, m.a] : [m.bIds, m.b];
      const partners = names.filter((_, i) => ids[i] !== player.id && field.some((p) => p.id === ids[i]));
      return {
        kind: s.kind,
        match: `${m.a.join(" & ")} v ${m.b.join(" & ")}`,
        begun: matches.some((x) => x.id === m.id && x.begun),
        alone: !needsItsWholeSide(s.kind) && partners.length === 1 ? partners[0] : null,
      };
    }),
  );
}

/**
 * F6. Asked after the redraw rule, whose words come first, before a session's format or any round's holes change: the
 * lineup's own question (`begun`), which also counts a card holding only a pick-up and a result being settled; and a pair
 * recorded as not turning up, where the league has the match played later or neither pair came, so no result says so.
 */
async function matchesHoldTheRound(tx: LockDb, eventId: string, stageId: string): Promise<string | null> {
  const matches = await matchesAsked(tx, eventId, { stageId });
  if (matches.some((m) => m.begun)) return ROUND_MATCH_HAS_SCORES;
  return matches.some((m) => m.absence) ? PUT_IT_BACK_BEFORE_NEW_HOLES : null;
}

/** Both questions, under the locks: what a round's results and its matches say to new holes, or to a session's new format. */
async function newHolesRefusal(tx: LockDb, eventId: string, stageId: string): Promise<string | null> {
  return (await redrawRefusalUnderLock(tx, eventId, stageId)) ?? (await matchesHoldTheRound(tx, eventId, stageId));
}

/** The question a change of format asks, with the number of matches the answer is for. */
export interface CupFormatAnswer extends Partial<CupFormatAsk> {
  ok: false;
  error?: string;
  needsConfirm?: true;
  /** How many matches would be taken out: sent back with the yes, and more than that by then is asked again. */
  matches?: number;
}

/** What the course card's own question is asked with (`cardStopsTheChange`). */
export interface CupFormatPressed {
  /** The course the same save gives the session, where it gives one. */
  courseId?: string | null;
  asksAnOrganizer: boolean;
}

/**
 * F6. A SESSION'S FORMAT, with its lineup in it. The same number a side: the pairs stay (four-balls to foursomes). Another
 * number: they cannot play it, so an announced lineup is taken back first, and a draft is cleared only on a yes to the
 * question that says how many matches go. `data` is what `setStageFormat` writes. Null once it is done.
 */
export async function changeCupFormat(
  eventId: string,
  stageId: string,
  to: string,
  data: Prisma.StageUpdateManyMutationInput,
  /** The matches the person was told would go, or null when he has not been asked. */
  agreed: number | null,
  /** `read`: the session `data` was worked out on. Changed by another desk since, and nothing is written. */
  { read, ...pressed }: CupFormatPressed & { read: RoundTerms },
): Promise<CupFormatAnswer | null> {
  const done = await refusedIfBusy<CupFormatAnswer | { ok: true; cleared: number }>(
    () =>
      prisma.$transaction(async (tx) => {
        await lockEventFirst(tx, eventId);
        const moved = await roundChangedMeanwhile(tx, { eventId, stageId }, read);
        if (moved) return { ok: false, error: moved };
        return cupFormatOn(tx, eventId, stageId, to, data, agreed, pressed);
      }, SIDE_WRITE_TRANSACTION),
    EVENT_BUSY_REFUSAL,
  );
  if (!done.ok) return done;
  await logLineupCleared(eventId, done.cleared);
  return null;
}

/**
 * The same change on the caller's transaction, which has locked the event first (`lockEventFirst`): one save for a whole
 * round writes its format beside its holes, course and day (`saveRound`). Everything is asked before anything is written.
 * The caller says what was cleared once its transaction has been kept (`logLineupCleared`).
 */
export async function cupFormatOn(
  tx: LockDb,
  eventId: string,
  stageId: string,
  to: string,
  data: Prisma.StageUpdateManyMutationInput,
  agreed: number | null,
  { courseId, asksAnOrganizer }: CupFormatPressed,
): Promise<CupFormatAnswer | { ok: true; cleared: number }> {
  const played = await newHolesRefusal(tx, eventId, stageId);
  if (played) return { ok: false, error: played };
  const now = await tx.stage.findFirst({ where: { id: stageId, eventId }, select: { format: true, scoringBasis: true, lineupPublished: true } });
  if (!now) return { ok: false, error: "That round isn’t in this tournament." };
  // Before the question below: nobody is asked to clear a lineup for a format the course card then refuses.
  const as = { format: to, scoringBasis: typeof data.scoringBasis === "string" ? data.scoringBasis : now.scoringBasis, courseId };
  const cardless = await cardStopsTheChange(tx, { eventId, stageId, to: as, asksAnOrganizer });
  if (cardless) return { ok: false, error: cardless };
  const matches = cupSideSize(now.format) === cupSideSize(to) ? 0 : await tx.match.count({ where: { eventId, stageId } });
  if (matches > 0) {
    if (now.lineupPublished) return { ok: false, error: CUP_LINEUP_ANNOUNCED };
    if (agreed === null || matches > agreed) return { ok: false, needsConfirm: true, matches, ...cupFormatAsk(now.format, sessionKind(to), matches) };
    await tx.match.deleteMany({ where: { eventId, stageId } });
    await tx.team.deleteMany({ where: { eventId, stageId } });
  }
  await tx.stage.updateMany({ where: { id: stageId, eventId }, data });
  return { ok: true, cleared: matches };
}

/** A lineup cleared for a new format, in Recent changes. */
export async function logLineupCleared(eventId: string, cleared: number): Promise<void> {
  if (cleared === 0) return;
  await logAudit(eventId, "cup.lineup", `Lineup cleared for a change of format: ${cleared} ${cleared === 1 ? "match" : "matches"} taken out, none of them played`);
}

/** Null: the holes are written and there is nothing to say. */
type RoundHolesAnswer = { ok: false; error: string } | { ok: true; said: string; nine?: string } | null;

/**
 * F6. A ROUND'S HOLES: the matches already made for it follow it, with no question. Each was made as long as the round was
 * then, and a result typed in is measured on the match: one cut from 18 to 9 waited for nine holes nobody would play and
 * took a 7&6 that nine holes cannot hold, and one made 18 refused a true 7&6. First for a cup's session; now for every
 * round (a round robin, a league week, a single match), because the match is what is measured, whoever drew it. Nothing is
 * lost: a round with a score, a concession or an absence in one of its matches is refused.
 *
 * Its skins pots follow it too (ruling 10, `potsFollowTheRound`), in the same write: all of it is changed or none. `said` is
 * what a pot now plays, for the press to say, and `nine` the nine the round took because its game is on it; null once it is
 * done and there is nothing to say.
 */
export async function changeRoundHoles(eventId: string, stageId: string, holes: number): Promise<RoundHolesAnswer> {
  // Before the transaction: who pressed is a read of its own.
  const actor = (await getSession())?.name || "system";
  return refusedIfBusy<RoundHolesAnswer>(
    () =>
      prisma.$transaction(async (tx): Promise<RoundHolesAnswer> => {
        await lockEventFirst(tx, eventId);
        return roundHolesOn(tx, eventId, stageId, holes, actor, null);
      }, SIDE_WRITE_TRANSACTION),
    EVENT_BUSY_REFUSAL,
  );
}

/**
 * The same change on the caller's transaction, which has locked the event first (`saveRound`): asked, then written. The one
 * writer of a round's new holes. `nineChosen` is the nine picked in the same save, or null: the round is then cut to THAT nine,
 * and a game on the other is what refuses it.
 */
export async function roundHolesOn(
  tx: LockDb,
  eventId: string,
  stageId: string,
  holes: number,
  actor: string,
  nineChosen: string | null,
): Promise<RoundHolesAnswer> {
  const played = await newHolesRefusal(tx, eventId, stageId);
  if (played) return { ok: false, error: played };
  const now = await tx.stage.findFirst({ where: { id: stageId, eventId }, select: { id: true, holes: true, nine: true } });
  if (!now) return { ok: false, error: "That round isn’t in this tournament." };
  // Somebody else made the same change while this one waited for the lock: it is done, pots and all.
  if (now.holes === holes) return null;
  const pots = await potsFollowTheRound(tx, eventId, { id: now.id, nine: nineChosen ?? now.nine }, holes, actor);
  if ("refused" in pots) return { ok: false, error: pots.refused };
  await tx.stage.updateMany({ where: { id: stageId, eventId }, data: { holes, nine: pots.nine } });
  await tx.match.updateMany({ where: { eventId, stageId }, data: { holes: JSON.stringify(new Array(holesPlayed(holes)).fill(null)), under: "", ...STAMPED } });
  const nineMoved = pots.nine !== now.nine;
  if (nineMoved) {
    // A match still on the nine the round was on goes with it, as it does when the nine is chosen (`writeRoundVenue`).
    const event = await tx.event.findUnique({ where: { id: eventId }, select: { shape: true } });
    const matches = await tx.match.findMany({ where: { eventId, stageId }, select: { id: true, courseId: true, teeId: true, nine: true } });
    const at = { courseId: null, nine: now.nine };
    for (const m of matchesFollowingTheRound(isMatch(event?.shape), at, { ...at, nine: pots.nine }, matches)) {
      await tx.match.update({ where: { id: m.id }, data: m.data });
    }
  }
  return pots.said ? { ok: true, said: pots.said, ...(nineMoved ? { nine: pots.nine } : {}) } : null;
}
