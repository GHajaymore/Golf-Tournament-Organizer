import "server-only";
import { playedOnByAny } from "./courses";
import { prisma } from "../db";
import { COURSE_REF, courseForRound, applyNine, cleanNine, soleVenueCourse } from "./course-resolution";
import { teeRatingFor, teeForPlay, TEE_CARD } from "./handicaps";
import { courseHandicap, courseHandicapExact, holesPlayed, teeIdFor, indexForHoles, ladiesTeeFor, ladiesTeeOn, NO_PAR_STROKES } from "../domain/handicap";
import { resolveRoundHandicap } from "../domain/round-handicap";
import { handicapCardFor } from "./handicap-card";
import { feedsClubHandicap } from "../domain/handicap-feed";
import { offersPickUp, pickedUpHoles } from "../domain/card-points";
import { pickUpsOf, storedPickUpMarks } from "../domain/pick-up-mark";
import { hasIndex } from "../domain/handicap-label";
import { playingHandicapInRound } from "../round-allowance";
import {
  handicapRecordFrom,
  maySuggestFor,
  type HandicapRecord,
  type RoundForRecord,
} from "../domain/handicap-record";

/**
 * Gather one member's returned cards and work out what handicap they support.
 *
 * The database half. Every judgement lives in `domain/handicap-record.ts`,
 * where it is tested against the Rules without a database — this only decides
 * WHICH cards are eligible and resolves what each was played off.
 *
 * Nothing here writes. The result is a suggestion a committee may accept; see
 * the note on `maySuggestFor` for why it is never applied on its own.
 */

/** Only a card the committee has accepted counts toward a handicap. */
const COUNTS_TOWARD_HANDICAP = "approved";

export interface MemberRecord extends HandicapRecord {
  memberId: string;
  /** The roster handicap as it stands, for the comparison on screen. */
  current: number;
  /** False where an association holds this member's handicap. */
  maySuggest: boolean;
  /** Cards found before eligibility was considered — so "we have 14 of your
   *  rounds and 3 of them count" can be said rather than implied. */
  cardsFound: number;
}

/**
 * A member's record across every event their club has run.
 *
 * Rounds reach a member through `Player.memberId`, which is how one person's
 * twelve event entries become one record — the linkage that exists precisely
 * so the app can answer "what has this member played?".
 *
 * Only APPROVED cards count. `Scorecard.status` says why in its own comment:
 * "approved — the committee has accepted it. Only now is it a result." A
 * handicap built from cards nobody has signed off would move on a typo.
 */
export async function memberHandicapRecord(
  organizationId: string,
  memberId: string,
): Promise<MemberRecord | null> {
  const member = await prisma.member.findFirst({
    where: { id: memberId, organizationId },
    select: { id: true, handicap: true, handicapSource: true, organization: { select: { country: true } } },
  });
  if (!member) return null;

  /**
   * Every entry this member has made in one of their club's TOURNAMENTS.
   *
   * `shape: { not: "match" }` — a casual round is not a counting round, and
   * this is the worst place in the app for it to have been one. The suggestion
   * built here is what `acceptClubHandicap` writes to `Member.handicap`: a
   * PERMANENT club handicap, the number every future competition scores that
   * person off.
   *
   * The path was open end to end. A casual round's players carry `memberId`
   * whenever they were picked off the roster — only new names are left
   * unlinked — so a Sunday fourball's cards join to the member; nothing stops
   * those cards being approved; and this query asked only for the club's
   * events. So four friends messing about on a Tuesday could move somebody's
   * index, and the club would have no way of telling from the number that it
   * had happened.
   *
   * A handicap is built from rounds played under the Rules of Golf in a
   * competition the committee ran. That is what a tournament is here and what
   * a quick round explicitly is not — it has no field, no flights, no club,
   * and it deletes itself in a day.
   *
   * The same question `activeEventCount` asks, in the same words, for the same
   * reason: "is this a tournament?" is precisely what `shape` records.
   */
  const entries = await prisma.player.findMany({
    where: { memberId, event: { organizationId, shape: { not: "match" } } },
    /**
     * `groupId` and `handicapType` are here because the two lines that read
     * them below were each resolving without them.
     *
     * `groupId` carries the FLIGHT's tee, which is the whole point of the
     * "by division" policy; `handicapType` says whether the stored index is a
     * nine or an eighteen, and passing a nine-hole index raw into an 18-hole
     * round doubles nothing and halves nothing — it just uses the wrong number.
     */
    select: { id: true, eventId: true, handicap: true, handicapSource: true, teeId: true, groupId: true, handicapType: true, gender: true, status: true },
  });
  if (entries.length === 0) {
    return {
      memberId,
      current: member.handicap,
      maySuggest: maySuggestFor(member.handicapSource),
      cardsFound: 0,
      ...handicapRecordFrom([]),
    };
  }

  const playerIds = entries.map((p) => p.id);
  const cards = await prisma.scorecard.findMany({
    where: { playerId: { in: playerIds }, status: COUNTS_TOWARD_HANDICAP },
    select: { playerId: true, stageId: true, strokes: true, pickUpMarks: true },
  });
  if (cards.length === 0) {
    return {
      memberId,
      current: member.handicap,
      maySuggest: maySuggestFor(member.handicapSource),
      cardsFound: 0,
      ...handicapRecordFrom([]),
    };
  }

  const entryById = new Map(entries.map((p) => [p.id, p]));
  const eventIds = [...new Set(entries.map((p) => p.eventId))];
  const stageIds = [...new Set(cards.map((c) => c.stageId))];

  const [stages, events, venues, tees, frozen] = await Promise.all([
    prisma.stage.findMany({
      where: { id: { in: stageIds } },
      select: { id: true, eventId: true, position: true, holes: true, playedOn: true, courseId: true, teeId: true, nine: true, format: true, scoringBasis: true, type: true, handicapAllowance: true },
    }),
    prisma.event.findMany({ where: { id: { in: eventIds } }, include: COURSE_REF }),
    prisma.course.findMany({ where: playedOnByAny(eventIds) }),
    prisma.tee.findMany({ where: { course: playedOnByAny(eventIds) }, include: TEE_CARD }),
    // What each round was actually played off, where it has been frozen. This
    // is the point of the freeze: a differential must be computed from the
    // handicap in force ON THE DAY, not from whatever the roster says now.
    prisma.roundHandicap.findMany({
      where: { stageId: { in: stageIds }, playerId: { in: playerIds } },
      select: { stageId: true, playerId: true, frozen: true, frozenExact: true, override: true },
    }),
  ]);

  // The flights these entries sit in, for the tee a DIVISION plays off.
  const groupIds = [...new Set(entries.map((p) => p.groupId).filter((g): g is string => !!g))];
  const groups = groupIds.length
    ? await prisma.group.findMany({ where: { id: { in: groupIds } }, select: { id: true, teeId: true } })
    : [];
  const flightTeeOf = new Map(groups.map((g) => [g.id, g.teeId]));

  const stageById = new Map(stages.map((s) => [s.id, s]));
  const eventById = new Map(events.map((e) => [e.id, e]));
  const venueById = new Map(venues.map((c) => [c.id, c]));
  const teeById = new Map(tees.map((t) => [t.id, t]));
  const frozenBy = new Map(frozen.map((r) => [`${r.stageId}:${r.playerId}`, r]));

  const rounds: RoundForRecord[] = [];

  // In the order the rounds stand in their event, which is how two on the same day stay (the record's sort is stable):
  // an event's undated rounds all file on its first day, and a query's rows arrive in no order.
  const positionOf = (stageId: string) => stageById.get(stageId)?.position ?? 0;
  for (const card of [...cards].sort((a, b) => positionOf(a.stageId) - positionOf(b.stageId))) {
    const stage = stageById.get(card.stageId);
    const entry = entryById.get(card.playerId);
    if (!stage || !entry) continue;

    const event = eventById.get(stage.eventId);
    if (!event) continue;

    const holes = holesPlayed(stage.holes);
    const venue = stage.courseId ? venueById.get(stage.courseId) ?? null : null;
    const resolved = courseForRound(venue, event);
    if (!resolved) continue;
    // THE ROUND'S card: what the competition was scored on, and so what a recorded pick-up was WRITTEN off.
    // The holes are capped on another, the card of the tees this player played (`handicapCardFor`, below).
    const scoredCard = applyNine(resolved, cleanNine(stage.nine), holes);

    /**
     * The tee this round was SCORED off, through the one resolver.
     *
     * This read `entry.teeId` alone. `Player.teeId` is only ever written from a
     * matched `preferredTee`, so in the ordinary club setup — rated tees, an
     * `Event.defaultTeeId`, and nobody carrying a personal tee — every entry
     * resolved to null, `teeRatingFor` returned no rating, and
     * `handicapRecordFrom` counted every card out. The screen said "N cards
     * found, 0 differentials" and no index was ever issued, however many
     * approved medals a member returned. That is not a defect in the feature;
     * it is the feature not existing for the default configuration.
     *
     * Under `teePolicy: "one"` — what the club-championship template sets — it
     * was wrong in the other direction: a stale personal tee was used to build
     * a differential for a round the whole field played off the default set.
     *
     * `teeIdFor` is what the board, the printed card and score entry all use,
     * so a differential now comes from the same tee the net score did.
     */
    /**
     * THE ROUND'S tees and course, walked as the board walks them
     * (`teeForPlay`: the round's own set, then the tournament's, then a set on
     * the course being played), not the tournament's alone. This handed the
     * resolver the tournament's default tees and judged "on this course" by
     * the tournament's course — so on a round played away the away tees were
     * refused and the home set was used: a 90 at Ardmore (74.0 / 135) went into
     * the record as 22.0 off Braid Hollow's whites, where the Rule gives 13.4
     * (`a-differential-is-from-the-tees-of-the-round.audit.test.ts`).
     *
     * A differential is a permanent record — it goes into the member's index
     * and stays — so a rating borrowed from another venue is the one place this
     * mistake cannot later be corrected by re-scoring.
     */
    /**
     * WHERE THE ROUND WAS PLAYED, and only a set THERE may rate it (Rule 5.1: the rating of the tees played).
     *
     * The round's course, the tournament's, its only venue, then the course of a set the committee named. An event
     * can name none after the fact: correcting a card and keeping the old one for played results, or deleting the
     * course, leaves the event its own card and no `courseId`. `tees` holds the venues of EVERY event this member
     * entered, so "the first set there is" was another tournament's. Where the club holds no set for the course
     * played, or nobody can say which course it was, the round is counted out as `unrated-tee`.
     */
    const namedTee = teeById.get(stage.teeId ?? "") ?? teeById.get(event.defaultTeeId ?? "");
    const playedAt = stage.courseId ?? event.courseId ?? soleVenueCourse(event)?.id ?? namedTee?.courseId ?? null;
    const teesThere = playedAt ? tees.filter((t) => t.courseId === playedAt) : [];
    const roundTee = teeForPlay(teesThere, { stageTeeId: stage.teeId, eventDefaultTeeId: event.defaultTeeId }, playedAt);
    const tee =
      teeById.get(
        teeIdFor(
          event.teePolicy ?? "own",
          entry.teeId,
          entry.groupId ? flightTeeOf.get(entry.groupId) ?? null : null,
          roundTee,
          (id) => teeById.get(id)?.courseId === playedAt,
          // The ladies' set at that course, for a woman nobody had put elsewhere —
          // the rung the board read on the day, so the record reads it too.
          ladiesTeeFor(entry.gender, ladiesTeeOn(teeById, playedAt)),
        ),
      ) ?? null;
    const rating = teeRatingFor(tee, holes);
    // The par and stroke index of the tees PLAYED, for the cap on each hole (Rule 3.1b), never the round's
    // where the set has its own.
    const cappedOn = handicapCardFor(resolved, tee, playedAt ?? undefined, cleanNine(stage.nine), holes);

    // What this player played off THAT DAY. The frozen value first, then the
    // committee's override, then the entry's own snapshot — the same order
    // `resolveRoundHandicap` uses everywhere else, so a differential cannot
    // disagree with the net score the board showed.
    const row = frozenBy.get(`${stage.id}:${entry.id}`);
    // Converted to the holes actually played before anything is computed from
    // it, exactly as `handicapsForRound` does. The raw column is a stored index
    // that may be a nine, and a nine handed to an eighteen-hole round is simply
    // the wrong number — it is not scaled by either path below.
    const index = indexForHoles(entry.handicap, entry.handicapType, holes);
    const memberCourse = rating ? courseHandicap(index, rating) : index;
    const played = resolveRoundHandicap({
      frozen: row?.frozen,
      override: row?.override,
      member: memberCourse,
    });

    /**
     * NO INDEX YET (Rule 3.1a). A player entered with none is stored with a handicap of 0, which is a scratch golfer's
     * index and not theirs. Asked of the ENTRY, which is what they had on the day, not of the member, who may have
     * been given one since. Strokes the committee gave for the round are a Course Handicap, not an index.
     */
    const indexed = hasIndex(entry);

    let strokes: (number | null)[] = [];
    try {
      const parsed: unknown = JSON.parse(card.strokes);
      // Valid JSON that is not a list (an object, a number) is as corrupt as invalid JSON, and
      // `pickedUpHoles` would throw on it: skipped the same way.
      if (!Array.isArray(parsed)) continue;
      strokes = parsed.map((v) => (typeof v === "number" ? v : null));
    } catch {
      // A corrupt card is not a round of zeros. Skipped entirely.
      continue;
    }

    rounds.push({
      // The event's own first day where the round has none, never `event.dates`: that is a sentence for a screen
      // ("12 Sep 2026" sorts before "2026-05-01"), and with neither the round is the oldest (H17 F8).
      playedOn: stage.playedOn || event.startOn || "",
      strokes,
      pars: cappedOn.pars,
      strokeIndex: cappedOn.strokeIndex,
      holes,
      courseHandicap: indexed ? played.handicap : null,
      tee: rating,
      // Row 16: the one rule for which approved cards feed a handicap, asked
      // of THIS round's format and basis (a legacy "stableford" basis is a points
      // round, as the boards read it) and THIS entry's standing.
      feed: feedsClubHandicap({ format: stage.format, scoringBasis: stage.scoringBasis, entryStatus: entry.status, country: member.organization.country }),
      /**
       * THE HOLES THIS CARD RECORDS AS PICKED UP: what the scorer said (`pickUpMarks`, A063), and where
       * nothing was said, a hole at the pick-up figure off the PLAYING handicap the card wrote it with (`playingHandicapInRound`,
       * the board's own pricing: this round's allowance, taken of the exact course handicap; no
       * strokes for the pars, which a points round never gives; no side figure, which is Best Ball's alone
       * and a Best Ball card never feeds). The record then counts each as a
       * hole picked up, net double bogey off the COURSE handicap above, never at the face value the
       * allowance lowered, and never as a missing hole ("A RECORDED PICK-UP" in
       * `domain/handicap-record.ts`). Only on a round whose card offers one.
       *
       * Off the ROUND'S card, not the tees' own: where nothing was said the figure is recognised by the par and
       * index it was WRITTEN with, and a pick-up is then counted on the tees' own card like every other hole.
       *
       * NO INDEX, NO GUESS: a pick-up then counts par + 5, and off the stored 0 the figure it would be read back
       * from is an ordinary double bogey. Guessed, every one a beginner HOLED would gain three strokes, so only a
       * hole the scorer said was picked up is one, and any other figure is a score.
       */
      pickedUp: !offersPickUp(stage.scoringBasis, stage.format)
        ? []
        : !indexed
          ? pickUpsOf(strokes, storedPickUpMarks(card.pickUpMarks, holes), () => null, true).pickedUp
          : pickedUpHoles(
              strokes,
              scoredCard.pars,
              scoredCard.strokeIndex,
              playingHandicapInRound(stage, row ? { ...row, sideAllowance: null } : null, {
                whole: memberCourse,
                exact: rating ? courseHandicapExact(index, rating) : index,
                parStrokes: NO_PAR_STROKES,
              }),
              holes,
              storedPickUpMarks(card.pickUpMarks, holes),
            ),
    });
  }

  return {
    memberId,
    current: member.handicap,
    maySuggest: maySuggestFor(member.handicapSource),
    cardsFound: cards.length,
    ...handicapRecordFrom(rounds),
  };
}
