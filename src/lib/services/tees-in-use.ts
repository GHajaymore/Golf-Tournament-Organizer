import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { ladiesTeeFor, ladiesTeeOn, teeIdFor } from "../domain/handicap";
import { roundLabel } from "../domain/round-label";
import { courseModeOf } from "../domain/venue";
import { isFinished, isLaunched } from "../domain/lifecycle-state";
import { acrossRounds } from "../domain/round-change";
import { nothingToPutOn, removalRefusal, teesPutOnRounds, teesSavedFrom, type Holder, type KeptBecause, type KeptRound } from "../domain/tees-held";
import { isMatch } from "../tournament-shape";
import { playedOnBy } from "./courses";
import { chosenTeeFor, courseIdPlayed, EVENT_CARD, keepsNoSet, TEE_CARD, teeForPlay, teesForRound, type PlayedAt, type TeeChain } from "./handicaps";
import { roundsFactsFor, roundsFactsOn } from "./round-change";
import { notTheClubs } from "./set-of-tees-in-use";

/**
 * WHICH TEES A TOURNAMENT IS PLAYING, OR PLAYED, FROM — asked before a set is removed, and before the tournament's own tees
 * are changed (round E, the tees group; the Golf Product Lead's ruling of 22 Dec 2026). Every set is worked out as the board
 * works it (`teesForRound`, `teeForPlay`, `teeIdFor` with the ladies' rung), round by round, never guessed from one column.
 */

/** A tee row as the readers below need it: whole, with the card it is scored on. */
type TeeRow = Awaited<ReturnType<typeof teesOf>>[number];
const teesOf = (db: Prisma.TransactionClient, where: { course: ReturnType<typeof playedOnBy> } | { courseId: { in: string[] } }) =>
  db.tee.findMany({ where, include: TEE_CARD, orderBy: [{ position: "asc" }, { name: "asc" }] });

/**
 * H13-12: WHAT HOLDS THIS SET, WHICH NOBODY SCORED OFF, or null where it may go. Asked by `deleteTee` under its lock (`db` is the
 * transaction that holds every tournament at the set's course), after `scoredOffTheSet`: a set a score was made off is that check's,
 * in its words, and is never asked here (the Golf Product Lead, 23 Dec, removing tees: one rule for "was a score made off this set").
 *
 * Held (the ruling of 22 Dec, 2, as amended on 23 Dec): (a) a tournament of this club's that is not completed (draft, published or
 * live) names it on any of the five links (`Event.defaultTeeId`, `teeId` on `Stage`, `Match`, `Group` and `Player`); (b) a
 * published or live one is priced off it, a choice or the fallback, for anybody in its field in any round. A draft that reaches it
 * only by the fallback does not hold it: nothing is priced, and publishing asks for tees anyway. The course's standard tees
 * (`standardTeesFor`) alone do not: they price nothing. Every link to a set empties itself when the set goes (`onDelete: SetNull`),
 * so removing one from under a tournament moved its next round, with nothing said, to whatever set came next: 13 strokes became 18.
 *
 * NOT held by a COMPLETED tournament (nothing in it will be played from the set, and its cure would meet the completion lock), nor by
 * one that is not the club's (`notTheClubs`: a casual round or another organization's, which the secretary cannot reach and may not
 * be shown the name of). What either scored off the set is `scoredOffTheSet`'s, and holds it there.
 */
export async function removalRefusalFor(db: Prisma.TransactionClient, tee: { id: string; courseId: string }, organizationId: string): Promise<string | null> {
  const [byEvent, byStage, byMatch, byGroup, byPlayer] = await Promise.all([
    db.event.findMany({ where: { defaultTeeId: tee.id }, select: { id: true } }),
    db.stage.findMany({ where: { teeId: tee.id }, select: { id: true, eventId: true } }),
    db.match.findMany({ where: { teeId: tee.id }, select: { eventId: true, stageId: true } }),
    // The FLIGHTS that name the set, each named in the refusal as the place to choose other tees. Never a match carrier: nobody
    // can choose tees for one (`setFlightTee` refuses it), so a sentence naming it would be a cure nobody could take.
    db.group.findMany({ where: { teeId: tee.id, isCarrier: false }, select: { eventId: true, name: true } }),
    db.player.findMany({ where: { teeId: tee.id }, select: { eventId: true, name: true } }),
  ]);
  const named = new Set([...byEvent.map((e) => e.id), ...[...byStage, ...byMatch, ...byGroup, ...byPlayer].map((r) => r.eventId)]);
  const found = await db.event.findMany({
    where: { OR: [{ id: { in: [...named] } }, { courseId: tee.courseId }, { courses: { some: { courseId: tee.courseId } } }] },
    select: { id: true, name: true, status: true, shape: true, organizationId: true, teePolicy: true, defaultTeeId: true, ...EVENT_CARD },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const events = found.filter((e) => !isFinished(e.status) && !notTheClubs({ casual: isMatch(e.shape), organizationId: e.organizationId }, organizationId));
  if (events.length === 0) return null;
  const ids = events.map((e) => e.id);
  const [stages, venues, players, groups, matches] = await Promise.all([
    db.stage.findMany({ where: { eventId: { in: ids } }, select: { id: true, eventId: true, type: true, position: true, courseId: true, teeId: true } }),
    db.eventCourse.findMany({ where: { eventId: { in: ids } }, select: { eventId: true, courseId: true } }),
    db.player.findMany({ where: { eventId: { in: ids }, status: "confirmed" }, select: { id: true, eventId: true, teeId: true, groupId: true, gender: true } }),
    // A `groupId -> teeId` lookup read through `player.groupId`, every row as the board reads it (`handicaps.ts`): allowed by
    // `flights-are-not-carriers.test.ts`, since leaving a carrier out would price a player it holds differently from the board.
    db.group.findMany({ where: { eventId: { in: ids } }, select: { id: true, teeId: true } }),
    db.match.findMany({ where: { eventId: { in: ids } }, select: { stageId: true, teeId: true } }),
  ]);
  const courseIds = [...new Set([...venues.map((v) => v.courseId), ...events.map((e) => e.courseId).filter((c): c is string => !!c)])];
  const sets = await teesOf(db, { courseId: { in: courseIds } });
  const flightTee = new Map(groups.map((g) => [g.id, g.teeId]));

  const holders: Holder[] = [];
  for (const e of events) {
    const mine = new Set([...venues.filter((v) => v.eventId === e.id).map((v) => v.courseId), ...(e.courseId ? [e.courseId] : [])]);
    const here = sets.filter((t) => mine.has(t.courseId));
    const rounds = stages.filter((s) => s.eventId === e.id).sort((a, b) => a.position - b.position);
    const field = players.filter((p) => p.eventId === e.id);
    // Its field is priced off the set in some round: the round's set, a player's (their own, their flight's, the ladies' rung), a match's.
    const priced = rounds.some((s) => {
      const { roundTee, teeOf } = teesOfRound(here, s, e, flightTee);
      return roundTee === tee.id || field.some((p) => teeOf(p) === tee.id) || matches.some((m) => m.stageId === s.id && m.teeId === tee.id);
    });
    /**
     * WHAT HOLDS IT, named where the cure is (D12, D12b): the tournament where it names the set, or where its field is priced
     * off it past draft with no lower link to name; else each round, match, flight and player that names it.
     */
    const label = (stageId: string) => roundLabel(rounds, stageId) || "A round";
    const lower: Holder[] = [
      ...byStage.filter((r) => r.eventId === e.id).map((r): Holder => ({ kind: "round", event: e.name, round: label(r.id) })),
      ...byMatch.filter((m) => m.eventId === e.id).map((m): Holder => ({ kind: "match", event: e.name, round: label(m.stageId) })),
      ...byGroup.filter((g) => g.eventId === e.id).map((g): Holder => ({ kind: "flight", event: e.name, flight: g.name })),
      ...byPlayer.filter((x) => x.eventId === e.id).map((x): Holder => ({ kind: "player", event: e.name, player: x.name })),
    ];
    const itself = e.defaultTeeId === tee.id || (priced && isLaunched(e.status) && lower.length === 0);
    holders.push(...(itself ? [{ kind: "tournament", event: e.name } as const] : []), ...lower);
  }
  // The words only (`domain/tees-held.ts`, pure): nothing more is read.
  const refusal = removalRefusal(holders);
  return refusal;
}

/** The set a round is played off, and the set each player in its field is priced off, worked as the board works it. */
function teesOfRound(
  tees: TeeRow[],
  stage: { courseId: string | null; teeId: string | null },
  event: { teePolicy: string; defaultTeeId: string | null } & NonNullable<PlayedAt["event"]>,
  flightTee: Map<string, string | null>,
): { roundTee: string | null; teeOf: (p: { teeId: string | null; groupId: string | null; gender: string }) => string | null } {
  const at: PlayedAt = { stage, event };
  const chain: TeeChain = { stageTeeId: stage.teeId, eventDefaultTeeId: event.defaultTeeId };
  const here = teesForRound(tees, at, [stage.teeId, event.defaultTeeId]);
  const course = courseIdPlayed(at);
  const roundTee = teeForPlay(here, chain, course);
  const playingAt = course ?? (roundTee ? here.find((t) => t.id === roundTee)?.courseId : undefined);
  const onThisCourse = (id: string) => !playingAt || here.find((t) => t.id === id)?.courseId === playingAt;
  const ladies = ladiesTeeOn(here.map((t) => [t.id, t] as const), playingAt, chosenTeeFor(here, chain, course));
  return {
    roundTee,
    teeOf: (p) => teeIdFor(event.teePolicy, p.teeId, flightTee.get(p.groupId ?? "") ?? null, roundTee, onThisCourse, ladiesTeeFor(p.gender, ladies)),
  };
}

/** A round that keeps the tees it had when the tournament's are changed: the set written on it, and the line that says so. */
export interface RoundKeeps {
  stageId: string;
  teeId: string;
}

/**
 * Where the tournament KEEPS NO SET (`keepsNoSet`) and a set is chosen: the set goes on the rounds at its course, never on the
 * tournament (the Golf Product Lead, 23 Dec, "Keeps no set", 3). What `putTheSetOnItsRounds` is handed, and why nothing is saved.
 */
export interface KeptNoSet {
  /** The chosen set's course: its rounds and matches with no tees of their own, not started, take the set. */
  courseId: string;
  /** The rounds that have started, left as they are with every match in them. */
  leave: string[];
  /** No round there can take the set (`nothingToPutOn`): nothing is saved. Null where one can. */
  refused: string | null;
}

/**
 * n6: THE ROUNDS THAT KEEP THEIR TEES WHEN THE TOURNAMENT'S ARE CHANGED (the Golf Product Lead, 22 Dec, 6), and the answer.
 *
 * The press is taken: the new set is for rounds not yet started. A round that has started (a card, a hole, a result:
 * `hasResult`) keeps the set it started with, for EVERY match in it, played or still to play: two matches of one round are
 * never played on different strokes because of when they were played. A round at another course keeps the set it had, started
 * or not: a change of the tournament's tees never changes a round played elsewhere. Only a round that names no set of its own
 * and whose set would move is asked; the set is written on the round (`Stage.teeId`), so every reader reads it as the round's.
 *
 * Measured before: Round 1 of matches under way off White (Cal 16, Dan 8 still to play) was moved by the tournament's Yellow at
 * the other course to its first course's Blue, 21 and 12; with one course, to the Blue chosen, 21, 12, 28 and 15.
 *
 * NOT ASKED where players choose their course and the round names none: such a round has no one set to keep, each match being
 * found where it is played, and what was played there already keeps its course and the strokes the round froze (`courseKept`).
 *
 * A MEDAL TOO (N6f, the Golf Product Lead, 22 Dec): one card in is enough, and the round keeps its set for the whole field, the
 * cards in, the players still out and anybody let in afterwards, since it is written on the round. `excused` is every round
 * the press leaves as it is, kept, on tees of its own, or whose set does not move: the rounds rule (`field-tees`) is asked of
 * the rest only, so a started round is no longer a reason to refuse. A started round whose set would move and is not kept
 * (players choose, no course named) still refuses, in main's words.
 *
 * WHERE THE TOURNAMENT KEEPS NO SET (`keepsNoSet`; the Golf Product Lead, 23 Dec, "Keeps no set"; the Principal Engineer's review
 * of #1892, item 1): the mark is never cleared by choosing a set, so nothing moves but the rounds at the chosen set's course
 * (`noSet`). Those with no tees of their own that have not started take it (`putTheSetOnItsRounds`); one that has started keeps
 * the set it started on, written on it as above; one on tees of its own keeps them, and says so. A round at a course with no
 * tees stays on the Handicap Index, and says so. Where no round there can take it, nothing is saved (`noSet.refused`). Choosing
 * the tournament's set wrote it on the tournament and cleared the mark: a round naming no course was then given every set
 * again, and 20.6 was 29 off the second course's Blue, against the first course's par 71, where 21 is right.
 */
export async function roundsThatKeepTheirTees(eventId: string, teeId: string | null): Promise<TeesKept> {
  return teesKept(prisma, eventId, teeId, roundsFactsFor(eventId));
}

/** The same, on the caller's transaction, once it holds the Event lock and the set the tournament holds, or a round, has moved since the ask outside. */
export async function roundsThatKeepTheirTeesUnderLock(tx: Prisma.TransactionClient, eventId: string, teeId: string | null): Promise<TeesKept> {
  return teesKept(tx, eventId, teeId, roundsFactsOn(tx, eventId));
}

interface TeesKept {
  keeps: RoundKeeps[];
  excused: string[];
  said: string | null;
  noSet: KeptNoSet | null;
  /** The rounds as this was worked out from them: where each is played and the tees of its own (`sameRounds`). */
  rounds: RoundAsRead[];
}
type RoundAsRead = { id: string; courseId: string | null; teeId: string | null };

/** No round was moved, given tees of its own or taken off them, added or removed between the two readings. */
export const sameRounds = (before: readonly RoundAsRead[], now: readonly RoundAsRead[]): boolean =>
  before.length === now.length && now.every((r) => before.some((b) => b.id === r.id && b.courseId === r.courseId && b.teeId === r.teeId));

async function teesKept(db: Prisma.TransactionClient, eventId: string, teeId: string | null, asked: ReturnType<typeof roundsFactsFor>): Promise<TeesKept> {
  const offered = { course: playedOnBy(eventId) };
  const [event, stages, tees, facts] = await Promise.all([
    db.event.findUnique({ where: { id: eventId }, select: { defaultTeeId: true, courseMode: true, ...EVENT_CARD } }),
    db.stage.findMany({ where: { eventId }, select: { id: true, position: true, courseId: true, teeId: true }, orderBy: [{ position: "asc" }, { id: "asc" }] }),
    teesOf(db, offered),
    asked,
  ]);
  if (!event || !facts) return { keeps: [], excused: [], said: null, noSet: null, rounds: stages };
  const courses = await db.course.findMany({ where: { id: { in: [...new Set(tees.map((t) => t.courseId))] } }, select: { id: true, name: true } });
  const nameOf = (id: string) => tees.find((t) => t.id === id)?.name ?? "";
  const after = { ...event, defaultTeeId: teeId, defaultTeeKept: false };
  const newCourse = teeId ? (tees.find((t) => t.id === teeId)?.courseId ?? null) : null;
  /** The tournament keeps no set: the set chosen goes on the rounds at its course, and the mark stays. */
  const keptNone = newCourse !== null && keepsNoSet(event);
  const keeps: RoundKeeps[] = [];
  const excused: string[] = [];
  const lines: KeptRound[] = [];
  /** Where it keeps no set: the rounds there that take the set, those on the Handicap Index, and those that have started. */
  const taking: string[] = [];
  const onTheIndex: string[] = [];
  const leave: string[] = [];
  let from: string | null = null;
  for (const s of stages) {
    const round = facts.rounds.find((r) => r.id === s.id);
    if (!round?.playing) continue;
    const was: PlayedAt = { stage: s, event };
    const course = courseIdPlayed(was);
    // The rounds that NAME the set's course: the ones `putTheSetOnItsRounds` writes (by `Stage.courseId`), so the words say what is written.
    const there = keptNone && s.courseId === newCourse;
    if (round.hasResult) leave.push(s.id);
    if (s.teeId) {
      excused.push(s.id);
      // Started wins where both apply (section 6).
      const own: KeptBecause = round.hasResult ? { started: true } : { started: false, own: true };
      if (there) lines.push({ round: round.label, set: nameOf(s.teeId), because: own });
      continue;
    }
    const now: PlayedAt = { stage: s, event: after };
    if (!course && courseModeOf(event.courseMode) === "open") continue;
    const before = teeForPlay(teesForRound(tees, was, [event.defaultTeeId]), { eventDefaultTeeId: event.defaultTeeId }, course);
    // Kept none: only a round at the set's course moves, onto the set; every other round, and the mark, stay as they are.
    const next = keptNone ? (there ? teeId : before) : teeForPlay(teesForRound(tees, now, [teeId]), { eventDefaultTeeId: teeId }, courseIdPlayed(now));
    const elsewhere = !!course && !!teeId && newCourse !== course;
    if (before === next) excused.push(s.id);
    if (keptNone && before === null) onTheIndex.push(round.label);
    if (before && before !== next && (round.hasResult || elsewhere)) {
      keeps.push({ stageId: s.id, teeId: before });
      excused.push(s.id);
      const at = courses.find((c) => c.id === course)?.name ?? "";
      const because: KeptBecause = round.hasResult ? { started: true } : { started: false, course: at };
      lines.push({ round: round.label, set: nameOf(before), because });
    } else if (keptNone) {
      if (there && !round.hasResult) taking.push(round.label);
    } else if (from === null && (teeId ? next === teeId : before !== next)) {
      from = round.label;
    }
  }
  if (keptNone && teeId && newCourse) {
    const set = nameOf(teeId);
    const at = courses.find((c) => c.id === newCourse)?.name ?? "";
    const refused = taking.length === 0 ? nothingToPutOn(at, set) : null;
    return { keeps, excused, said: refused ? null : teesPutOnRounds(set, at, taking, onTheIndex, lines), noSet: { courseId: newCourse, leave, refused }, rounds: stages };
  }
  return { keeps, excused, said: keeps.length > 0 ? teesSavedFrom(teeId ? nameOf(teeId) : null, from, lines) : null, noSet: null, rounds: stages };
}

/**
 * WHAT PLAYED FROM IS DRAWN SHUT WITH, BEFORE ANYBODY PRESSES (N6f, the Golf Product Lead, 22 Dec), or null when it is open.
 *
 * `setEventDefaultTee` TAKES a change of the tournament's tees while a medal is under way: the started round keeps its set
 * (`roundsThatKeepTheirTees`). So the box is shut only by what that press would still be refused with, WHATEVER set is chosen:
 * a round on tees of its own, and a started round with a set to keep, are left as they are by every choice, so neither is
 * asked. What is asked is the rest: a completed tournament, and a started round with no one set to keep (players choose the
 * course and it names none, or it has no set), which `setEventDefaultTee` still refuses in main's words.
 *
 * NOT the door of who may play other tees, a flight's tees or one player's: those are still refused after a round's first
 * card (`acrossRoundsRefusal(…, "field-tees")`, nothing excused), because nothing keeps a flight's or a player's set for a
 * round already under way. The ruling opens a flight's only together with a kept column for it (N6f's condition).
 */
export async function playedFromDoor(eventId: string): Promise<string | null> {
  const [event, stages, tees, facts] = await Promise.all([
    prisma.event.findUnique({ where: { id: eventId }, select: { defaultTeeId: true, courseMode: true, ...EVENT_CARD } }),
    prisma.stage.findMany({ where: { eventId }, select: { id: true, position: true, courseId: true, teeId: true } }),
    teesOf(prisma, { course: playedOnBy(eventId) }),
    roundsFactsFor(eventId),
  ]);
  if (!event || !facts) return null;
  /** Left as it is by every set the box offers, as `roundsThatKeepTheirTees` leaves it. */
  const keptWhateverIsChosen = (s: (typeof stages)[number]): boolean => {
    const round = facts.rounds.find((r) => r.id === s.id);
    if (!round?.playing) return false;
    if (s.teeId) return true;
    if (!round.hasResult) return false;
    const was: PlayedAt = { stage: s, event };
    const course = courseIdPlayed(was);
    if (!course && courseModeOf(event.courseMode) === "open") return false;
    // Kept no set ("Keeps no set", 23 Dec): no choice moves a round where no set is rated, so a started one is left on the Handicap
    // Index by every set the box offers, and a started one with a set keeps it, as above.
    return keepsNoSet(event) || teeForPlay(teesForRound(tees, was, [event.defaultTeeId]), { eventDefaultTeeId: event.defaultTeeId }, course) !== null;
  };
  const excused = stages.filter(keptWhateverIsChosen).map((s) => s.id);
  const asked = { ...facts, rounds: facts.rounds.filter((r) => !excused.includes(r.id)) };
  const v = acrossRounds(asked, { kind: "field-tees" }, facts.cutsMade);
  return v.ok ? null : v.says;
}
