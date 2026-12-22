import { allocationHoles } from "../domain/stroke";
import { playedOnBy } from "./courses";
import "server-only";
import { prisma } from "../db";
import { playSkins, skinsRoundClosed, type SkinsOutcome } from "../domain/skins";
import { nassauWithEndings, type NassauOutcome } from "../domain/nassau";
import { modifiedStablefordForHole, holeStrokesReceived, blankHolePoints, pickedUpPoints } from "../domain/stroke";
import { storedPickUpMarks } from "../domain/pick-up-mark";
import { readResultOnly } from "../domain/result-only";
import { sideThatConceded } from "../domain/match";
import { completedBefore, SIDE_GAME_RULES_FROM } from "../domain/rule-dates";
import { matchStartsFor } from "./match-start";
import type { HoleResult } from "../domain/types";
import { holesPlayed } from "../domain/handicap";
import { countbackCompare } from "../domain/stroke-countback";
import { placesOnCountback } from "../domain/round-competition";
import { boardRulesFor } from "../domain/board-rules";
import { strokeHandicapResolver, type EventState, type StrokeStanding } from "./tournament";
import { roundHandicapRows } from "./round-handicap";
import { sideNamesOf } from "./side-names";
import { roundCourseHandicaps, flightTeeByPlayer, EVENT_CARD, FIELD_PLAYER, TEE_CARD } from "./handicaps";
import { cardsOnBoard, onBoard } from "../domain/board-hold";

/**
 * Standings for the formats that read an ordinary card a different way.
 *
 * Skins, Nassau and modified Stableford add no new way of *recording* a round —
 * a skins game is a stroke card, a Nassau is a match card. What they change is
 * how the result is read, so these all load what is already there rather than
 * needing their own storage.
 */

const parse = (s: string): (number | null)[] => {
  try {
    return JSON.parse(s) as (number | null)[];
  } catch {
    return [];
  }
};

/**
 * What each player actually plays off in this round.
 *
 * These two boards handed `Player.handicap` straight to the allocator. That is
 * a Handicap INDEX — a portable number that means nothing until it is put
 * against a set of tees — and `domain/handicap.ts` opens by saying that using
 * one where the other belongs "is the single most common way an otherwise
 * correct scoring engine produces wrong results".
 *
 * Four things were missing, and they compound:
 *
 *   - the tee conversion. A 12.4 index off a slope-140 course is a Course
 *     Handicap of 16, not 12;
 *   - the round's allowance. Modified Stableford carries 95%, which this board
 *     never applied;
 *   - the nine-hole conversion;
 *   - the committee's override, and the handicap frozen when the round's first
 *     card came in — neither was read at all.
 *
 * It mattered most on skins, where the settlement screen (`skinsPotFor`) had
 * already been taught the conversion: the public board and the money the club
 * actually paid named different skin winners for the same round, because skins
 * are won outright and one differing stroke flips a hole and carries onward.
 *
 * Deliberately the SAME `strokeHandicapResolver` the stroke board, the team
 * engines and the weekly view use, rather than a fifth copy of the rule — its
 * own comment warns that this is how "one screen prices a card off an index
 * and another off a Course Handicap".
 */
async function playingHandicapFor(
  eventId: string,
  stageId: string,
): Promise<(playerId: string) => number> {
  const [players, stage, tees, roundRows] = await Promise.all([
    prisma.player.findMany({
      where: { eventId, status: "confirmed" },
      select: FIELD_PLAYER,
    }),
    prisma.stage.findUnique({ where: { id: stageId } }),
    // This club's tees only — the same scoping `roundHandicapsFor` uses, and
    // for the same reason: an unscoped read lets a player's teeId resolve to
    // another organization's rating and silently changes what they play off.
    prisma.tee.findMany({
      where: { course: playedOnBy(eventId) },
      include: TEE_CARD,
      orderBy: [{ position: "asc" }],
    }),
    roundHandicapRows(eventId, stageId),
  ]);

  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: { defaultTeeId: true, teePolicy: true, ...EVENT_CARD },
  });
  // Under the `flight` policy this is what a player actually plays off, and
  // these boards were reading the round's default set for the whole field.
  const flightTee = await flightTeeByPlayer(eventId);
  const idx = players.map((p) => ({
    id: p.id,
    handicap: p.handicap,
    handicapType: p.handicapType,
    teeId: p.teeId,
    gender: p.gender,
  }));
  const forRound = (holes: number) =>
    roundCourseHandicaps({ tees, players: idx, field: idx, flightTeeOf: flightTee, stage, event, holes });
  const courseHcp18 = forRound(18);
  const courseHcp9 = forRound(9);

  // With no rated tees on file the maps hold the raw indexes, which is exactly
  // how this behaved before ratings existed — the fix must not make a club
  // that has never entered a slope worse off.
  const resolve = strokeHandicapResolver({
    stageById: new Map(stage ? [[stage.id, stage]] : []),
    /**
     * THIS ROUND'S OWN MAP, through the argument the resolver was given for
     * exactly this and that this caller was not passing.
     *
     * `courseHcp9`/`courseHcp18` are the resolver's EVENT-WIDE fallback — its
     * own comment says so in those words — and without a per-stage entry every
     * league night was priced off whichever set the tournament had configured.
     * The two boards this feeds then disagreed with the stroke board beside
     * them on a rotating-venue league, which is the one kind of competition
     * where this arises every week rather than once a season.
     *
     * The pair below STAYS: `resolve` is called with a `stageId` that may not
     * be in `stageById` at all, and then the event-wide answer is the honest
     * one rather than a guess at which round was meant.
     */
    ...(stage ? { courseHcpByStage: new Map([[stage.id, forRound(holesPlayed(stage.holes))]]) } : {}),
    courseHcp9,
    courseHcp18,
    fallback: courseHcp18,
    roundHandicapFor: (playerId) => roundRows.get(playerId) ?? null,
  });

  return (playerId) => resolve(playerId, stageId);
}

export interface SkinsBoard {
  outcome: SkinsOutcome;
  nameById: Record<string, string>;
}

export async function skinsBoard(
  eventId: string,
  stageId: string,
  holeCount: number,
  net: boolean,
  strokeIndex: number[],
): Promise<SkinsBoard> {
  const [cards, players, playsOff, stageRow, eventRow] = await Promise.all([
    prisma.scorecard.findMany({ where: { eventId, stageId } }),
    prisma.player.findMany({
      where: { eventId, status: "confirmed" },
      select: { id: true, name: true, handicap: true },
    }),
    playingHandicapFor(eventId, stageId),
    prisma.stage.findUnique({ where: { id: stageId }, select: { closedAt: true } }),
    prisma.event.findUnique({ where: { id: eventId }, select: { status: true } }),
  ]);
  // A closed round reads a blank as no score, exactly as the pot does: one helper (`skinsRoundClosed`).
  const settled = !!stageRow && !!eventRow && skinsRoundClosed(stageRow, eventRow);
  // A card held in dispute scores nothing here (`cardsOnBoard`, domain/board-hold.ts).
  const byPlayer = new Map(cardsOnBoard(cards).map((c) => [c.playerId, parse(c.strokes)]));
  // Only players who have returned something take part — including everyone
  // would make every hole "fewer than two scores" and score nothing at all.
  const entrants = players
    .filter((p) => (byPlayer.get(p.id) ?? []).some((s) => s != null))
    .map((p) => ({
      playerId: p.id,
      // The same Playing Handicap the skins POT charges against. These two
      // used to disagree by four strokes at slope 140, and skins are won
      // outright — so one differing stroke flips a hole and carries onward,
      // and the board named a different winner from the settlement.
      strokes: byPlayer.get(p.id) ?? [],
      courseHandicap: playsOff(p.id),
    }));

  return {
    outcome: playSkins(entrants, holeCount, { net, strokeIndex, settled }),
    nameById: Object.fromEntries(players.map((p) => [p.id, p.name])),
  };
}

export interface NassauMatchRow {
  matchId: string;
  aName: string;
  bName: string;
  /** The two players, so a player's own match can offer "Add the nines". */
  playerIds?: [string, string];
  /** The tournament is completed: a nine nobody gave is "Not given", and nothing offers to add it. */
  completed: boolean;
  outcome: NassauOutcome;
}

export async function nassauBoard(eventId: string, stageId: string): Promise<NassauMatchRow[]> {
  const [matches, players, startOf, stage, event] = await Promise.all([
    prisma.match.findMany({ where: { eventId, stageId }, orderBy: { round: "asc" } }),
    prisma.player.findMany({ where: { eventId }, select: { id: true, name: true } }),
    matchStartsFor(eventId),
    prisma.stage.findUnique({ where: { id: stageId }, select: { closedAt: true } }),
    prisma.event.findUnique({ where: { id: eventId }, select: { status: true, completedAt: true } }),
  ]);
  // As the money reads it: a concession loses what was undecided, a nine walked in is halved once the round is closed.
  const corrected = !!event && !completedBefore(event, SIDE_GAME_RULES_FROM);
  const roundClosed = corrected && !!stage && skinsRoundClosed(stage, event);
  const nameById = new Map(players.map((p) => [p.id, p.name]));
  // A four-ball or foursomes match is kept for its SIDES and names no player.
  const sideById = await sideNamesOf(eventId, matches.flatMap((m) => [m.teamAId, m.teamBId]));
  const named = (playerId: string, teamId: string) =>
    nameById.get(playerId) ?? sideById.get(teamId) ?? "—";

  return matches.map((m) => ({
    matchId: m.id,
    aName: named(m.playerAId, m.teamAId),
    bName: named(m.playerBId, m.teamBId),
    playerIds: [m.playerAId, m.playerBId] as [string, string],
    completed: event?.status === "completed",
    // A match in dispute is held, as on every board (`onBoard`), and read from the hole its group went off. A Final
    // result's nines are the ones given, or they wait (QS2).
    outcome: nassauWithEndings(parse(onBoard(m).holes) as HoleResult[], startOf(onBoard(m)).startHole, readResultOnly(onBoard(m)), {
      concededBy: corrected ? sideThatConceded(onBoard(m)) : null,
      roundClosed,
    }),
  }));
}

export interface ModStablefordRow {
  playerId: string;
  name: string;
  handicap: number;
  handicapType?: string | null;
  /** ghin | manual | none — see indexLabel. */
  handicapSource?: string | null;
  points: number;
  played: number;
  gross: number;
  /**
   * THE PLACE, decided here and printed as it is: level on points AND on
   * countback (last nine, six, three, then the last hole, on the card's own
   * modified points) shares it. Null for a card with nothing on it. The tie
   * used to go to the lower GROSS — the low handicapper every time — while
   * the readers shared the place on points; the boards print the countback
   * place (Ajay's ruling of 2026-09-26). `a-points-board-is-placed-by-countback.audit.test.ts`.
   */
  place: number | null;
  /** Their score at the cut, on a row placed behind a final scored another way (`StrokeStanding.cutScore`). */
  cutScore?: string;
}

export async function modifiedStablefordBoard(
  eventId: string,
  stageId: string,
  pars: number[],
  strokeIndex: number[],
): Promise<ModStablefordRow[]> {
  const [cards, players, playsOff, stageRow, event] = await Promise.all([
    prisma.scorecard.findMany({ where: { eventId, stageId } }),
    prisma.player.findMany({
      where: { eventId, status: "confirmed" },
      select: { id: true, name: true, handicap: true, handicapType: true, handicapSource: true },
      orderBy: { seed: "asc" },
    }),
    playingHandicapFor(eventId, stageId),
    prisma.stage.findUnique({ where: { id: stageId }, select: { closedAt: true } }),
    prisma.event.findUnique({ where: { id: eventId }, select: { status: true, completedAt: true } }),
  ]);
  // A closed round: no more holes are coming, so a blank is a hole not holed out (`blankHolePoints`).
  const closed = !!stageRow && !!event && skinsRoundClosed(stageRow, event);
  // A card held in dispute scores nothing here (`cardsOnBoard`, domain/board-hold.ts).
  const byPlayer = new Map(
    cardsOnBoard(cards).map((c) => [c.playerId, { strokes: parse(c.strokes), marks: storedPickUpMarks(c.pickUpMarks, pars.length) }]),
  );

  const rows = players.map((p) => {
    const { strokes, marks } = byPlayer.get(p.id) ?? { strokes: [], marks: [] };
    let points = 0;
    let played = 0;
    let gross = 0;
    // Each hole's points, null where nothing was returned — what a countback reads.
    const holePoints: (number | null)[] = [];
    for (let h = 0; h < pars.length; h += 1) {
      const s = strokes[h];
      holePoints.push(null);
      if (s == null || !Number.isFinite(s)) continue;
      // Playing Handicap, not the Index. On the modified table a stroke is
      // worth up to three points, so the three shots this used to withhold
      // from a 12.4 off slope 140 could swing a card by six and reorder the
      // board.
      const shots = holeStrokesReceived(playsOff(p.id), strokeIndex[h] ?? 18, allocationHoles(strokeIndex.length));
      // A hole picked up is the worst band whatever its figure (Golf Pro, 8 Dec 2026).
      const onHole = marks[h] === true ? pickedUpPoints("modified") : modifiedStablefordForHole(s, pars[h] ?? 0, shots);
      holePoints[h] = onHole;
      points += onHole;
      gross += s;
      played += 1;
    }
    // A blank on a closed round scores the worst band, -3, never the 0 that read as par (Golf Pro, 8 Dec 2026).
    const blank = blankHolePoints("modified", closed, played > 0);
    for (let h = 0; blank !== null && h < pars.length; h += 1) {
      if (holePoints[h] !== null) continue;
      holePoints[h] = blank;
      points += blank;
    }
    return {
      playerId: p.id,
      name: p.name,
      handicap: p.handicap,
      // The source travels with the figure, so the board can tell a claimed
      // scratch handicap from nobody having claimed one at all.
      handicapType: p.handicapType,
      handicapSource: p.handicapSource,
      points,
      played,
      gross,
      holePoints,
    };
  });

  // Highest points wins. Unlike standard Stableford there is no floor at zero,
  // so a score can be negative — which means an unplayed card (0 points) would
  // otherwise outrank someone having a bad day. Unplayed sorts last regardless.
  // Level on points goes to the countback on the card's own points, as the
  // leaderboard breaks a Stableford tie — never to the lower gross.
  type Row = (typeof rows)[number];
  const countback = (a: Row, b: Row) =>
    countbackCompare({ playerId: a.playerId, total: 0, holes: a.holePoints }, { playerId: b.playerId, total: 0, holes: b.holePoints }, pars.length, "points, cards open"); // Modified: the board's own reading (`countbackOnBoard`)
  const sorted = rows.sort((a, b) => {
    if (a.played === 0 !== (b.played === 0)) return a.played === 0 ? 1 : -1;
    return b.points - a.points || a.name.localeCompare(b.name);
  });
  return [
    ...placesOnCountback(
      sorted.filter((r) => r.played > 0),
      (a, b) => a.points === b.points,
      countback,
      event ? boardRulesFor(event) : "corrected",
    ),
    ...sorted.filter((r) => r.played === 0).map((row) => ({ row, place: null })),
  ].map(({ row: { holePoints: _holePoints, ...r }, place }) => ({ ...r, place }));
}

/**
 * THE MODIFIED STABLEFORD TABLE ON THE BOARD: one round's own, or the total of the rounds added together.
 *
 * Every board asked for the board round's table alone, so an event of two rounds opened on whoever won the second while
 * its report and honours named the leader of both (+18 then -1 is 17, and it read second on -1). The total is the state's
 * own (`strokeStandings`), so the board and the report cannot add up two ways.
 *
 * AND SO IS ONE ROUND'S PLACE (13 Dec 2026). Round 1 of two is a leg, so level is level (Rule 3.3a); this table broke the
 * tie on countback under "Round 1" and the report's line said the two were tied. The figures are the round's cards, the
 * places the state's.
 */
export async function modifiedStablefordOn(state: EventState): Promise<ModStablefordRow[]> {
  const stage = state.boardStage;
  if (!stage) return [];
  // Nobody has a place while the final it leads to has still to be won.
  const holds = (s: StrokeStanding) => s.ranked && !state.nobodyIsFirst;
  if (state.tableIs !== "overall" || state.strokeRounds.length < 2) {
    const round = state.strokeRounds.length === 1 ? state.strokeRounds[0] : stage;
    const card = state.strokeCourseFor(round.id);
    const rows = await modifiedStablefordBoard(state.event.id, round.id, card.pars, card.holeDifficulty);
    // …and where a final decided the event, the places are the table's it was read into (`afterTheFinal`).
    if ((state.tableIs === "board" && !state.beforeTheFinal && !state.nobodyIsFirst) || state.strokeUnit !== "modified Stableford points") return rows;
    const at = new Map(state.strokeStandings.map((s, i) => [s.player.id, { i, place: holds(s) ? s.rank : null, cutScore: s.cutScore }]));
    return rows
      .map((r) => ({ ...r, place: at.get(r.playerId)?.place ?? null, cutScore: at.get(r.playerId)?.cutScore }))
      .sort((a, b) => (at.get(a.playerId)?.i ?? rows.length) - (at.get(b.playerId)?.i ?? rows.length));
  }
  return state.strokeStandings.map((s) => ({
    playerId: s.player.id,
    name: s.player.name,
    handicap: s.player.handicap,
    handicapType: s.player.handicapType,
    handicapSource: s.player.handicapSource,
    points: s.points,
    played: s.thru,
    gross: s.gross,
    place: holds(s) ? s.rank : null,
    cutScore: s.cutScore,
  }));
}
