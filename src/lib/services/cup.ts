import { byAddress } from "../domain/my-entry";
import { prisma } from "../db";
import { lookupFormat } from "../formats";
import {
  cupMatchState,
  cupTally,
  cupPointsInPlay,
  cupKeepsAt,
  cupTargetNow,
  cupVerdict,
  cupResultOf,
  settleCup,
  settledMatchState,
  settledMatchWasPlayed,
  type CupSettlement,
  type CupResult,
  type CupMatchInput,
  type CupMatchState,
  type CupSide,
  type CupTally,
  type CupVerdict,
} from "../domain/cup";
import type { HoleResult } from "../domain/types";
import { lineupHidden, misplacedAndBegunWords, misplacedWords } from "../domain/cup-lineup";
import { isFinished } from "../domain/lifecycle-state";
import { completedBefore, CUP_SETTLED_FROM } from "../domain/rule-dates";
import { withMatchStarts } from "./match-start";
import { firstHoleForRound } from "../domain/hole-number";
import { cardLine, type CardLine } from "../domain/card-line";
import { matchKeptBy } from "../domain/match-kept-by";
import { oneCardPerSide } from "../domain/team-entry";
import { holesPlayed } from "../domain/handicap";
import { roundKicker } from "../domain/round-label";
import { loadEventState } from "./tournament";
import { teamsByMatch } from "./teams";
import { cleanNine, matchPlayCard } from "./course-resolution";
import { playedOnBy } from "./courses";
import { onBoard } from "../domain/board-hold";
import { sidesOf, type Sides } from "../domain/drawn-as-seen";

/**
 * THE TEAM CUP BOARD — every session, every match, the running score.
 *
 * The two TEAMS are the event's two flights (`Group` with no stage and not a
 * match carrier), in their position order: the first is Team A. A pair is a
 * `Team` whose `clubGroupId` names its flight; a singles player belongs to
 * their own flight. Each match is turned round when its stored A side is the
 * cup's Team B, so every row and the total read the same way round.
 */

export const TEAM_SESSION = "Team Session";

export interface CupTeam {
  id: string;
  name: string;
  captain: string;
}

export interface CupBoardMatch {
  id: string;
  /** Team A's player(s) in this match, and Team B's. */
  a: string[];
  b: string[];
  /** Every player in the match, both teams — who is already playing this session. */
  playerIds: string[];
  /** Team A's player ids and Team B's, in the same order as `a` and `b`. */
  aIds: string[];
  bIds: string[];
  /**
   * The id each team is stored under on this match — a pair's Team id or a
   * singles player's id — which is what a concession names (`forfeitMatch`).
   */
  aSideId: string;
  bSideId: string;
  /** The match's two sides in ITS slot order (`sidesOf`), which `a` and `b` are not where the match was stored the other way round. */
  sides: Sides;
  /** Which team conceded, or null. */
  conceded: CupSide | null;
  state: CupMatchState;
  /**
   * Each ball's gross and net, side A's and side B's, for a match kept on
   * stroke cards (`matchKeptBy`) once a card has a hole on it; null otherwise.
   * "Always publish gross and net" — Ajay, 2026-10-17.
   */
  cards: { a: CardLine[]; b: CardLine[]; holes: number } | null;
}

export interface CupSession {
  id: string;
  name: string;
  /** "Four-Ball", "Foursomes", "Singles". */
  kind: string;
  /** Players per side: 1 for singles, 2 for a pair format. */
  sideSize: number;
  /**
   * Whether the organizer has announced this session's lineup. Until then its
   * matches are a draft: on the board staff read they are listed and marked,
   * and on every other board they are not there at all.
   */
  published: boolean;
  matches: CupBoardMatch[];
  /** The round it is played over — 9 or 18, and which nine — for the final report. */
  holes: number;
  nine: string;
  /** `Stage.scoringBasis`: "gross", "net", "both", "stableford". */
  basis: string;
  /** How its matches are kept: tapped hole by hole, or worked out from stroke cards. */
  keptBy: "holes" | "cards";
}

/** A point in the cup that is not a match — see `CupPoint` — and who has it. */
export interface CupBoardOutsidePoint {
  id: string;
  label: string;
  points: number;
  /** The team it went to, or null while it is still to be decided. */
  side: CupSide | null;
}

export interface CupBoard {
  teams: [CupTeam, CupTeam];
  sessions: CupSession[];
  tally: CupTally;
  /** Points outside the matches, in the order the organizer added them. */
  outside: CupBoardOutsidePoint[];
  target: number;
  verdict: CupVerdict;
  /** Who holds the cup and the score that keeps it for them (`cupKeepsAt`); null with no holder or no such score. */
  keeps: { by: CupSide; at: number } | null;
  /**
   * The results are final, so `tally`, `target`, `verdict` and every match's
   * state above are the SETTLED ones: the points played and nothing still out.
   */
  settled: boolean;
  /** What making the results final does, or did (`settleCup`): asked before the press, and said after it. */
  settlement: CupSettlement;
  /**
   * THE MATCHES THE BOARD CANNOT PLACE (H10 F3): both sides on one team, a side on neither, or a side that is gone.
   * Counted for nobody, so staff are shown each with its reason and may take it out. Empty on every board but the staff's.
   */
  unplaced: CupUnplacedMatch[];
}

export interface CupUnplacedMatch {
  id: string;
  stageId: string;
  a: string[];
  b: string[];
  playerIds: string[];
  /** "Both players are on one team. Remove this match." */
  why: string;
  /** The same once something is recorded in it: it may not be removed as it stands, so the way out is another. */
  whyBegun: string;
  /** The side that is not on the team it was put up for, and that team: where he goes back to once the match has begun. */
  astray: { ids: string[]; name: string; team: string } | null;
}

export type CupBoardResult = { ok: true; board: CupBoard } | { ok: false; reason: "no-sessions" | "teams" };

/** What a golfer calls a session of this format. */
export function sessionKind(format: string): string {
  const f = lookupFormat(format.trim());
  if (!f || f.sideSize <= 1) return "Singles";
  return f.name;
}

/** A session by the name the club gave it, or its place in the cup. */
export function sessionName(s: { description: string }, index: number): string {
  // A NAME, not a blurb (2026-10-20): a session added with "Add round" carries
  // the type's own sentence ("A session of the team cup: the captains'
  // lineup, …") as its description, and the board and the final report
  // printed that sentence as the session's title. The same rule every other
  // label slot uses — `roundKicker`: no closing full stop, not too long.
  return roundKicker(s.description, `Session ${index + 1}`);
}

interface StageLike {
  id: string;
  type: string;
  format: string;
  description: string;
  lineupPublished?: boolean | null;
}
interface MatchLike {
  stageId: string;
  playerAId: string;
  playerBId: string;
  teamAId: string;
  teamBId: string;
  holes: string;
  /** Where its group went off (`matchStartsIn`); `loadEventState` puts it on every match. */
  startHole: number;
  forfeitedBy?: string | null;
}

/**
 * Which of a person's ids they play under in this tournament: their entries,
 * matched by email the way every "me" in the app is, and the pairs those
 * entries are in.
 */
export async function myCupIds(eventId: string, email: string): Promise<{ players: Set<string>; sides: Set<string> }> {
  const players = new Set(
    (
      await prisma.player.findMany({
        where: { eventId, ...byAddress(email) },
        select: { id: true },
      })
    ).map((p) => p.id),
  );
  const sides = players.size
    ? new Set(
        (
          await prisma.teamMember.findMany({ where: { playerId: { in: [...players] } }, select: { teamId: true } })
        ).map((t) => t.teamId),
      )
    : new Set<string>();
  return { players, sides };
}

/** Whether a stored match has been decided — a result, or a concession. */
function matchDecided(m: MatchLike): boolean {
  if ((m.forfeitedBy ?? "").trim()) return true;
  let holes: HoleResult[] = [];
  try {
    holes = JSON.parse(m.holes) as HoleResult[];
  } catch {
    holes = [];
  }
  return cupMatchState({ holes, startHole: m.startHole, conceded: null }).status === "final";
}

/**
 * A TEAM CUP'S SESSIONS, FOR SCORE ENTRY: which this person may open, and
 * which one is theirs to play now.
 *
 * Staff see every session and open on the active round when it is one. A
 * player sees the sessions they have a match in and opens on the first one
 * whose match is not yet decided — Saturday afternoon's foursomes once the
 * morning four-ball is in — or their last match when every one is. On a day with
 * several rounds the session that is theirs now (`roundOfTheDay`) comes first: a
 * morning match left on the 17th does not open once they have begun the afternoon's.
 *
 * Empty, and no default, for a tournament with no cup sessions, so nothing
 * changes anywhere else. No default either while a round that is not a session is
 * the one being played today (`roundOfTheDay`): a medal in the morning is scored
 * before the afternoon's session, and the sessions are still listed.
 */
export async function cupSessionsFor<S extends StageLike>(
  state: { event: { id: string }; stages: S[]; matches: MatchLike[]; activeStage?: S | null; roundOfTheDay: S | null },
  email: string,
  isStaff: boolean,
): Promise<{ sessions: Array<{ id: string; name: string; kind: string }>; defaultStage: S | null }> {
  const cupStages = state.stages.filter((s) => s.type === TEAM_SESSION);
  if (cupStages.length === 0) return { sessions: [], defaultStage: null };
  const link = (s: S) => ({ id: s.id, name: sessionName(s, cupStages.indexOf(s)), kind: sessionKind(s.format) });
  const otherRoundNow = !!state.roundOfTheDay && state.roundOfTheDay.type !== TEAM_SESSION;

  if (isStaff) {
    const active = state.activeStage && state.activeStage.type === TEAM_SESSION ? state.activeStage : null;
    const open = cupStages.find((s) => state.matches.some((m) => m.stageId === s.id && !matchDecided(m)));
    return { sessions: cupStages.map(link), defaultStage: otherRoundNow ? null : active ?? open ?? cupStages[0] };
  }

  const me = await myCupIds(state.event.id, email);
  const mine = (m: MatchLike) =>
    me.players.has(m.playerAId) || me.players.has(m.playerBId) || me.sides.has(m.teamAId) || me.sides.has(m.teamBId);
  // Only announced sessions: a draft lineup is not a match a player has yet.
  const announced = cupStages.filter((s) => !lineupHidden(s));
  const myMatches = state.matches.filter((m) => announced.some((s) => s.id === m.stageId) && mine(m));
  const mySessions = announced.filter((s) => myMatches.some((m) => m.stageId === s.id));
  const toPlay = mySessions.find((s) => myMatches.some((m) => m.stageId === s.id && !matchDecided(m)));
  return {
    sessions: mySessions.map(link),
    defaultStage: otherRoundNow
      ? null
      : mySessions.find((s) => s.id === state.roundOfTheDay?.id) ?? toPlay ?? mySessions[mySessions.length - 1] ?? null,
  };
}

/**
 * `staff`: the organizer's own board on the Team cup screen, which lists a
 * session's DRAFT lineup too (marked as such). Every other board — players,
 * the public link, the console leaderboard — is the announced cup only. The
 * score is the announced cup on both: a draft can still change, so it counts
 * for nobody.
 */
export async function cupBoard(eventId: string, opts: { staff?: boolean } = {}): Promise<CupBoardResult> {
  const [event, flights, stages] = await Promise.all([
    prisma.event.findUnique({ where: { id: eventId }, select: { status: true, completedAt: true, cupPointsToWin: true, cupHolderGroupId: true } }),
    prisma.group.findMany({
      where: { eventId, stageId: null, isCarrier: false },
      orderBy: { position: "asc" },
      select: { id: true, name: true, captain: { select: { name: true } } },
    }),
    prisma.stage.findMany({
      where: { eventId, type: TEAM_SESSION },
      orderBy: { position: "asc" },
      select: {
        id: true,
        format: true,
        description: true,
        lineupPublished: true,
        holes: true,
        nine: true,
        teeSheet: true,
        // How the session's matches are kept, and what a side plays off — for
        // the gross and net under each name of a match kept on cards.
        type: true,
        scoreInput: true,
        matchKeptBy: true,
        scoringBasis: true,
        handicapAllowance: true,
        allowanceWeights: true,
      },
    }),
  ]);
  const published = new Set(stages.filter((s) => s.lineupPublished).map((s) => s.id));
  const firstHoleOfSession = new Map(stages.map((s) => [s.id, firstHoleForRound(s)]));
  if (!event || stages.length === 0) return { ok: false, reason: "no-sessions" };
  if (flights.length !== 2) return { ok: false, reason: "teams" };
  const [ta, tb] = flights;

  // A result in dispute earns no cup point until the committee settles it:
  // read as not yet played (`onBoard`, domain/board-hold.ts).
  const matchRows = (
    await prisma.match.findMany({
      where: { eventId, stageId: { in: stages.map((s) => s.id) } },
      orderBy: [{ round: "asc" }, { id: "asc" }],
      select: { id: true, stageId: true, holes: true, forfeitedBy: true, scoreStatus: true, playerAId: true, playerBId: true, teamAId: true, teamBId: true, teeId: true, courseId: true, nine: true, courseKept: true },
    })
  ).map(onBoard);
  // Each with the hole its group went off: a session goes out in a split or a shotgun as any round does.
  const matches = await withMatchStarts(eventId, event, stages, matchRows);
  const teamIds = matches.flatMap((m) => [m.teamAId, m.teamBId]).filter((id): id is string => !!id);
  const playerIds = matches.flatMap((m) => [m.playerAId, m.playerBId]).filter((id): id is string => !!id);
  const [sides, players] = await Promise.all([
    prisma.team.findMany({
      where: { id: { in: teamIds }, eventId },
      select: {
        id: true,
        clubGroupId: true,
        members: { orderBy: { position: "asc" }, select: { playerId: true, player: { select: { name: true } } } },
      },
    }),
    prisma.player.findMany({ where: { id: { in: playerIds }, eventId }, select: { id: true, name: true, groupId: true } }),
  ]);
  const sideById = new Map(sides.map((s) => [s.id, s]));
  const playerById = new Map(players.map((p) => [p.id, p]));
  const cardsByMatch = await cardLinesFor(eventId, stages, matches, sideById, playerById);

  /** The flight and the names on one stored side of a match. */
  const sideOf = (
    teamId: string | null,
    playerId: string | null,
  ): { flight: string; names: string[]; ids: string[] } | null => {
    if (teamId) {
      const s = sideById.get(teamId);
      return s
        ? { flight: s.clubGroupId ?? "", names: s.members.map((m) => m.player.name), ids: s.members.map((m) => m.playerId) }
        : null;
    }
    if (playerId) {
      const p = playerById.get(playerId);
      return p ? { flight: p.groupId ?? "", names: [p.name], ids: [p.id] } : null;
    }
    return null;
  };

  // Results final: a match with no result is not a match still out. A cup completed before the correction reads as it was
  // published, because its Committee never saw who the points played give it to: Reopen, then Make results final, says so.
  const settled = isFinished(event.status) && !completedBefore(event, CUP_SETTLED_FROM);
  const inputs: CupMatchInput[] = [];
  /** Each session's matches and how many have a result, its draft ones too: `settleCup` says which were not played. */
  const played = new Map<string, { matches: number; decided: number }>();
  const bySession = new Map<string, CupBoardMatch[]>();
  const unplaced: CupUnplacedMatch[] = [];
  for (const m of matches) {
    // A draft lineup is on the staff board only, and never in the score.
    const announced = published.has(m.stageId);
    const sa = sideOf(m.teamAId, m.playerAId);
    const sb = sideOf(m.teamBId, m.playerBId);
    // A match the cup cannot place — a side from neither team — is left out of
    // the score rather than credited to somebody by guess, and said to staff.
    const said = (begun: boolean) => misplacedWords([sa, sb], [ta.id, tb.id], m.teamAId || m.teamBId ? 2 : 1, begun);
    const why = said(false);
    if (!sa || !sb || why) {
      if (opts.staff) {
        const astray = sa && sa.flight !== ta.id ? { ids: sa.ids, name: sa.names.join(" & "), team: ta.name } : sb && sb.flight !== tb.id ? { ids: sb.ids, name: sb.names.join(" & "), team: tb.name } : null;
        // Put back, he counts again: true only while both sides are there.
        const whyBegun = sa && sb && astray ? misplacedAndBegunWords(astray.name, astray.team) : (said(true) ?? "");
        unplaced.push({ id: m.id, stageId: m.stageId, a: sa?.names ?? [], b: sb?.names ?? [], playerIds: [...(sa?.ids ?? []), ...(sb?.ids ?? [])], why: why ?? "", whyBegun, astray });
      }
      continue;
    }
    const flipped = sa.flight === tb.id && sb.flight === ta.id;

    let holes: HoleResult[] = [];
    try {
      holes = JSON.parse(m.holes) as HoleResult[];
    } catch {
      holes = [];
    }
    const by = (m.forfeitedBy ?? "").trim();
    let conceded: CupSide | null = null;
    if (by) conceded = by === (m.teamAId || m.playerAId) ? "A" : by === (m.teamBId || m.playerBId) ? "B" : null;
    if (flipped) {
      holes = holes.map((h) => (h === "A" ? "B" : h === "B" ? "A" : h));
      if (conceded) conceded = conceded === "A" ? "B" : "A";
    }
    const input = { holes, startHole: m.startHole, conceded, firstHole: firstHoleOfSession.get(m.stageId) ?? 1 };
    const state = cupMatchState(input);
    const count = played.get(m.stageId) ?? { matches: 0, decided: 0 };
    played.set(m.stageId, { matches: count.matches + 1, decided: count.decided + (state.status === "final" ? 1 : 0) });
    if (!announced && !opts.staff) continue;
    if (announced) inputs.push(input);
    const row: CupBoardMatch = {
      id: m.id,
      a: flipped ? sb.names : sa.names,
      b: flipped ? sa.names : sb.names,
      playerIds: [...sa.ids, ...sb.ids],
      aIds: flipped ? sb.ids : sa.ids,
      bIds: flipped ? sa.ids : sb.ids,
      aSideId: flipped ? m.teamBId || m.playerBId : m.teamAId || m.playerAId,
      bSideId: flipped ? m.teamAId || m.playerAId : m.teamBId || m.playerBId,
      sides: sidesOf(m),
      conceded,
      state: settled ? settledMatchState(state) : state,
      cards: (() => {
        const c = cardsByMatch.get(m.id);
        return c ? { a: flipped ? c.B : c.A, b: flipped ? c.A : c.B, holes: c.holes } : null;
      })(),
    };
    bySession.set(m.stageId, [...(bySession.get(m.stageId) ?? []), row]);
  }

  // Points outside the matches — a team net total point — counted with them.
  const outsideRows = await prisma.cupPoint.findMany({
    where: { eventId },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    select: { id: true, label: true, points: true, groupId: true },
  });
  const outside: CupBoardOutsidePoint[] = outsideRows.map((o) => ({
    id: o.id,
    label: o.label,
    points: o.points,
    side: o.groupId === ta.id ? "A" : o.groupId === tb.id ? "B" : null,
  }));
  const liveTally = cupTally(inputs, outside);
  const holder: CupSide | null =
    event.cupHolderGroupId === ta.id ? "A" : event.cupHolderGroupId === tb.id ? "B" : null;
  // Every session lined up AND announced, so "more than half" is half of the
  // real total. A draft lineup can still change, so it is not a total yet.
  const totalKnown = stages.every((s) => published.has(s.id) && (bySession.get(s.id)?.length ?? 0) > 0);
  const settlement = settleCup({
    tally: liveTally,
    typedTarget: event.cupPointsToWin,
    holder,
    totalKnown,
    teams: [ta.name, tb.name],
    sessions: stages.map((s, i) => ({
      name: sessionName(s, i),
      announced: published.has(s.id),
      matches: played.get(s.id)?.matches ?? 0,
      decided: played.get(s.id)?.decided ?? 0,
    })),
    unawarded: outside.filter((o) => o.side === null).map((o) => o.label),
  });
  const tally = settled ? settlement.tally : liveTally;
  // The points to win the board prints; the typed ones when they are more than half of every point in play.
  const target = settled ? settlement.target : cupTargetNow(liveTally, event.cupPointsToWin, totalKnown);
  const keepsAt = cupKeepsAt(target, cupPointsInPlay(tally), settled || totalKnown);
  return {
    ok: true,
    board: {
      teams: [
        { id: ta.id, name: ta.name, captain: ta.captain?.name ?? "" },
        { id: tb.id, name: tb.name, captain: tb.captain?.name ?? "" },
      ],
      sessions: stages.map((s, i) => {
        const kind = sessionKind(s.format);
        return {
          id: s.id,
          name: sessionName(s, i),
          kind,
          sideSize: kind === "Singles" ? 1 : Math.max(1, lookupFormat(s.format.trim())?.sideSize ?? 1),
          published: published.has(s.id),
          matches: bySession.get(s.id) ?? [],
          holes: s.holes,
          nine: s.nine,
          basis: s.scoringBasis,
          keptBy: matchKeptBy({ ...s, type: s.type }) ?? "holes",
        };
      }),
      tally,
      outside,
      // Zero when there is no target yet — see `cupVerdict`'s `totalKnown`.
      target,
      verdict: settled ? settlement.verdict : cupVerdict(liveTally, event.cupPointsToWin, holder, totalKnown),
      keeps: holder && keepsAt !== null ? { by: holder, at: keepsAt } : null,
      settled,
      settlement,
      unplaced,
    },
  };
}

/**
 * A TEAM CUP'S RESULT — the one reader of who won a cup, its score and who
 * played for whom (see `CupResult`). /reports, the honours board and the season
 * table all ask this; none of them may ask the round-robin standings about a
 * cup, which hold nothing for one.
 *
 * Read off the ANNOUNCED board — `cupBoard` without `staff` — so a draft lineup
 * is in no result. Null when the tournament is not a cup (no cup sessions, or
 * not two teams), so a caller can fall through to its ordinary board.
 */
export async function cupResult(eventId: string): Promise<CupResult | null> {
  const r = await cupBoard(eventId);
  if (!r.ok) return null;
  const { board } = r;
  const players: [Map<string, string>, Map<string, string>] = [new Map(), new Map()];
  for (const s of board.sessions) {
    for (const m of s.matches) {
      // Once the results are final, a player whose only match was never played has played for nobody.
      if (board.settled && !settledMatchWasPlayed(m.state)) continue;
      m.aIds.forEach((id, i) => players[0].set(id, m.a[i] ?? ""));
      m.bIds.forEach((id, i) => players[1].set(id, m.b[i] ?? ""));
    }
  }
  const list = (m: Map<string, string>) => [...m].map(([id, name]) => ({ id, name }));
  const holderId = (
    await prisma.event.findUnique({ where: { id: eventId }, select: { cupHolderGroupId: true } })
  )?.cupHolderGroupId;
  const holder: CupSide | null =
    holderId === board.teams[0].id ? "A" : holderId === board.teams[1].id ? "B" : null;
  return cupResultOf({
    teams: [
      { id: board.teams[0].id, name: board.teams[0].name, players: list(players[0]) },
      { id: board.teams[1].id, name: board.teams[1].name, players: list(players[1]) },
    ],
    tally: board.tally,
    verdict: board.verdict,
    holder,
    settlement: board.settled ? board.settlement : null,
  });
}

/**
 * EACH BALL'S GROSS AND NET, per match, for the sessions kept on stroke cards.
 *
 * Read from the rows the cards are saved in — `MatchScorecard` for a singles
 * match (slot A and B are its two player columns), `TeamScorecard` for a pair
 * (one card per partner, or the side's one card where the side plays one ball
 * — `oneCardPerSide`). Keyed by the STORED side, A and B, so the caller flips
 * them with the rest of the row.
 *
 * Net goes through the handicaps the round is scored with: a player's playing
 * handicap in the match (`matchHandicapFor`, which falls through to the round),
 * a side's playing handicap (`teamsForStage`), each allocated over the round's
 * own card (`strokeCourseFor`). The event state is loaded only when a session
 * kept on cards has a card in it, so a tapped cup's board costs nothing more.
 */
async function cardLinesFor(
  eventId: string,
  stages: Array<{
    id: string;
    type: string;
    format: string;
    holes: number;
    scoreInput: string;
    matchKeptBy: string;
    scoringBasis: string;
    handicapAllowance: number;
    allowanceWeights: number[];
  }>,
  matches: Array<{ id: string; stageId: string; playerAId: string; playerBId: string; teamAId: string; teamBId: string; teeId: string | null; courseId: string | null; nine: string; courseKept: boolean }>,
  sideById: Map<string, { id: string; members: Array<{ playerId: string; player: { name: string } }> }>,
  playerById: Map<string, { id: string; name: string }>,
): Promise<Map<string, { A: CardLine[]; B: CardLine[]; holes: number }>> {
  const out = new Map<string, { A: CardLine[]; B: CardLine[]; holes: number }>();
  const onCards = stages.filter((s) => matchKeptBy({ ...s, type: s.type }) === "cards");
  if (onCards.length === 0) return out;
  const cardStageIds = new Set(onCards.map((s) => s.id));
  const cardMatches = matches.filter((m) => cardStageIds.has(m.stageId));
  if (cardMatches.length === 0) return out;
  const matchIds = cardMatches.map((m) => m.id);
  const [singles, sides] = await Promise.all([
    prisma.matchScorecard.findMany({ where: { matchId: { in: matchIds } }, select: { matchId: true, slot: true, strokes: true } }),
    prisma.teamScorecard.findMany({
      where: { stageId: { in: [...cardStageIds] }, matchId: { in: matchIds } },
      select: { matchId: true, teamId: true, playerId: true, strokes: true },
    }),
  ]);
  if (singles.length === 0 && sides.length === 0) return out;

  const parse = (raw: string): (number | null)[] => {
    try {
      const v = JSON.parse(raw) as unknown;
      return Array.isArray(v) ? v.map((x) => (typeof x === "number" ? x : null)) : [];
    } catch {
      return [];
    }
  };
  const state = await loadEventState(eventId);
  if (!state) return out;
  const stageById = new Map(onCards.map((s) => [s.id, s]));
  // A match at its own course or on its own nine takes its strokes on THAT card, as its result does (`matchPlayCard`).
  const ownCard = cardMatches.filter((m) => m.courseId || cleanNine(m.nine) !== "full");
  const venueIds = ownCard.flatMap((m) => [m.courseId, state.stages.find((s) => s.id === m.stageId)?.courseId]).filter((id): id is string => !!id);
  const venues = new Map((venueIds.length ? await prisma.course.findMany({ where: { id: { in: venueIds }, ...playedOnBy(eventId) } }) : []).map((c) => [c.id, c]));
  const indexFor = (m: (typeof cardMatches)[number]): number[] => {
    if (!ownCard.includes(m)) return state.strokeCourseFor(m.stageId).holeDifficulty;
    const round = state.stages.find((s) => s.id === m.stageId);
    return matchPlayCard({ match: venues.get(m.courseId ?? "") ?? null, round: venues.get(round?.courseId ?? "") ?? null }, m, round, state.event).strokeIndex;
  };
  // A side's playing handicap IN EACH MATCH, per session that plays one ball a
  // side: off the tees that match was played from, as a singles line is
  // (`matchHandicapFor`) and as the stored result is (8 Dec 2026).
  const sidePlaying = new Map<string, number>();
  for (const s of onCards) {
    if (!oneCardPerSide(s.format, s.scoreInput, s.scoringBasis)) continue;
    const inSession = cardMatches.filter((m) => m.stageId === s.id);
    const sidesOf = await teamsByMatch(eventId, s.id, s.format, s.handicapAllowance, holesPlayed(s.holes), s.allowanceWeights, inSession);
    for (const m of inSession) for (const t of sidesOf(m.id).values()) sidePlaying.set(`${m.id}:${t.id}`, t.playingHandicap);
  }

  for (const m of cardMatches) {
    const s = stageById.get(m.stageId)!;
    const holeCount = holesPlayed(s.holes);
    const index = indexFor(m);
    const line = (name: string, raw: string, playing: number) =>
      cardLine({ name, strokes: parse(raw), playing, strokeIndex: index, holeCount });
    const lines = { A: [] as CardLine[], B: [] as CardLine[], holes: holeCount };
    if (m.playerAId && m.playerBId) {
      for (const slot of ["A", "B"] as const) {
        const pid = slot === "A" ? m.playerAId : m.playerBId;
        const row = singles.find((c) => c.matchId === m.id && c.slot === slot);
        const l = row ? line(playerById.get(pid)?.name ?? "", row.strokes, state.matchHandicapFor(pid, m.id)) : null;
        if (l) lines[slot].push(l);
      }
    } else {
      const oneBall = oneCardPerSide(s.format, s.scoreInput, s.scoringBasis);
      for (const slot of ["A", "B"] as const) {
        const side = sideById.get(slot === "A" ? m.teamAId : m.teamBId);
        if (!side) continue;
        if (oneBall) {
          const row = sides.find((c) => c.matchId === m.id && c.teamId === side.id && c.playerId === "");
          const l = row
            ? line(side.members.map((x) => x.player.name).join(" & "), row.strokes, sidePlaying.get(`${m.id}:${side.id}`) ?? 0)
            : null;
          if (l) lines[slot].push(l);
          continue;
        }
        for (const member of side.members) {
          const row = sides.find((c) => c.matchId === m.id && c.teamId === side.id && c.playerId === member.playerId);
          const l = row ? line(member.player.name, row.strokes, state.matchHandicapFor(member.playerId, m.id)) : null;
          if (l) lines[slot].push(l);
        }
      }
    }
    if (lines.A.length || lines.B.length) out.set(m.id, lines);
  }
  return out;
}
