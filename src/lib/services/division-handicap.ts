import "server-only";
import { prisma } from "../db";
import { playedOnBy } from "./courses";
import { EVENT_CARD, TEE_CARD, confirmedField, flightTeeByPlayer, roundCourseHandicaps, type FieldPlayer, type TeeWithCard } from "./handicaps";
import { firstPlayingRound } from "../domain/division-figure";
import type { CourseHandicaps } from "../domain/handicap";

/**
 * THE WHOLE CONFIRMED FIELD'S DIVISION FIGURES: each player's Course Handicap for the tees they play
 * in the FIRST PLAYING ROUND, exact and whole (`.exact(id)`, `.get(id)`). Read a player's figure with
 * `divisionFigure(figures, player)`, never `.get` (the Golf Pro's ruling 3; `domain/division-figure.ts`).
 *
 * Nothing new in the arithmetic: it is `roundCourseHandicaps`, the chain every round is priced
 * through, handed the first playing round. So the tee walks round -> tournament -> the first set on
 * the round's course (`teeForPlay`), each player's set is `teeIdFor` at all three levels and the
 * ladies' default, the par is the card's, and the round's own `holes` makes it a nine or an eighteen
 * for every player alike. What it does NOT read, on purpose: a committee's figure for one round and
 * the freeze. Those are a round's price, and a division is the roster's.
 *
 * THE ONE ANSWER TO WHICH TEES A DIVISION FIGURE IS WORKED OFF: the first playing round's
 * (`firstPlayingRound`), walked through the chain that round's own cards are priced by, so a flight is
 * never made off a set its round is not played from. Its caller: the flights, `regenerateGroupsAndSchedule`
 * (fault H, 22 Dec 2026: with two courses ticked and none named they were made off the first set in the
 * list, rated or not; 20.6 off A White was placed on 21, his bare index, where 22 is his Course Handicap).
 * Still to move to it (5b, 5c): the round-robin cut's new flights (`inTheTableCut`, the stored index)
 * and the board's tie-break.
 */
export async function divisionHandicaps(eventId: string): Promise<CourseHandicaps> {
  const [event, rounds, tees, field, flightTeeOf] = await Promise.all([
    prisma.event.findUnique({
      where: { id: eventId },
      select: { defaultTeeId: true, teePolicy: true, ...EVENT_CARD },
    }),
    prisma.stage.findMany({
      where: { eventId },
      orderBy: { position: "asc" },
      select: { type: true, position: true, holes: true, teeId: true, courseId: true },
    }),
    prisma.tee.findMany({
      // This tournament's courses only, as every reader of a rating.
      where: { course: playedOnBy(eventId) },
      include: TEE_CARD,
      orderBy: [{ position: "asc" }],
    }),
    confirmedField(eventId),
    flightTeeByPlayer(eventId),
  ]);
  return divisionFiguresOf({ tees, rounds, event, field, flightTeeOf });
}

/** A round as the division figure needs it: which comes first, and where, off what and over how many holes it is played. */
export type DivisionRound = { type: string; position: number; holes: number; teeId: string | null; courseId: string | null };

/**
 * THE SAME, PURE, from rows already loaded: the one place that decides which round, and so which tees, a division
 * figure is worked off. `divisionHandicaps` is this over the database; `matrix.test.ts` holds it to the Rule.
 */
export function divisionFiguresOf(args: {
  /** Every set at the tournament's courses, with its card (`TEE_CARD`): the first round's course picks its own. */
  tees: TeeWithCard[];
  /** Every stage, in any order: `firstPlayingRound` finds the first by position. */
  rounds: readonly DivisionRound[];
  event: Parameters<typeof roundCourseHandicaps>[0]["event"];
  /** The confirmed field (`confirmedField`): who is ordered, and whose lowest par is played. */
  field: readonly FieldPlayer[];
  flightTeeOf: Map<string, string | null>;
}): CourseHandicaps {
  const { tees, rounds, event, field, flightTeeOf } = args;
  return roundCourseHandicaps({
    tees,
    players: field,
    field,
    flightTeeOf,
    stage: firstPlayingRound(rounds),
    event,
  });
}
