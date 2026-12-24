import { endOfClubDay } from "../src/lib/domain/club-clock";

/**
 * A DAY OF PLAY THAT LASTS THE WHOLE SPEC, whatever the clock does meanwhile.
 *
 * Suspend play is offered on a day of play only, and a shared fixture's rounds are not today's, so a spec says a score went on today, as
 * `markScoreDay` records it. That line is good until the club's midnight: on 24 Dec 2026 `play-suspended.spec.ts` wrote it at 23:59, its
 * next test opened the tee sheet at 00:00:07, and the event read Between rounds with no Suspend play. A round's day is its LAST line, so
 * one round cannot hold both days: the first open round is given today, and the second the club's next day, from its first instant.
 * Until midnight the second line says nothing. Held to `playDayOf` by `fixture-day-of-play-crosses-midnight.test.ts`.
 *
 * `now` is TOLD, never read here.
 */
export function dayOfPlayLines(zone: string, rounds: readonly [string, string], now: Date): { detail: string; createdAt: Date }[] {
  return [
    { detail: rounds[0], createdAt: now },
    { detail: rounds[1], createdAt: endOfClubDay(zone, now) },
  ];
}
