import { roundRobinSchedule } from "./schedule";

/**
 * WHO PLAYS WHOM IN A LEAGUE WEEK.
 *
 * Two levels, and the generic team draw knows neither. `generateTeamMatches`
 * plays every side in a round against every other — right for a four-team
 * member-guest, and 2,556 matches for a twelve-club league week with six pairs
 * a club, including a club's pairs playing each other. So a league week is
 * drawn here instead:
 *
 *   1. THE CLUBS meet on a round-robin rotation across the weeks — the
 *      standard circle method, so N clubs meet everybody once in N-1 weeks
 *      (N weeks with a bye when N is odd), and a longer season goes round
 *      again in the same order.
 *   2. INSIDE A MEETING the pairs meet in the order the clubs listed them —
 *      first pair against first pair. That is the convention club software
 *      uses and what a captain means by "our top pair".
 *
 * Pure: ids in, pairings out.
 */

export interface LeagueWeek {
  /** The meetings this week, as [clubA, clubB]. */
  meetings: [string, string][];
  /** The club sitting out, when the league has an odd number. */
  bye: string | null;
}

/**
 * The meetings for one week of the rotation.
 *
 * `week` counts from zero. It wraps, so week N-1 of an N-club league (even N)
 * is week 0 again — the second time round.
 */
export function leagueWeekMeetings(clubIds: readonly string[], week: number): LeagueWeek {
  if (clubIds.length < 2) return { meetings: [], bye: clubIds[0] ?? null };
  const schedule = roundRobinSchedule([...clubIds]);
  const weeks = Math.max(...schedule.map((p) => p.round));
  const round = (((week % weeks) + weeks) % weeks) + 1;
  const meetings = schedule
    .filter((p) => p.round === round)
    .map((p): [string, string] => [p.aId, p.bId]);
  const playing = new Set(meetings.flat());
  const bye = clubIds.find((c) => !playing.has(c)) ?? null;
  return { meetings, bye };
}

/**
 * THE CLUB SITTING OUT A WEEK, or null: it plays nobody and gets nothing, and the screen says so (ruling 10(b)). Before
 * the draw it is the rotation's. Once the week is drawn it is the club with no match in it. Nobody rests with an even
 * number of clubs. `playing` are the clubs with a match this week.
 *
 * The clubs are the league's NOW: no week keeps the clubs it was drawn with. So where four clubs became five, the new one
 * reads as resting in the weeks before it joined. It had no match in them and gets nothing for them, so no figure moves.
 */
export function restingClub(clubIds: readonly string[], week: number, playing: ReadonlySet<string>): string | null {
  if (week < 0 || clubIds.length % 2 === 0) return null;
  const bye = leagueWeekMeetings(clubIds, week).bye;
  if (playing.size === 0 || (bye !== null && !playing.has(bye))) return bye;
  const idle = clubIds.filter((c) => !playing.has(c));
  return idle.length === 1 ? idle[0] : null;
}

/**
 * THE PAIRS OF ONE CLUB THAT WIN BECAUSE NOBODY WAS PUT UP AGAINST THEM (ruling 10(a), 14 Dec 2026; Rule 5.3a).
 *
 * Only where the league has said how many pairs a club puts up (`perClub`, `Event.leaguePairs`), and only up to that
 * number: the other club is short by `perClub` less the pairs it named, and no more than that. A pair put up beyond the
 * number has nobody to play and wins nothing. Nor does one while the other club has a pair with nobody to play as well:
 * those two can meet, so a club wins no more matches than the pairs it named beyond the other's. A club that put up nobody
 * at all has not lost: its meeting is still to be played. `own` and `other` are the two clubs' pairs in the order they
 * were listed; `drawn` is every pair with a match.
 */
export function unopposedPairs(
  own: readonly string[],
  other: readonly string[],
  drawn: ReadonlySet<string>,
  perClub: number,
): string[] {
  if (perClub <= 0 || own.length === 0 || other.length === 0) return [];
  return own.filter((id) => !drawn.has(id)).slice(0, Math.max(0, Math.min(perClub, own.length) - other.length));
}

const ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];
const ordinal = (n: number): string => {
  if (n <= ORDINALS.length) return ORDINALS[n - 1];
  const s = n % 100 >= 11 && n % 100 <= 13 ? "th" : n % 10 === 1 ? "st" : n % 10 === 2 ? "nd" : n % 10 === 3 ? "rd" : "th";
  return `${n}${s}`;
};

/**
 * What the draw says of it, and the meeting after it: "Hollow Pines have no third pair, so Northgate win that match."
 * `named` is how many pairs the short club put up; `wins` how many matches the other takes.
 */
export function noPairWords(short: string, named: number, other: string, wins: number): string {
  const missing = Array.from({ length: wins }, (_, i) => ordinal(named + i + 1));
  const which = missing.length <= 1 ? missing.join("") : `${missing.slice(0, -1).join(", ")} or ${missing[missing.length - 1]}`;
  return `${short} have no ${which} pair, so ${other} win ${wins === 1 ? "that match" : `those ${wins} matches`}.`;
}

/** The week's page, before the draw and after it (ruling 10(b)). */
export const sitsOutWords = (club: string): string => `${club} sits out this week`;

export interface MeetingDraw {
  /** Each four-ball, as [pair from club A, pair from club B]. */
  matches: [string, string][];
  /** Pairs with nobody to play, because the other club put up fewer. */
  unmatched: string[];
}

/**
 * First pair against first pair, and so on.
 *
 * A club short of pairs leaves the other club's extras without a match
 * rather than doubling somebody up — a pair playing two four-balls at once is
 * not a thing that happens on a shotgun — and says which, so the screen can
 * name them.
 */
export function drawMeeting(pairsA: readonly string[], pairsB: readonly string[]): MeetingDraw {
  const n = Math.min(pairsA.length, pairsB.length);
  const matches: [string, string][] = [];
  for (let i = 0; i < n; i += 1) matches.push([pairsA[i], pairsB[i]]);
  return { matches, unmatched: [...pairsA.slice(n), ...pairsB.slice(n)] };
}
