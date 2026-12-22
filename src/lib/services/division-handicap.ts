import "server-only";
import { prisma } from "../db";
import { playedOnBy } from "./courses";
import { EVENT_CARD, TEE_CARD, confirmedField, flightTeeByPlayer, roundCourseHandicaps } from "./handicaps";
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
 * No caller yet (row 5a). The draw, the round-robin cut and the board's tie-break move to it in 5b
 * and 5c; until then they order as they did.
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
  return roundCourseHandicaps({
    tees,
    players: field,
    field,
    flightTeeOf,
    stage: firstPlayingRound(rounds),
    event,
  });
}
