import "server-only";
import { isLaunched } from "../domain/lifecycle-state";
import { movedCardRefusal } from "../domain/round-card-status";
import { casualHomeAfter, chosenEventTee, courseModeOf, matchesFollowingTheRound, teeAfterVenue } from "../domain/venue";
import { isWholeCard } from "../courses";
import { filedOnMatches, isKnockoutRound } from "../stage-types";
import { isMatch } from "../tournament-shape";
import { cleanNine, courseAnswer } from "./course-resolution";
import { aTieIsDecided, noteRoundsScoredWithNoCourse } from "./course-not-chosen";
import { keepsNoSet, teeForPlay } from "./handicaps";
import { roundCardLines } from "./round-card-lines";
import { enteredCardCount, EVENT_BUSY_REFUSAL, hasAResult, playedOf } from "./round-cards";
import { nineRefusal } from "./skins-holes";
import type { LockDb } from "./tournament-facts";

/**
 * WHERE A ROUND IS PLAYED: what is asked of a course, its nine and its tees, and the one write (RD-08).
 *
 * Two presses change it: the round's own venue (`setStageCourse`) and one save for the whole round (`saveRound`). Both ask
 * here before they write, and both write here, so an id from another club is refused in the same words at either door.
 */

interface RoundVenue {
  /** Null: the tournament's own course. */
  courseId: string | null;
  /** Null: the tournament's own tees. */
  teeId: string | null;
  nine: string;
}

/** The round asked about: where it is played now, and what it is scored as once this save is made. */
interface RoundAsked extends RoundVenue {
  id: string;
  format: string;
  scoringBasis: string;
}

/** The round as the card question reads it: which it is, where it is, and what it is scored as once the save is made. */
export type RoundCardAsked = Pick<RoundAsked, "id" | "courseId" | "format" | "scoringBasis">;

/** What the press said. A nine or a set of tees left out is not a decision about it: the round keeps the one it has. */
interface VenueChosen {
  courseId: string | null;
  nine?: string;
  teeId?: string | null;
}

interface VenueAnswer {
  ok: true;
  from: RoundVenue;
  to: RoundVenue;
  /** The venue would not be as it is: the rounds rule is asked only then. */
  changed: boolean;
  /** The press named a nine. Where it did not, the round keeps the one it has when it is written. */
  nineChosen: boolean;
  /** The tournament's own course. */
  home: string | null;
  casual: boolean;
}

/**
 * A ROUND THAT NAMES NO COURSE KEEPS THE ONE IT IS PLAYED ON when the tournament is given another (19 Dec 2026).
 *
 * A tournament that names no course is played on its ONLY venue (`soleVenueCourse`). Moving Round 1 to a second course made
 * two venues, so Round 2 was played on neither: its card went, and its tees fell to the first set in the list, rated or not.
 * Off White 70.1 / 125 on a par 71 an index of 20.6 has 22 strokes; it was given 21, its bare index. So before another course
 * is added, the only one is written on every round that was reading it. Nothing about those rounds changes: same card, same
 * tees, whether or not they have been played. Their matches inherit it from them.
 *
 * NOT WRITTEN where the round has another answer: the tournament names its course. Where players choose, only what has been
 * PLAYED is written (`whatWasPlayedKeeps`): the rest is still to be asked where it was played.
 *
 * A CARD OF THE TOURNAMENT'S OWN is read before the only venue, so there the course is not written: it would change the card. Only
 * the tees came from the venue, and those are what a second course takes away, so the set in use is kept instead (`keepTheSetInUse`).
 * A card is par AND stroke index (`isWholeCard`), as the reader has it: pars alone are no card, and such a round reads the venue.
 *
 * `adding` is every course the press puts on the tournament, those it already has among them. `moving` is the round that is
 * being given its own answer in the same press, or null. On the caller's transaction, the Event locked first, so two courses
 * added at once cannot both read one venue.
 */
export async function roundsKeepTheOnlyCourse(tx: LockDb, eventId: string, adding: readonly string[], moving: string | null): Promise<void> {
  const event = await tx.event.findUnique({ where: { id: eventId }, select: { courseId: true, customPars: true, customStrokeIndex: true, courseMode: true } });
  if (!event || event.courseId) return;
  const venues = await tx.eventCourse.findMany({ where: { eventId }, select: { courseId: true } });
  if (venues.length !== 1) return;
  const only = venues[0].courseId;
  if (adding.every((id) => id === only)) return;
  if (isWholeCard(event.customPars, event.customStrokeIndex)) return keepTheSetInUse(tx, eventId, only, true);
  if (courseModeOf(event.courseMode) === "open") return whatWasPlayedKeeps(tx, eventId, only, moving);
  const following = { eventId, courseId: null, ...(moving === null ? {} : { id: { not: moving } }) };
  await tx.stage.updateMany({ where: following, data: { courseId: only } });
}

/**
 * WHERE PLAYERS CHOOSE THEIR COURSE, WHAT HAS BEEN PLAYED KEEPS THE ONE IT WAS PLAYED ON (19 Dec 2026).
 *
 * A second course named for one match took the card off every match and medal already played at the only one: a 20.6 off White had
 * 22 strokes on a par 71, and was left with no par, no stroke index and 21. A player could do it to another pair.
 *
 * A round returned on cards keeps it on the round, once a card has a score on it. A round of MATCHES never does: each match played
 * keeps it on itself, and a pair still to play is asked where they played, as before. Which of the two a round is, is asked of how
 * it is played and not of its type alone (`filedOnMatches`). No stored result is touched.
 *
 * A KNOCKOUT DECIDED ON THE BRACKET keeps it on the round, whichever it is: the winner of a tie is written on no match and no card.
 *
 * THE MATCH KEEPS ITS STROKES TOO, and that is what `courseKept` says: the round froze them where the match was played. A match that
 * names a course is otherwise worked again off the tees of today, and those may be changed once a round of matches has cards in.
 *
 * SAID ONLY WHERE THERE ARE STROKES TO KEEP (`everyFigureFrozen`). Only a card freezes a round, so a match scored hole by hole or by
 * its final result may have none. Marked all the same, it read what the round froze LATER, at no course with two named: 22 off White
 * came out at 21. Left unmarked it is worked from the index at the course it was played on, before the round freezes and after.
 *
 * The match being given its course in this press is kept too: its result is then worked again FROM the card it was played on
 * (`moveMatchTo`). With no card to read, a result from cards looked like one somebody tapped, and stayed as it was.
 */
async function whatWasPlayedKeeps(tx: LockDb, eventId: string, only: string, moving: string | null): Promise<void> {
  const unnamed = await tx.stage.findMany({ where: { eventId, courseId: null }, select: { id: true, type: true, format: true } });
  const ofMatches = unnamed.filter((r) => filedOnMatches(r.type, r.format)).map((r) => r.id);
  const knockouts = unnamed.filter((r) => isKnockoutRound(r.type)).map((r) => r.id);
  const decided = knockouts.length > 0 && (await aTieIsDecided(tx, eventId)) ? knockouts : [];
  for (const round of unnamed) {
    if (round.id === moving) continue;
    if (decided.includes(round.id)) {
      await tx.stage.update({ where: { id: round.id }, data: { courseId: only } });
      continue;
    }
    if (ofMatches.includes(round.id)) continue;
    if ((await enteredCardCount(eventId, round.id, tx)) > 0) await tx.stage.update({ where: { id: round.id }, data: { courseId: only } });
  }
  const matches = await tx.match.findMany({
    where: { eventId, courseId: null, stageId: { in: ofMatches } },
    select: { id: true, stageId: true, playerAId: true, playerBId: true, teamAId: true, teamBId: true, holes: true, matchScorecards: { select: { strokes: true } } },
  });
  const played = await playedOf(tx, matches);
  if (played.length === 0) return;
  await tx.match.updateMany({ where: { id: { in: played.map((m) => m.id) }, eventId }, data: { courseId: only } });
  const kept = await everyFigureFrozen(tx, eventId, played);
  await tx.match.updateMany({ where: { id: { in: kept }, eventId }, data: { courseKept: true } });
}

/**
 * THE MATCHES WHOSE PLAYERS ALL HAVE A FIGURE THEIR ROUND FROZE: both players, or every member of both sides. One without (put in the
 * draw after the round froze, or a round no card has reached) is enough to leave a match out: his figure is still to be worked, and it
 * must be worked at the course the match was played on. On the caller's transaction, so it answers for the rows being written.
 */
async function everyFigureFrozen(
  tx: LockDb,
  eventId: string,
  matches: ReadonlyArray<{ id: string; stageId: string; playerAId: string; playerBId: string; teamAId: string; teamBId: string }>,
): Promise<string[]> {
  const members = await tx.teamMember.findMany({
    where: { teamId: { in: matches.flatMap((m) => [m.teamAId, m.teamBId]).filter((id) => id !== "") } },
    select: { teamId: true, playerId: true },
  });
  const rows = await tx.roundHandicap.findMany({
    where: { eventId, stageId: { in: matches.map((m) => m.stageId) }, frozen: { not: null } },
    select: { stageId: true, playerId: true },
  });
  const frozen = new Set(rows.map((r) => `${r.stageId}|${r.playerId}`));
  const sideOf = (playerId: string, teamId: string) => (teamId ? members.filter((x) => x.teamId === teamId).map((x) => x.playerId) : playerId ? [playerId] : []);
  return matches
    .filter((m) => [sideOf(m.playerAId, m.teamAId), sideOf(m.playerBId, m.teamBId)].every((side) => side.length > 0 && side.every((id) => frozen.has(`${m.stageId}|${id}`))))
    .map((m) => m.id);
}

/**
 * THE TEES A TOURNAMENT IS PLAYED OFF AT THIS COURSE, WRITTEN DOWN before the course stops being the only place to find them.
 *
 * ONCE, ON THE TOURNAMENT, and never on its rounds. A round's own set is read first, so a set written there stood in front of the
 * tees chosen on Event details afterwards: Blue was stored, and the field went on playing off White, 22 strokes for 26. On the
 * tournament it is the last one asked: a choice made later takes its place, a round added later has it, and a round whose own tees
 * somebody chose keeps them. Marked as kept (`defaultTeeKept`), since nobody chose it: publishing still asks (`chosenEventTee`).
 * Nothing is written where a set somebody chose is at this course.
 *
 * WHERE THE COURSE HAS NO SET, and `othersToo` (another course is on the tournament, or is being put on it), NONE IS KEPT, and that
 * is written down too: `defaultTeeKept` with no `defaultTeeId` (`keepsNoSet`). A round that names no course then reads no set at the
 * other course, chosen there or first in its list, and the Handicap Index is played as it is (D19-29-FOR-21, 22 Dec 2026): 20.6 was
 * given 29 off the second course's Blue, against the first course's par 71, where 21 is right. A set chosen at the other course still
 * goes on the rounds played there first, as below. With no other course nothing is written: the round has no other set to find.
 * ONCE MARKED, NOTHING HERE WRITES OVER IT, whatever course is in hand (the Principal Engineer's second read of #1892, C1): the course
 * with no tees unticked, a course with sets as the one venue and a third course arriving wrote that venue's first set, White, over
 * the mark, and a round naming no course was 26 for 21, rated in the member's record at a course nobody played.
 *
 * A SET SOMEBODY CHOSE AT ANOTHER COURSE GOES ON THE ROUNDS PLAYED THERE FIRST. The tournament has room for one set, so the one kept
 * here takes its place, and those rounds were found off it: Blue at the second course was 28 strokes and became White's 25. Written on
 * them it is still the same choice, and nothing about them changes. Never over tees a round or a match has of its own, nor on a match
 * that only kept its course (`courseKept`: its strokes are the round's frozen ones), and a match whose round is played there too
 * reads its round's.
 */
export async function keepTheSetInUse(db: LockDb, eventId: string, courseId: string, othersToo: boolean): Promise<void> {
  const event = await db.event.findUnique({ where: { id: eventId }, select: { defaultTeeId: true, defaultTeeKept: true } });
  if (!event) return;
  const sets = await db.tee.findMany({ where: { courseId }, orderBy: [{ position: "asc" }, { name: "asc" }] });
  const using = teeForPlay(sets, { eventDefaultTeeId: event.defaultTeeId }, courseId);
  // A tournament that keeps no set keeps none at every door: a course with sets arriving later never writes over the mark.
  const keptNone = keepsNoSet(event);
  if (keptNone) return;
  if (using === null ? !othersToo : using === event.defaultTeeId) return;
  const chosen = chosenEventTee(event);
  const set = chosen === null ? null : await db.tee.findUnique({ where: { id: chosen }, select: { courseId: true } });
  if (chosen !== null && set) await putTheSetOnItsRounds(db, eventId, set.courseId, chosen, []);
  await db.event.update({ where: { id: eventId }, data: { defaultTeeId: using, defaultTeeKept: true } });
}

/**
 * A SET WRITTEN ON THE ROUNDS AND MATCHES PLAYED AT ITS COURSE that have no tees of their own: the one write of it, for the two
 * presses that need it. `keepTheSetInUse`, where the tournament has room for one set and a set somebody chose elsewhere must not be
 * lost; and `setEventDefaultTee` where the tournament keeps no set (the Golf Product Lead, 23 Dec, "Keeps no set", 3): the set
 * chosen goes on the rounds at its course and the tournament's mark is left as it is.
 *
 * Never over tees a round or a match has of its own, nor on a match that only kept its course (`courseKept`: its strokes are the
 * round's frozen ones); a match whose round is played there too reads its round's. `leave` are the rounds left as they are, their
 * matches with them: a round that has started keeps the set it started with for every match in it (section 6). REQUIRED, `[]`
 * where none is. On the caller's transaction, with the Event locked.
 */
export async function putTheSetOnItsRounds(db: LockDb, eventId: string, courseId: string, teeId: string, leave: readonly string[]): Promise<void> {
  const there = await db.stage.findMany({ where: { eventId, courseId }, select: { id: true } });
  await db.stage.updateMany({ where: { eventId, courseId, teeId: null, id: { notIn: [...leave] } }, data: { teeId } });
  const elsewhere = { courseKept: false, stageId: { notIn: [...there.map((s) => s.id), ...leave] } };
  await db.match.updateMany({ where: { eventId, courseId, teeId: null, ...elsewhere }, data: { teeId } });
}

/**
 * One course made a venue of a tournament that exists: the one write of it, so no door can leave the other rounds behind. Idempotent.
 * A round scored with no course has that written down first: it may read this one from here on, and nobody chose it for that round.
 */
export async function addVenue(tx: LockDb, eventId: string, courseId: string, moving: string | null): Promise<void> {
  await noteRoundsScoredWithNoCourse(tx, eventId, moving);
  await roundsKeepTheOnlyCourse(tx, eventId, [courseId], moving);
  await tx.eventCourse.upsert({
    where: { eventId_courseId: { eventId, courseId } },
    update: {},
    create: { eventId, courseId },
  });
}

/**
 * A MATCH THAT HAS A RESULT AND NO COURSE, where players choose: the course is WRITTEN DOWN and nothing else moves (19 Dec 2026).
 *
 * Its holes were decided with no card to place a stroke on, and both players have seen the result. Naming the course afterwards says
 * where it was; working the holes again there would take a result off somebody who only answered a question. Its strokes stay the ones
 * the round froze, which is what `courseKept` says, and that is written only where every player in it has one (`everyFigureFrozen`).
 *
 * False, with nothing written, for every other match: one with no result is still to be scored there, and one whose course IS known is
 * being moved, which works it again (`moveMatchTo`). On the caller's transaction, the Event locked first.
 */
export async function nameWhereAResultWasPlayed(tx: LockDb, eventId: string, matchId: string, to: { courseId: string; teeId: string | null; nine: string }): Promise<boolean> {
  const match = await tx.match.findFirst({
    where: { id: matchId, eventId },
    select: { id: true, stageId: true, courseId: true, holes: true, playerAId: true, playerBId: true, teamAId: true, teamBId: true },
  });
  const event = await tx.event.findUnique({
    where: { id: eventId },
    select: { courseId: true, customPars: true, customStrokeIndex: true, courseMode: true, courses: { select: { courseId: true } } },
  });
  if (!match || !event || courseModeOf(event.courseMode) !== "open" || !hasAResult(match.holes)) return false;
  const stage = await tx.stage.findUnique({ where: { id: match.stageId }, select: { courseId: true } });
  const { at } = courseAnswer({ match: match.courseId, round: stage?.courseId ?? null, event, venues: event.courses.map((c) => c.courseId) });
  if (at !== "not-chosen" && at !== "none") return false;

  const kept = (await everyFigureFrozen(tx, eventId, [match])).length > 0;
  await addVenue(tx, eventId, to.courseId, null);
  await tx.match.update({ where: { id: matchId }, data: { ...to, courseKept: kept } });
  return true;
}

/**
 * ONCE PUBLISHED, A ROUND IS NOT MOVED TO A COURSE IT CANNOT BE SCORED ON (H13-11). Publishing stops on a round with no
 * card; nothing asked again when the round was moved afterwards, and a round whose course has no card is read off the
 * tournament's own: a 90 at a par 73 was shown twenty over, against a home par of 70. Launch's own question, asked of the
 * round as it would be, so the two can never disagree. Only a change of the course PLAYED is asked: its nine and its tees
 * are not a move. A draft may be moved first and given its card after; publishing stops it. A casual round takes its home
 * with it (`casualHomeAfter`), so no other card is left to score it on, and score entry says the card is missing.
 *
 * ONE FUNCTION, ASKED TWICE (M14b, 27 Dec 2026): before the lock, where it stops a press nobody need wait for (`venueAsked`), and
 * again on the save's transaction once the tournament and the course are held (`roundMayMove`, straight after `courseGoneSince`).
 * A card save holds the course while it empties its stroke index, so a move that waited behind one was written on the card it had
 * read before. The sentence, or null: it may be moved.
 */
export async function movedCardRefusalFor(db: LockDb, at: { eventId: string }, from: RoundCardAsked, courseId: string | null): Promise<string | null> {
  const event = await db.event.findUnique({ where: { id: at.eventId }, select: { courseId: true, shape: true, status: true } });
  const home = event?.courseId ?? null;
  if (!event || !isLaunched(event.status) || isMatch(event.shape) || (courseId ?? home) === (from.courseId ?? home)) return null;
  const moved = { stageId: from.id, courseId, format: from.format, scoringBasis: from.scoringBasis };
  const line = (await roundCardLines(at.eventId, moved, db)).find((l) => l.stageId === from.id);
  // The round ALONE (`itself`): a match of it at a course with no card is there already, and this press did not send it.
  return line?.itself === "missing" ? movedCardRefusal(line) : null;
}

/** May this round be played there? Asked of the rows, with nothing written. */
export async function venueAsked(
  db: LockDb,
  at: { eventId: string; organizationId: string },
  from: RoundAsked,
  chosen: VenueChosen,
): Promise<VenueAnswer | { ok: false; error: string }> {
  const { courseId, nine, teeId } = chosen;
  if (courseId) {
    /**
     * Any of the CLUB's courses, not only the ones already on this
     * tournament — and picking one adds it.
     *
     * This refused anything that was not already a venue, which meant the
     * round-level picker could only ever restate a choice made somewhere
     * else: a tournament with one venue had nothing to offer, so the venue
     * could not be corrected from score entry at all. Adding a venue to the
     * event is precisely what this is for, exactly as nameMatchVenue
     * already does when a player names a course.
     *
     * Scoped to the ORGANIZATION, which is the boundary that matters: a
     * course id off the wire is an arbitrary row until this narrows it, and
     * unscoped it would point a round at another club's par and stroke index.
     */
    const owned = await db.course.findFirst({ where: { id: courseId, organizationId: at.organizationId }, select: { id: true } });
    if (!owned) return { ok: false, error: "That course isn't in this club's library." };
  }
  /**
   * WHICH SET THIS ROUND IS PLAYED FROM, after this write — `teeAfterVenue`,
   * the one rule for a round and a match alike.
   *
   * Not named: KEPT while the course stays the same — choosing the nine, or
   * restating the venue, is not a decision about the tees — and CLEARED when
   * the course changes. A tee belongs to one course, so a `Stage.teeId` left
   * pointing at the old venue is a set that is not there — `teeForPlay` steps
   * past it, correctly, which means the round would silently fall back with the
   * screen still showing an answer. Better to hold nothing than to hold
   * something untrue.
   *
   * Named: scoped to the course being set, exactly as `nameMatchVenue` scopes
   * the match's — an id off the wire is an arbitrary row, and unscoped it would
   * price the round off another club's slope and rating.
   *
   * Asked of the course PLAYED, not the column stored: a round with no course
   * of its own is played at the tournament's (every reader resolves its set
   * there, `loadEventState`'s `s.courseId ?? event.courseId`). So "Same as the
   * tournament" on Rounds & formats, which stores null, is no change of course
   * when the tournament is at the course the round was already on, and the
   * tees chosen on Score entry stay (Fable's review of #1159: 12 became 10).
   */
  const event = await db.event.findUnique({ where: { id: at.eventId }, select: { courseId: true, shape: true, status: true } });
  const home = event?.courseId ?? null;
  const played = courseId ?? home;
  if (played && teeId) {
    const owned = await db.tee.findFirst({ where: { id: teeId, courseId: played }, select: { id: true } });
    if (!owned) return { ok: false, error: "Those tees aren't on that course." };
  }
  const casual = isMatch(event?.shape);
  // Once published, only to a course whose card can score it (H13-11): asked here, and again once the course is held (`roundMayMove`).
  const bare = await movedCardRefusalFor(db, at, from, courseId);
  if (bare) return { ok: false, error: bare };
  const to: RoundVenue = {
    courseId: courseId ?? null,
    teeId: teeAfterVenue({ courseId: from.courseId ?? home, teeId: from.teeId }, { courseId: played, teeId }),
    nine: nine === undefined ? from.nine : cleanNine(nine),
  };
  const changed = to.courseId !== from.courseId || to.teeId !== from.teeId || to.nine !== from.nine;
  return { ok: true, from, to, changed, nineChosen: nine !== undefined, home, casual };
}

/**
 * The round's venue written, with everything that goes with it. On the caller's transaction, which has locked the event
 * first (`lockEventFirst`), as every writer that goes on to lock its matches does (B140). Null once it is written.
 *
 * ITS NINE IS ASKED OF THE ROUND AS IT IS NOW, under the lock: its holes may have been changed in this same save, or by a
 * colleague while this one waited, and a round cut to the back nine because its Skins game is there stays on it. A Skins game
 * a club set to one nine has no holes on the other, so that move is refused (ruling 10), before anything is written.
 *
 * ITS COURSE AND TEES MUST STILL BE THE ONES THIS PRESS READ. What is written was worked out from them before the lock, and a
 * colleague's press on another round may have written this one's course meanwhile (`roundsKeepTheOnlyCourse`): this one, saving
 * only a nine or a set of tees, then put null back over it. It is told to try again, and nothing is written.
 */
export async function writeRoundVenue(
  tx: LockDb,
  eventId: string,
  stageId: string,
  venue: VenueAnswer,
): Promise<{ ok: false; error: string } | null> {
  const { home, casual } = venue;
  const now = await tx.stage.findFirst({ where: { id: stageId, eventId }, select: { holes: true, nine: true, courseId: true, teeId: true } });
  if (!now) return { ok: false, error: "That round isn’t in this tournament." };
  if (now.courseId !== venue.from.courseId || now.teeId !== venue.from.teeId) return { ok: false, error: EVENT_BUSY_REFUSAL };
  const from: RoundVenue = { ...venue.from, nine: now.nine };
  const to: RoundVenue = venue.nineChosen ? venue.to : { ...venue.to, nine: now.nine };
  const off = now.holes === 9 && to.nine !== now.nine ? await nineRefusal(tx, eventId, stageId, to.nine) : null;
  if (off) return { ok: false, error: off };
  // Linked before the round points at it, so the tournament's venue list and the round agree. Idempotent: choosing a venue
  // it already has changes nothing.
  if (to.courseId) await addVenue(tx, eventId, to.courseId, stageId);
  await tx.stage.update({ where: { id: stageId }, data: { courseId: to.courseId, teeId: to.teeId, nine: to.nine } });
  // And the matches that were only following it, in the same write: never a round at one club and its match at another.
  const matches = await tx.match.findMany({ where: { eventId, stageId }, select: { id: true, courseId: true, teeId: true, nine: true } });
  const following = matchesFollowingTheRound(casual, from, to, matches);
  for (const m of following) {
    await tx.match.update({ where: { id: m.id }, data: { ...m.data, ...(m.data.courseId === null ? { courseKept: false } : {}) } });
  }
  // And a casual round's home with it, or a new course with no tees on file is priced off the old one's.
  const left = matches.map((m) => (following.some((f) => f.id === m.id && f.data.courseId === null) ? null : m.courseId));
  const moved = casualHomeAfter(casual, await tx.stage.count({ where: { eventId } }), home, to.courseId, left);
  if (moved) {
    await tx.event.update({ where: { id: eventId }, data: { courseId: moved.courseId } });
    await tx.eventCourse.deleteMany({ where: { eventId, courseId: { notIn: moved.keep } } });
  }
  return null;
}
