import "server-only";
import { playedOnBy } from "./courses";
import { prisma } from "../db";
import { hasUsableIndex, needsCourseData, parseHoleArray } from "../courses";
import { matchResultStored } from "../domain/committee-figure";
import { asksItsMatches, matchesWithNoCard, roundCardStatus, staysAsItIsRefusal, type CardSource, type MatchesAtNoCard, type RoundCardStatus, type RoundWithoutCard } from "../domain/round-card-status";
import { isLaunched } from "../domain/lifecycle-state";
import { courseModeOf } from "../domain/venue";
import { isMatch } from "../tournament-shape";
import { sideNamesOf } from "./side-names";
import { filedOnMatches, isPlayingRound } from "../stage-types";
import { courseAnswer } from "./course-resolution";
import { roundLabel, roundKicker } from "../domain/round-label";
import type { LockDb } from "./tournament-facts";

/** One playing round's card, for Rounds & formats and for launch. */
export interface RoundCardLine {
  stageId: string;
  /** "Round 2", or the committee's own description when it gave one. */
  label: string;
  /** The course the card would come from, or "" when there is none. */
  course: string;
  status: RoundCardStatus;
  /** The same of the round alone, its matches' own courses left out: what a MOVE of the round is judged on, which moved no match. */
  itself: RoundCardStatus;
  /** Its matches at courses of their own that have no card, by course. Never a casual round's. */
  matches: MatchesAtNoCard[];
  /** More than one course on the tournament, none of them its own, and this round names none (`RoundWithoutCard`). */
  unchosen: boolean;
}

/** A course's own card, as the question of whether a round can be scored on it reads it. */
export const cardSourceOf = (c: { name: string; pars: string; strokeIndex: string; source: string; verifiedAt: Date | null }): CardSource => ({
  name: c.name,
  hasCard: parseHoleArray(c.pars) !== null && parseHoleArray(c.strokeIndex) !== null,
  hasIndex: hasUsableIndex(c.strokeIndex),
  unchecked: c.source === "imported" && c.verifiedAt === null,
});

/** What `cardSourceOf` reads of a course, and all it reads. */
export const CARD_SOURCE = { name: true, pars: true, strokeIndex: true, source: true, verifiedAt: true } as const;

/**
 * THE TOURNAMENT'S OWN CARD, for a round that names no course: the course it points at, then a card typed onto it, then its only venue,
 * in the order `fromEvent` walks it. A course with no card is still an answer, so that the words can name it.
 */
export function eventCardOf(
  event: { course: string; customPars: string; customStrokeIndex: string; courseRef: Parameters<typeof cardSourceOf>[0] | null },
  venues: readonly CardSource[],
): CardSource | null {
  const ref = event.courseRef ? cardSourceOf(event.courseRef) : null;
  const custom: CardSource | null =
    parseHoleArray(event.customPars) && parseHoleArray(event.customStrokeIndex)
      ? { name: event.course, hasCard: true, hasIndex: hasUsableIndex(event.customStrokeIndex), unchecked: false }
      : null;
  const sole = venues.length === 1 ? venues[0] : null;
  return ref?.hasCard ? ref : custom ?? (sole?.hasCard ? sole : ref ?? sole);
}

/** One round as a change not yet written would leave it: where it would be played, and what it would be scored as. */
export interface RoundMoved {
  stageId: string;
  /** Null: the tournament's own course. A course named here has been narrowed to the club's own by whoever asks. */
  courseId: string | null;
  format: string;
  scoringBasis: string;
}

/**
 * Every playing round's card status — see domain/round-card-status.ts.
 *
 * The facts are read the way score entry reads them — the round's own venue,
 * scoped to courses attached to THIS tournament; else the tournament's card,
 * its custom card or its sole venue — so launch cannot pass a round that entry
 * would then refuse, or refuse one entry would take.
 *
 * With `moved`, one round is read as it WOULD be. Writing a venue attaches its course to the tournament
 * (`writeRoundVenue`), so the course it would move to is read as one of the tournament's.
 *
 * With `db`, the rows are the caller's transaction's: a save that has written its courses asks what they leave each round with.
 */
export async function roundCardLines(eventId: string, moved?: RoundMoved, db: LockDb = prisma): Promise<RoundCardLine[]> {
  const [event, stored, venues] = await Promise.all([
    db.event.findUnique({
      where: { id: eventId },
      select: {
        shape: true, course: true, courseId: true, courseMode: true, customPars: true, customStrokeIndex: true,
        courseRef: { select: CARD_SOURCE },
      },
    }),
    db.stage.findMany({
      where: { eventId },
      select: { id: true, type: true, position: true, format: true, scoringBasis: true, description: true, courseId: true },
      orderBy: { position: "asc" },
    }),
    db.course.findMany({
      where: moved?.courseId ? { OR: [playedOnBy(eventId), { id: moved.courseId }] } : { ...playedOnBy(eventId) },
      select: { id: true, ...CARD_SOURCE },
    }),
  ]);
  if (!event) return [];
  const stages = stored.map((s) =>
    moved && s.id === moved.stageId ? { ...s, courseId: moved.courseId, format: moved.format, scoringBasis: moved.scoringBasis } : s,
  );

  const venueById = new Map(venues.map((v) => [v.id, cardSourceOf(v)]));

  const eventCard = eventCardOf(event, [...venueById.values()]);

  const openCourse = courseModeOf(event.courseMode) === "open";
  // A round naming a venue this tournament is not attached to names
  // nothing — the same scoping `roundCardFor` applies.
  const venueOf = (s: { courseId: string | null }) => (s.courseId ? venueById.get(s.courseId) ?? null : null);
  const rounds = stages.filter((s) => isPlayingRound(s.type));
  // Home, Score entry and every set-up screen ask this, and nearly every round has its card: the matches are read only for a round
  // whose answer they decide (`asksItsMatches`).
  const asked = rounds
    .filter((s) => filedOnMatches(s.type, s.format) && asksItsMatches({ round: s, roundVenue: venueOf(s), eventCard, openCourse }))
    .map((s) => s.id);
  // And only the matches with a course of their own, for a round of matches the tournament's card would have answered for (L1): it was
  // called ready, and a net match at a course with no card was scored on the tournament's. A casual round takes its course with it.
  const played = isMatch(event.shape) ? [] : rounds.filter((s) => filedOnMatches(s.type, s.format) && needsCourseData([s])).map((s) => s.id);
  const found =
    asked.length + played.length === 0
      ? []
      : await db.match.findMany({
          where: { eventId, OR: [{ stageId: { in: asked } }, { stageId: { in: played }, courseId: { not: null } }] },
          select: { stageId: true, courseId: true, holes: true, forfeitedBy: true, playerAId: true, playerBId: true, teamAId: true, teamBId: true },
          orderBy: [{ round: "asc" }, { id: "asc" }],
        });
  const matches = found.map((m) => ({ ...m, venue: venueById.get(m.courseId ?? "") ?? null, hasResult: matchResultStored(m) }));
  const bare = rounds.map((s) => ({ stageId: s.id, at: played.includes(s.id) ? matchesWithNoCard(s, matches.filter((m) => m.stageId === s.id)) : [] }));
  const named = await standingSides(db, eventId, bare.flatMap((b) => b.at));
  return rounds.map((s) => {
    const away = bare.find((b) => b.stageId === s.id)?.at ?? [];
    const roundVenue = venueOf(s);
    const unchosen = courseAnswer({ match: null, round: roundVenue ? s.courseId : null, event, venues: [...venueById.keys()] }).at === "not-chosen";
    // Those are counted against the matches, and the round is judged on the rest. Where there is no other, the round has nothing to answer for.
    const rest = matches.filter((m) => m.stageId === s.id && !away.includes(m));
    const matchVenues = filedOnMatches(s.type, s.format) ? rest.map((m) => m.venue) : null;
    const answered = away.length > 0 && rest.length === 0 && asked.includes(s.id);
    const itself = answered ? "ready" : roundCardStatus({ round: s, roundVenue, eventCard, matchVenues, unchosen, openCourse });
    return {
      stageId: s.id,
      // A name, never the type's blurb every round is added with — `roundKicker`.
      label: roundKicker(s.description, roundLabel(stages, s.id)),
      course: (roundVenue ?? eventCard)?.name ?? "",
      status: away.length > 0 ? "missing" : itself,
      itself,
      matches: byCourse(away, named),
      unchosen,
    };
  });
}

/** A round as a press would leave it. `courseId` only where the same press moves it; its own course is asked otherwise. */
export interface RoundWritten {
  format: string;
  scoringBasis: string;
  courseId?: string | null;
}

/**
 * ONCE PUBLISHED, A ROUND IS NOT MADE ONE ITS COURSE CARD CANNOT SCORE (L2, and the golf ruling on formats, 24 Dec 2026): gross to net,
 * or a format that needs par and a stroke index where the course has neither or only the pars. Launch's own question
 * (`roundCardLines`), asked of the round as it would be, by every press that writes either on a round already there. Null: it may.
 *
 *   A draft may be changed first and given its card after: publishing stops it. A casual round is told at Score entry.
 *   The way back is always taken: what needs less of the card has nothing missing.
 *
 * ONCE PUBLISHED, A FORMAT IS TAKEN ONLY IF THE ROUND CAN BE SCORED IN IT AFTERWARDS (golf ruling, 24 Dec 2026, fifteenth sheet, 4). A round
 * already short of its card that is moved SIDEWAYS, Stableford to Modified Stableford or Four-Ball to Foursomes, is refused as well: the
 * press would leave her a round nobody can score, and the card is the way out of both. The scoring press is let through sideways, net to
 * points or back: it is the same strokes on the same holes.
 *
 * Said after the rounds rule's own refusal and BEFORE any question: nobody is asked to confirm what would then be refused.
 */
export async function cardStopsTheChange(
  db: LockDb,
  { eventId, stageId, to, asksAnOrganizer }: { eventId: string; stageId: string; to: RoundWritten; asksAnOrganizer: boolean },
): Promise<string | null> {
  const [event, stage] = await Promise.all([
    db.event.findUnique({ where: { id: eventId }, select: { status: true, shape: true } }),
    db.stage.findFirst({ where: { id: stageId, eventId }, select: { courseId: true, format: true, scoringBasis: true } }),
  ]);
  if (!event || !stage || !isLaunched(event.status) || isMatch(event.shape)) return null;
  const again = stage.format === to.format ? "scoring" : "format";
  // Net to points, or back, asks no more of the card than it asked already.
  if (again === "scoring" && (stage.scoringBasis !== "gross" || to.scoringBasis === "gross")) return null;
  const moved = { stageId, courseId: to.courseId === undefined ? stage.courseId : to.courseId, format: to.format, scoringBasis: to.scoringBasis };
  const line = (await roundCardLines(eventId, moved, db)).find((l) => l.stageId === stageId);
  if (line?.status !== "missing") return null;
  return staysAsItIsRefusal(line, line.itself === "missing", { as: again === "scoring" ? "gross" : stage.format, again, asksAnOrganizer });
}

type StandingAt = { venue: CardSource | null; playerAId: string; playerBId: string; teamAId: string; teamBId: string };

/** The sides of these matches by id, players and teams. Nothing is read where every match is at a course that can score it. */
async function standingSides(db: LockDb, eventId: string, at: readonly StandingAt[]): Promise<Map<string, string>> {
  if (at.length === 0) return new Map();
  const [players, teams] = await Promise.all([
    db.player.findMany({ where: { eventId, id: { in: at.flatMap((m) => [m.playerAId, m.playerBId]) } }, select: { id: true, name: true } }),
    sideNamesOf(eventId, at.flatMap((m) => [m.teamAId, m.teamBId]), db),
  ]);
  return new Map([...players.map((p) => [p.id, p.name] as const), ...teams]);
}

/** One entry for each course they stand at, in the order the matches are read. */
function byCourse(at: readonly StandingAt[], named: ReadonlyMap<string, string>): MatchesAtNoCard[] {
  const courses = [...new Set(at.map((m) => m.venue?.name ?? ""))];
  return courses.map((course) => {
    const there = at.filter((m) => m.venue?.name === course);
    const sides = [named.get(there[0].teamAId || there[0].playerAId), named.get(there[0].teamBId || there[0].playerBId)];
    return { course, count: there.length, named: there.length === 1 && sides[0] && sides[1] ? `${sides[0]} v ${sides[1]}` : "" };
  });
}

/**
 * What stops a launch — see `launchCardsRefusal`. A round without its own card is one entry and its matches at courses with none are
 * another, naming the course THEY are at: which is put right on Event details or on Score entry, and never by moving the round.
 *
 * With `db`, the rows are the caller's transaction's: Publish asks it again once it holds the tournament (`publishToPlayersNow`).
 */
export async function roundsMissingCards(eventId: string, db: LockDb = prisma): Promise<({ stageId: string } & RoundWithoutCard)[]> {
  // `stageId` with the words, so the machine says WHICH round needs its card (J16).
  return (await roundCardLines(eventId, undefined, db)).flatMap(({ stageId, label, course, unchosen, itself, matches }) => [
    ...(itself === "missing" ? [{ stageId, label, course, ...(unchosen ? { unchosen } : {}) }] : []),
    ...(matches.length > 0 ? [{ stageId, label, course: matches[0].course, matches }] : []),
  ]);
}
