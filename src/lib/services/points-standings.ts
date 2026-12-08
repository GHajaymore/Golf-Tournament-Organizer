import { allocationHoles } from "../domain/stroke";
import { playedOnBy } from "./courses";
import "server-only";
import { prisma } from "../db";
import { playSkins, skinsRoundClosed, type SkinsOutcome } from "../domain/skins";
import { playNassau, type NassauOutcome } from "../domain/nassau";
import { modifiedStablefordForHole, holeStrokesReceived, blankHolePoints } from "../domain/stroke";
import type { HoleResult } from "../domain/types";
import { holesPlayed } from "../domain/handicap";
import { countbackCompare } from "../domain/stroke-countback";
import { strokeHandicapResolver } from "./tournament";
import { roundHandicapRows } from "./round-handicap";
import { roundCourseHandicaps, flightTeeByPlayer, FIELD_PLAYER, TEE_CARD } from "./handicaps";
import { cardsOnBoard, onBoard } from "../domain/board-hold";
import { aLeaversCardCounts, LEFT_THE_FIELD } from "../domain/left-the-field";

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
    // The field AND those who left it, so a card that still counts after its player left (finished the
    // round, then withdrew: `aLeaversCardCounts`) is priced off their own handicap, as `skinsPotFor`
    // prices it. Never a waitlisted, pending or declined row. The FIELD — whose lowest par sets the
    // strokes for tees of a higher par — stays the confirmed one.
    prisma.player.findMany({
      where: { eventId, status: { in: ["confirmed", ...LEFT_THE_FIELD] } },
      select: { ...FIELD_PLAYER, status: true },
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
    select: { defaultTeeId: true, courseId: true, teePolicy: true },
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
  const field = idx.filter((_, i) => players[i].status === "confirmed");
  const forRound = (holes: number) =>
    roundCourseHandicaps({ tees, players: idx, field, flightTeeOf: flightTee, stage, event, holes });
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
    /**
     * EVERY entry, then THE POT'S CARD RULE (B59 N2): `aLeaversCardCounts`.
     *
     * This read the confirmed field only, so a player who finished the round and
     * then withdrew had their skin on the pot (which counts a returned card) and
     * not on the board — and before the pot learned the rule, a player who walked
     * off at the turn won a skin on the pot and not on the board. One rule asked
     * by both readers, so the board names the winner the money pays.
     *
     * EVERY row, and the rule alone says whose card counts (B59 N3). A
     * waitlisted, pending or declined entry can hold a card (a manual count
     * forced past the field keeps it) and is not in the competition at all —
     * `aLeaversCardCounts` refuses every status but confirmed and a withdrawn
     * player's whole card. This query used to narrow to the field and its
     * leavers itself: a second copy of the rule, which agreed with the board
     * while the pot (reading its paid entrants) still played a waitlisted
     * payer's card. One rule, asked here and in `skinsPotFor`, and nowhere else.
     */
    prisma.player.findMany({
      where: { eventId },
      select: { id: true, name: true, handicap: true, status: true },
    }),
    playingHandicapFor(eventId, stageId),
    prisma.stage.findUnique({ where: { id: stageId }, select: { closedAt: true, holes: true } }),
    prisma.event.findUnique({ where: { id: eventId }, select: { status: true } }),
  ]);
  const roundHoles = holesPlayed(stageRow?.holes);
  // A closed round reads a blank as no score, exactly as the pot does: one helper (`skinsRoundClosed`).
  const settled = !!stageRow && !!eventRow && skinsRoundClosed(stageRow, eventRow);
  // A card held in dispute scores nothing here (`cardsOnBoard`, domain/board-hold.ts).
  const byPlayer = new Map(cardsOnBoard(cards).map((c) => [c.playerId, parse(c.strokes)]));
  // Only players who have returned something take part — including everyone
  // would make every hole "fewer than two scores" and score nothing at all.
  const entrants = players
    .filter((p) => aLeaversCardCounts(p.status, byPlayer.get(p.id) ?? [], roundHoles))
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
  outcome: NassauOutcome;
}

export async function nassauBoard(eventId: string, stageId: string): Promise<NassauMatchRow[]> {
  const [matches, players] = await Promise.all([
    prisma.match.findMany({ where: { eventId, stageId }, orderBy: { round: "asc" } }),
    prisma.player.findMany({ where: { eventId }, select: { id: true, name: true } }),
  ]);
  const nameById = new Map(players.map((p) => [p.id, p.name]));

  return matches.map((m) => ({
    matchId: m.id,
    aName: nameById.get(m.playerAId) ?? "—",
    bName: nameById.get(m.playerBId) ?? "—",
    // A match in dispute is held, as on every board (`onBoard`).
    outcome: playNassau(parse(onBoard(m).holes) as HoleResult[]),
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
}

export async function modifiedStablefordBoard(
  eventId: string,
  stageId: string,
  pars: number[],
  strokeIndex: number[],
): Promise<ModStablefordRow[]> {
  const [cards, players, playsOff, stageRow, eventRow] = await Promise.all([
    prisma.scorecard.findMany({ where: { eventId, stageId } }),
    prisma.player.findMany({
      where: { eventId, status: "confirmed" },
      select: { id: true, name: true, handicap: true, handicapType: true, handicapSource: true },
      orderBy: { seed: "asc" },
    }),
    playingHandicapFor(eventId, stageId),
    prisma.stage.findUnique({ where: { id: stageId }, select: { closedAt: true } }),
    prisma.event.findUnique({ where: { id: eventId }, select: { status: true } }),
  ]);
  // A closed round: no more holes are coming, so a blank is a hole not holed out (`blankHolePoints`).
  const closed = !!stageRow && !!eventRow && skinsRoundClosed(stageRow, eventRow);
  // A card held in dispute scores nothing here (`cardsOnBoard`, domain/board-hold.ts).
  const byPlayer = new Map(cardsOnBoard(cards).map((c) => [c.playerId, parse(c.strokes)]));

  const rows = players.map((p) => {
    const strokes = byPlayer.get(p.id) ?? [];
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
      const onHole = modifiedStablefordForHole(s, pars[h] ?? 0, shots);
      holePoints[h] = onHole;
      points += onHole;
      gross += s;
      played += 1;
    }
    // A blank on a closed round scores the worst band, -3, never the 0 that read as par (Golf Pro, 8 Dec 2026).
    const blank = blankHolePoints("modified", closed, played > 0);
    if (blank !== null) {
      for (let h = 0; h < pars.length; h += 1) {
        if (holePoints[h] !== null) continue;
        holePoints[h] = blank;
        points += blank;
      }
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
    countbackCompare({ playerId: a.playerId, total: 0, holes: a.holePoints }, { playerId: b.playerId, total: 0, holes: b.holePoints }, pars.length, true);
  const sorted = rows.sort((a, b) => {
    if (a.played === 0 !== (b.played === 0)) return a.played === 0 ? 1 : -1;
    return b.points - a.points || countback(a, b) || a.name.localeCompare(b.name);
  });
  const places: (number | null)[] = [];
  sorted.forEach((r, i) => {
    if (r.played === 0) return places.push(null);
    const prev = i > 0 ? sorted[i - 1] : null;
    const level = prev !== null && prev.played > 0 && prev.points === r.points && countback(prev, r) === 0;
    places.push(level ? places[i - 1] : i + 1);
  });
  return sorted.map(({ holePoints: _holePoints, ...r }, i) => ({ ...r, place: places[i] }));
}
