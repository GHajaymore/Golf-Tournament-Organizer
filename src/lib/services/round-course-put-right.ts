import "server-only";
import { createHash } from "node:crypto";
import type { Match, Prisma } from "@prisma/client";
import { prisma } from "../db";
import { isWholeCard } from "../courses";
import { roundListPricing, playingHandicapPartsInRound } from "../round-allowance";
import { findFormat } from "../formats";
import { filedOnMatches, isKnockoutRound } from "../stage-types";
import { cutsMadeAfter } from "../domain/cut-ready";
import { flightDecidesTheTee, isRatedSet } from "../domain/handicap";
import { exactHandicapToFreeze, handicapToFreeze, indexToFreeze } from "../domain/round-handicap";
import {
  MATCH_WORKED_AGAIN,
  ROUND_COURSE_CHOSEN,
  TEES_NOT_CHOSEN,
  archivedRefusal,
  closedRefusal,
  completedRefusal,
  courseChosenCause,
  courseChosenWords,
  courseNotReadyRefusal,
  courseQuestion,
  disputeEnded,
  matchLeft,
  matchWorkedAgainDetail,
  otherRoundClosedRefusal,
  otherRoundsSideGamesRefusal,
  roundCourseChosenDetail,
  standingOf,
  type CourseQuestion,
  type MatchLeft,
  type Standing,
} from "../domain/course-put-right";
import { DERIVED_LABEL, type DerivedKind } from "../domain/derived-games";
import { potAudience } from "../domain/pot-audience";
import { isPotEntryMode, potMembership, type PotDecision, type PotEntryMode } from "../domain/pot-entry";
import { isSkinsScope, skinsGameLabel } from "../domain/skins-pot";
import { playedOnBy } from "./courses";
import { actorName, takeBackAwardsWith } from "./confirm-again";
import { courseStillToChoose, otherRoundsGivenACard, type RoundToPutRight } from "./course-not-chosen";
import { FIELD_PLAYER, TEE_CARD, flightTeeByPlayer, roundCourseHandicaps } from "./handicaps";
import { holesOf, matchAtTheChosenCourse, workAgainIfItsCardsMoved, type MatchAtTheChosenCourse } from "./match-from-cards";
import { matchStartsFor } from "./match-start";
import { EVENT_BUSY_REFUSAL } from "./round-cards";
import { roundHandicapRows, type RoundHandicapRows } from "./round-handicap";
import { venueAsked, writeRoundVenue } from "./round-venue";
import { SOMETHING_TO_PLAY_FOR, type LockDb } from "./tournament-facts";
import { completionLockFor, refuseIfCompleted } from "./tournament-status";

/**
 * PUT RIGHT A ROUND THAT WAS SCORED WITH NO COURSE (piece 2 of the course design; the golf ruling of 19 Dec 2026).
 *
 * Its players were given their bare index: 21 strokes for a 20.6 that is 22 off White at 70.1 / 125 on a par 71, and 25 at another
 * course. Whoever runs the tournament chooses the course and the tees it was played from, and the strokes are worked out then, from
 * the index each player STARTED THE ROUND ON, never today's. Scores are not touched; what stands on the strokes follows them.
 *
 * ONE PLAN, MADE TWICE. The first press reads and writes nothing: it answers with the question. The second makes the plan again and
 * writes it only if it is the one the question described (`seen`). A card that landed, or a round closed in between, asks again.
 * Under the event's lock every row is written over the value the plan read and no other, so a save in between ends the whole press.
 *
 * ONLY FOR A ROUND NOBODY HAS CHOSEN A COURSE FOR (`courseStillToChoose`). One that only reads the course another round was given is
 * still one of these, and any course of the club may be chosen for it. One whose course was chosen, or whose strokes were worked out
 * at a course, is refused: its way is to clear the round's scores.
 */

const ROUND = {
  id: true, courseId: true, teeId: true, nine: true, holes: true, type: true, format: true, position: true, scoringBasis: true, handicapAllowance: true,
  event: { select: { status: true, completedAt: true, courseId: true, customPars: true, customStrokeIndex: true, defaultTeeId: true, teePolicy: true } },
} as const;

/** One player's frozen row as it is and as it will be. */
interface Figure {
  id: string;
  playerId: string;
  was: number;
  data: { frozen: number; frozenExact: number | null; frozenParStrokes: number; frozenPar: number; frozenIndex: number | null };
  /** Whether anything scored off it can come out differently: the figure, what an allowance is taken of, or the strokes for par. */
  moves: boolean;
}
interface MatchMove {
  match: Match;
  at: MatchAtTheChosenCourse;
  was: Standing;
  now: Standing;
  /** What is left to do on it once this is written. */
  left: MatchLeft;
  /** Its dispute goes with its result. */
  ended: boolean;
  /** The two sides as the record carries them: a player's id, or a side's joined. */
  a: string;
  b: string;
}

interface Plan {
  round: RoundToPutRight;
  course: { id: string; name: string };
  tees: { id: string; name: string } | null;
  figures: Figure[];
  /** How many players' figures the round had frozen, or null where they are kept as they are. One more under the lock asks again. */
  frozen: number | null;
  strokes: { playerId: string; name: string; was: number; now: number }[];
  /** Every match of the round that holds cards, moved or not: each is asked again for a card that landed. */
  matches: { id: string; cards: string }[];
  moved: MatchMove[];
  /** Matches that follow the round, or that only kept a course: their venue columns are cleared so they read what the round holds. */
  follow: { bare: string[]; kept: string[] };
  /** Whether a figure or a result moves, in this round or another: only then can a prize have been given on something that has changed. */
  changes: boolean;
  question: CourseQuestion;
  seen: string;
}

type Refused = { ok: false; error: string };
const no = (error: string): Refused => ({ ok: false, error });

/** The side games worked off a course's card: par says what is a birdie, and the stroke index which holes a player has a stroke on. */
const WORKED_OFF_THE_CARD = ["birdies", "eagles", "low-net"] as const satisfies readonly DerivedKind[];

/**
 * The games whose money moves with the card in each of these rounds, the club's and each group's, by the names the money screens give
 * them: one of those kinds, or net skins. The rest (low gross, twos, gross skins, and the bets on a match, read off its stored holes)
 * pay the same at any course. So does a game with nothing to play for or nobody in it, which is left out; who has only asked is in.
 */
async function gamesOffTheCard(db: LockDb, eventId: string, stageIds: string[]): Promise<Map<string, string[]>> {
  const found = new Map<string, string[]>();
  if (stageIds.length === 0) return found;
  const where = { eventId, stageId: { in: stageIds }, ...SOMETHING_TO_PLAY_FOR };
  const orderBy = { createdAt: "asc" } as const;
  const stages = await db.stage.findMany({ where: { eventId, id: { in: stageIds } }, select: { id: true, holes: true, teeSheet: true } });
  const players = await db.player.findMany({ where: { eventId }, select: { id: true, status: true } });
  const everybody = players.map((p) => p.id);
  const field = players.filter((p) => p.status === "confirmed").map((p) => p.id);
  const add = (game: { stageId: string; groupKey: string }, label: string, mode: PotEntryMode, decisions: readonly PotDecision[]) => {
    const audience = potAudience(game.groupKey, stages.find((s) => s.id === game.stageId)?.teeSheet ?? "", field);
    const { entrants, pending } = potMembership(mode, audience, decisions, everybody);
    if (entrants.length + pending.length === 0) return;
    found.set(game.stageId, [...(found.get(game.stageId) ?? []), game.groupKey ? `${game.groupKey} — ${label}` : label]);
  };
  for (const kind of WORKED_OFF_THE_CARD) {
    const games = await db.sideGame.findMany({
      where: { ...where, kind },
      orderBy,
      select: { stageId: true, groupKey: true, entryMode: true, entrants: { select: { playerId: true, confirmed: true, excluded: true } } },
    });
    for (const g of games) add(g, DERIVED_LABEL[kind], isPotEntryMode(g.entryMode) ? g.entryMode : "opt-in", g.entrants);
  }
  const netSkins = await db.skinsPot.findMany({
    where: { ...where, net: true },
    orderBy,
    select: { stageId: true, groupKey: true, scope: true, entrants: { select: { playerId: true, confirmed: true } } },
  });
  for (const pot of netSkins) {
    const label = skinsGameLabel(true, isSkinsScope(pot.scope) ? pot.scope : "full", stages.find((s) => s.id === pot.stageId)?.holes ?? 18);
    add(pot, label, "opt-in", pot.entrants.map((e) => ({ ...e, excluded: false })));
  }
  return found;
}

/**
 * WHAT STANDS IN THE WAY, in the order it has to be undone: the archive, the completed tournament, the closed round (a cut made out
 * of it is made by closing it, and undone by opening it), then any OTHER closed round this press would move. Null where the course can
 * be chosen. Asked by the screen, by the question and again under the lock.
 */
async function inTheWay(eventId: string, stageId: string, round: string, db?: LockDb): Promise<string | null> {
  const on: LockDb = db ?? prisma;
  const event = await on.event.findUnique({ where: { id: eventId }, select: { archivedAt: true } });
  if (event?.archivedAt) return archivedRefusal(round);
  const completed = db ? await refuseIfCompleted(eventId, "rounds", "choose its course", db) : await completionLockFor(eventId, "rounds");
  if (completed) return completedRefusal(round);
  const stages = await on.stage.findMany({
    where: { eventId },
    select: { id: true, position: true, type: true, format: true, cutEnabled: true, cutMadeAt: true, closedAt: true },
  });
  const cut = cutsMadeAfter(stages);
  const closed = new Set(stages.filter((s) => s.closedAt !== null || cut.has(s.id)).map((s) => s.id));
  if (closed.has(stageId)) return closedRefusal(round);
  const others = (await otherRoundsGivenACard(eventId, stageId, on)).filter((r) => closed.has(r.stageId));
  // Gross match play keeps its results whatever the card, but not the money of a game worked off it: settled money follows its round,
  // and a closed round changes only once it is opened (the golf ruling of 19 Dec 2026, row 5).
  const paid = await gamesOffTheCard(on, eventId, others.filter((r) => !r.toPutRight).map((r) => r.stageId));
  const moved = others.find((r) => r.toPutRight || paid.has(r.stageId));
  if (!moved) return null;
  return moved.toPutRight ? otherRoundClosedRefusal(moved.round, round) : otherRoundsSideGamesRefusal(moved.round, round, paid.get(moved.stageId) ?? []);
}

/**
 * THE TEES TODAY'S FLIGHT GIVES A PLAYER in a round already played, by name; null where his flight does not decide them. Nothing on the
 * round says which flight he was in then, so the question names the tees and whoever knows can say no (the golf ruling of 20 Dec 2026).
 * The one place that says whose tees were not kept: a round that keeps them is narrowed here.
 */
function teesOffTodaysFlight(
  policy: string,
  player: { teeId: string | null },
  flightTeeId: string | null,
  here: ReadonlyMap<string, { name: string }>,
): string | null {
  if (!flightTeeId || !flightDecidesTheTee(policy, player.teeId, flightTeeId, (id) => here.has(id))) return null;
  return here.get(flightTeeId)?.name ?? null;
}

/** Each player who has a figure in this round, with it worked at the course being chosen. A committee's own figure stays as it is. */
async function figuresThere(
  eventId: string,
  stage: Prisma.StageGetPayload<{ select: typeof ROUND }>,
  at: { courseId: string; teeId: string | null },
): Promise<{ figures: Figure[]; frozen: number; strokes: Plan["strokes"]; noIndex: string[]; flightTees: { name: string; tees: string }[]; rows: RoundHandicapRows }> {
  const [stored, players, tees, flightTeeOf, rows] = await Promise.all([
    prisma.roundHandicap.findMany({ where: { eventId, stageId: stage.id, frozen: { not: null }, override: null } }),
    prisma.player.findMany({ where: { eventId }, orderBy: { seed: "asc" }, select: { ...FIELD_PLAYER, name: true, status: true } }),
    prisma.tee.findMany({ where: { course: { OR: [playedOnBy(eventId), { id: at.courseId }] } }, include: TEE_CARD, orderBy: [{ position: "asc" }] }),
    flightTeeByPlayer(eventId),
    roundHandicapRows(eventId, stage.id),
  ]);
  const rowOf = new Map(stored.map((r) => [r.playerId, r]));
  const priced = players.map((p) => {
    const index = rowOf.get(p.id)?.frozenIndex;
    return typeof index === "number" ? { ...p, handicap: index, handicapType: "18" } : p;
  });
  const there = roundCourseHandicaps({
    tees,
    players: priced,
    field: priced.filter((p) => p.status === "confirmed"),
    flightTeeOf,
    stage: { holes: stage.holes, courseId: at.courseId, teeId: at.teeId },
    event: stage.event,
  });

  const pricing = roundListPricing(stage, stage.event);
  const ownBall = findFormat(stage.format).ball !== "single";
  const figures: Figure[] = [];
  const strokes: Plan["strokes"] = [];
  const noIndex: string[] = [];
  const flightTees: { name: string; tees: string }[] = [];
  const here = new Map(tees.filter((t) => t.courseId === at.courseId).map((t) => [t.id, t]));
  const next: RoundHandicapRows = new Map(rows);
  for (const p of priced) {
    const row = rowOf.get(p.id);
    const before = rows.get(p.id);
    if (!row || row.frozen === null || !before) continue;
    if (row.frozenIndex === null) noIndex.push(p.name);
    const set = teesOffTodaysFlight(stage.event.teePolicy, p, flightTeeOf.get(p.id) ?? null, here);
    if (set) flightTees.push({ name: p.name, tees: set });
    const member = { override: null, member: there.get(p.id) ?? p.handicap, memberExact: there.exact(p.id) ?? p.handicap };
    const data = {
      frozen: handicapToFreeze(member),
      frozenExact: exactHandicapToFreeze(member),
      frozenParStrokes: there.parStrokes(p.id),
      frozenPar: there.cardPar(p.id) ?? 0,
      frozenIndex: indexToFreeze(p),
    };
    const after = { ...before, ...data };
    next.set(p.id, after);
    const moves = row.frozen !== data.frozen || row.frozenExact !== data.frozenExact || (row.frozenParStrokes ?? 0) !== data.frozenParStrokes;
    figures.push({ id: row.id, playerId: p.id, was: row.frozen, data, moves });
    // The figure a player was told: what his ball plays off, or his course handicap where a side shares one ball.
    const told = (r: NonNullable<typeof before>) => {
      const parts = playingHandicapPartsInRound(pricing, r, { whole: data.frozen, exact: data.frozenExact ?? data.frozen, parStrokes: 0 });
      return ownBall ? parts.playing : parts.resolved.handicap;
    };
    const [was, now] = [told(before), told(after)];
    if (was !== now) strokes.push({ playerId: p.id, name: p.name, was, now });
  }
  return { figures, frozen: stored.length, strokes, noIndex, flightTees, rows: next };
}

/** A few at a time: a round robin is sixty matches, each read from a dozen tables. */
async function inTurn<T, R>(list: readonly T[], each: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < list.length; i += 5) out.push(...(await Promise.all(list.slice(i, i + 5).map(each))));
  return out;
}

/** Everything choosing this course would do, or why it cannot be chosen. Reads only. */
async function planFor(at: { eventId: string; organizationId: string }, stageId: string, courseId: string, teeId: string | null): Promise<Plan | Refused> {
  const { eventId } = at;
  const stage = await prisma.stage.findFirst({ where: { id: stageId, eventId }, select: ROUND });
  if (!stage) return no("That round isn’t in this tournament.");
  const still = await courseStillToChoose(stageId);
  if (!still) return no("That round isn’t in this tournament.");
  if ("refused" in still) return no(still.refused);
  const round = still.offered;
  const shut = await inTheWay(eventId, stageId, round.round);
  if (shut) return no(shut);

  const course = await prisma.course.findFirst({
    where: { id: courseId, organizationId: at.organizationId },
    select: { id: true, name: true, pars: true, strokeIndex: true, tees: { select: { id: true, name: true, courseRating: true, slopeRating: true } } },
  });
  if (!course) return no("That course isn't in this club's library.");
  const rated = course.tees.filter(isRatedSet);
  if (!isWholeCard(course.pars, course.strokeIndex) || (!round.gross && rated.length === 0)) return no(courseNotReadyRefusal(course.name, round.round, round.gross));
  const tees = rated.find((t) => t.id === teeId) ?? null;
  if (!tees && rated.length > 0) return no(TEES_NOT_CHOSEN);

  const venues = (await prisma.eventCourse.findMany({ where: { eventId }, select: { courseId: true } })).map((v) => v.courseId);
  const later = await prisma.stage.findMany({ where: { eventId, position: { gt: stage.position } }, select: { type: true } });
  const tiePlayed = later.some((s) => isKnockoutRound(s.type)) && (await prisma.bracketWinner.count({ where: { eventId, winnerId: { not: "" } } })) > 0;
  const ofMatches = filedOnMatches(stage.type, stage.format);
  // THE NEXT TIE HAS A RESULT, and these matches sent the two there: they keep their results AND their strokes (ruling, 4b).
  const held = tiePlayed && ofMatches;

  const there = held
    ? { figures: [], frozen: 0, strokes: [], noIndex: [], flightTees: [], rows: new Map() as RoundHandicapRows }
    : await figuresThere(eventId, stage, { courseId, teeId: tees?.id ?? null });
  const rows = ofMatches && !held ? await prisma.match.findMany({ where: { eventId, stageId }, orderBy: [{ round: "asc" }, { id: "asc" }] }) : [];
  const asked = { courseId, teeId: tees?.id ?? null, venues, rows: there.rows };
  const worked = await inTurn(rows, async (match) => ({ match, at: await matchAtTheChosenCourse(eventId, match, asked) }));
  const startOf = await matchStartsFor(eventId);
  const onSide = await sidesOf(eventId, worked.filter((w) => w.at.next).map((w) => w.match));
  const moved: MatchMove[] = worked.flatMap(({ match, at: result }) => {
    if (!result.next) return [];
    const stored = holesOf(match.holes);
    const was = standingOf(stored, startOf(match, stored).startHole);
    const { holes, data } = result.next;
    const { startHole } = startOf({ ...match, holes: "" }, holes);
    const now = standingOf(holes, startHole);
    const ended = disputeEnded(match.scoreStatus, data.scoreStatus);
    const left = matchLeft({ holes, scoreStatus: data.scoreStatus, forfeitedBy: data.forfeitedBy ?? match.forfeitedBy }, startHole, ended);
    return [{ match, at: result, was, now, left, ended, a: onSide(match.teamAId, match.playerAId), b: onSide(match.teamBId, match.playerBId) }];
  });

  const names = new Map((await prisma.player.findMany({ where: { eventId }, select: { id: true, name: true } })).map((p) => [p.id, p.name]));
  const movedToo = await otherRoundsGivenACard(eventId, stageId);
  const question = courseQuestion({
    round: round.round,
    course: course.name,
    tees: tees?.name ?? null,
    gross: round.gross,
    strokes: there.strokes,
    noIndex: there.noIndex,
    flightTees: there.flightTees,
    matches: moved.map((m) => ({ a: namesIn(m.a, names), b: namesIn(m.b, names), was: m.was, now: m.now, left: m.left })),
    knockout: tiePlayed ? (ofMatches ? "matches" : "cards") : null,
    money: await roundsWithSettledGames(eventId, [{ stageId, round: round.round }, ...movedToo]),
    // Each of them keeps its strokes, and is put right by a press of its own.
    others: movedToo.filter((r) => r.toPutRight),
  });
  const linked = (id: string | null) => id !== null && venues.includes(id);
  return {
    round,
    course: { id: course.id, name: course.name },
    tees: tees ? { id: tees.id, name: tees.name } : null,
    figures: there.figures,
    frozen: held ? null : there.frozen,
    strokes: there.strokes,
    matches: worked.flatMap((w) => (w.at.cards === null ? [] : [{ id: w.match.id, cards: w.at.cards }])),
    moved,
    follow: {
      bare: rows.filter((m) => !linked(m.courseId) && (m.courseId !== null || m.teeId !== null || m.courseKept)).map((m) => m.id),
      kept: rows.filter((m) => linked(m.courseId) && m.courseKept).map((m) => m.id),
    },
    changes: moved.length > 0 || there.figures.some((f) => f.moves) || movedToo.some((r) => r.fromCards),
    question,
    seen: digestOf([courseId, tees?.id ?? null, there.figures, moved.map((m) => [m.match.id, m.match.holes, m.match.scoreStatus, m.at.next?.holes]), question]),
  };
}

function digestOf(v: unknown): string {
  return createHash("sha256").update(JSON.stringify(v)).digest("hex");
}

/** A side as the record names it: the player's id, or every partner's, so the names are read when the line is. */
async function sidesOf(eventId: string, matches: readonly Match[]): Promise<(teamId: string, playerId: string) => string> {
  const ids = matches.flatMap((m) => [m.teamAId, m.teamBId]).filter((id) => id !== "");
  const members = ids.length
    ? await prisma.teamMember.findMany({ where: { teamId: { in: ids }, team: { eventId } }, orderBy: { id: "asc" }, select: { teamId: true, playerId: true } })
    : [];
  return (teamId, playerId) => (teamId ? members.filter((m) => m.teamId === teamId).map((m) => m.playerId).join(" & ") : playerId);
}

function namesIn(ids: string, names: ReadonlyMap<string, string>): string {
  return ids.split(" & ").map((id) => names.get(id) ?? "a player").join(" & ");
}

/** Which of these rounds hold a side game, by name, where a payment between two players is on record in this tournament. */
async function roundsWithSettledGames(eventId: string, rounds: readonly { stageId: string; round: string }[]): Promise<string[]> {
  const where = { eventId, stageId: { in: rounds.map((r) => r.stageId) } };
  const [pots, games, paid] = await Promise.all([
    prisma.skinsPot.findMany({ where, select: { stageId: true } }),
    prisma.sideGame.findMany({ where, select: { stageId: true } }),
    prisma.settlement.count({ where: { eventId } }),
  ]);
  if (paid === 0) return [];
  const held = new Set([...pots, ...games].map((g) => g.stageId));
  return rounds.filter((r) => held.has(r.stageId)).map((r) => r.round);
}

export type CourseChosenAnswer =
  | { ok: true; said: string }
  | { ok: false; needsConfirm: true; question: CourseQuestion; seen: string }
  | (Refused & { needsConfirm?: undefined });

/**
 * THE PRESS. With nothing seen it answers with the question and writes nothing. With what was seen it makes the plan again: the same
 * plan is written, any other is asked again.
 *
 * Written as one, under the event's lock, with the prizes given on what moves taken back (`takeBackAwardsWith`). The course first, then
 * each figure and each match over the value the plan read. Who, when, where, and every figure before and after go on the record.
 */
export async function chooseTheCourseItWasPlayedOn(
  at: { eventId: string; organizationId: string },
  stageId: string,
  asked: { courseId: string; teeId: string | null; seen: string | null },
): Promise<CourseChosenAnswer> {
  const { eventId } = at;
  const plan = await planFor(at, stageId, asked.courseId, asked.teeId);
  if ("ok" in plan) return plan;
  if (asked.seen !== plan.seen) return { ok: false, needsConfirm: true, question: plan.question, seen: plan.seen };

  const label = plan.round.round;
  const teeId = plan.tees?.id ?? null;
  const tees = plan.tees?.name ?? null;
  const stage = await prisma.stage.findFirst({ where: { id: stageId, eventId } });
  if (!stage) return no("That round isn’t in this tournament.");
  const venue = await venueAsked(prisma, at, stage, { courseId: plan.course.id, teeId });
  if (!venue.ok) return venue;
  const actor = await actorName();

  const done = await takeBackAwardsWith(eventId, plan.changes ? courseChosenCause(label) : null, async (tx) => {
    const still = await courseStillToChoose(stageId, tx);
    if (!still || "refused" in still) return no(still ? still.refused : EVENT_BUSY_REFUSAL);
    const shut = await inTheWay(eventId, stageId, label, tx);
    if (shut) return no(shut);
    // A player's first card that landed since the plan was made froze a figure the plan does not hold.
    const frozen = { eventId, stageId, frozen: { not: null }, override: null };
    if (plan.frozen !== null && (await tx.roundHandicap.count({ where: frozen })) !== plan.frozen) return no(EVENT_BUSY_REFUSAL);
    const refused = await writeRoundVenue(tx, eventId, stageId, venue);
    if (refused) return refused;
    for (const f of plan.figures) {
      const { count } = await tx.roundHandicap.updateMany({ where: { id: f.id, frozen: f.was, override: null }, data: f.data });
      if (count === 0) return no(EVENT_BUSY_REFUSAL);
    }
    const { bare, kept } = plan.follow;
    if (bare.length) await tx.match.updateMany({ where: { eventId, stageId, id: { in: bare } }, data: { courseId: null, teeId: null, courseKept: false } });
    if (kept.length) await tx.match.updateMany({ where: { eventId, stageId, id: { in: kept } }, data: { courseKept: false } });
    for (const { match, at: result } of plan.moved) {
      const { count } = await tx.match.updateMany({
        where: { id: match.id, eventId, holes: match.holes, scoreStatus: match.scoreStatus, forfeitedBy: match.forfeitedBy },
        data: { ...result.next?.data },
      });
      if (count === 0) return no(EVENT_BUSY_REFUSAL);
    }
    await tx.auditLog.createMany({
      data: [
        ...plan.moved.map((m) => ({ eventId, actor, matchId: m.match.id, action: MATCH_WORKED_AGAIN, detail: matchWorkedAgainDetail(m.a, m.b, m.was, m.now, plan.course.name, tees, m.ended) })),
        { eventId, actor, matchId: stageId, action: ROUND_COURSE_CHOSEN, detail: roundCourseChosenDetail(label, plan.course.name, tees, plan.strokes) },
      ],
    });
  });
  if (!done.ok) return done;
  for (const m of plan.matches) await workAgainIfItsCardsMoved(eventId, m.id, m.cards);
  return { ok: true, said: courseChosenWords(label, plan.course.name, tees, plan.strokes.length) };
}

/** A round to put right, as its screen offers it. Plain facts, so a client screen can hold them. */
export interface CourseToChoose {
  stageId: string;
  round: string;
  /** What is wrong, in a sentence. */
  said: string;
  /** What has to be undone first, or null where the course can be chosen now. */
  blocked: string | null;
  courses: { id: string; name: string; tees: { id: string; name: string }[] }[];
}

/**
 * WHAT CAN BE CHOSEN for every round of this tournament scored with no course (`roundsToPutRight`). All the club's courses, the
 * tournament's own first and none of them picked; one it cannot be scored on is still listed, and choosing it says what its card is missing.
 */
export async function coursesToChoose(eventId: string, organizationId: string, rounds: readonly RoundToPutRight[]): Promise<CourseToChoose[]> {
  if (rounds.length === 0) return [];
  const courses = await prisma.course.findMany({
    where: { organizationId },
    orderBy: { name: "asc" },
    select: { id: true, name: true, events: { where: { eventId }, select: { courseId: true } }, tees: { orderBy: { position: "asc" }, select: { id: true, name: true, courseRating: true, slopeRating: true } } },
  });
  const listed = [...courses.filter((c) => c.events.length > 0), ...courses.filter((c) => c.events.length === 0)].map((c) => ({
    id: c.id,
    name: c.name,
    tees: c.tees.filter(isRatedSet).map((t) => ({ id: t.id, name: t.name })),
  }));
  const out: CourseToChoose[] = [];
  for (const r of rounds) {
    out.push({
      stageId: r.stageId,
      round: r.round,
      said: r.said,
      blocked: await inTheWay(eventId, r.stageId, r.round),
      courses: listed,
    });
  }
  return out;
}
