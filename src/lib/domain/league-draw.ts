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

/** Under a pair the draw left with nobody to play, which wins nothing for it (ruling 12, 14 Dec 2026). */
export const WAITS_FOR_AN_OPPONENT = "Waiting for an opponent. It scores nothing until one is named.";

/** The week's page, before the draw and after it (ruling 10(b)). */
export const sitsOutWords = (club: string): string => `${club} sits out this week`;

/** A match of a drawn week, as the rules below read it. */
export interface DrawnLeagueMatch {
  id: string;
  teamAId: string;
  teamBId: string;
  /** One number a meeting, so a meeting's four-balls sort together. */
  round: number;
}
type Sides = Pick<DrawnLeagueMatch, "teamAId" | "teamBId">;

/** The two clubs a match is between, or null when it is not between two. */
function clubsOfMatch(m: Sides, clubOf: ReadonlyMap<string, string>): [string, string] | null {
  const [a, b] = [clubOf.get(m.teamAId), clubOf.get(m.teamBId)];
  return a && b && a !== b ? [a, b] : null;
}

/** WHO EACH CLUB MEETS in a week as it was drawn: a meeting IS the matches between two clubs. */
export function clubsMet(drawn: readonly Sides[], clubOf: ReadonlyMap<string, string>): Map<string, string> {
  const met = new Map<string, string>();
  for (const m of drawn) {
    const clubs = clubsOfMatch(m, clubOf);
    if (!clubs) continue;
    met.set(clubs[0], clubs[1]);
    met.set(clubs[1], clubs[0]);
  }
  return met;
}

/**
 * THE CLUBS WHOSE OWN MEETING HAS A SCORE (ruling 8, 14 Dec 2026). A league fixture is one match between two clubs, and its
 * team sheet closes when that fixture tees off: another fixture's first score on Thursday cannot close Friday's.
 *
 * `scored` is every pair with a score of any kind, on a match or on a card. One closes the meeting for both clubs, and for
 * every pair in it. A club with no match this week has no meeting to have begun.
 */
export function clubsUnderWay(drawn: readonly Sides[], clubOf: ReadonlyMap<string, string>, scored: Iterable<string>): Set<string> {
  const begun = new Set([...scored].flatMap((id) => clubOf.get(id) ?? []));
  return new Set(
    drawn.flatMap((m) => {
      const clubs = clubsOfMatch(m, clubOf);
      return clubs && clubs.some((c) => begun.has(c)) ? clubs : [];
    }),
  );
}

export interface WeekToDraw {
  /** The meetings to draw now, each with the number its matches carry. */
  open: { clubs: [string, string]; round: number }[];
  /** The matches drawn before that go. */
  discard: string[];
  /** The matches that stay, because their meeting has a score, a hole picked up or a pair recorded as not turning up. */
  kept: number;
}

/**
 * WHAT A PRESS OF DRAW THIS WEEK DRAWS (ruling 8). With no score in the week, all of it, from `meetings` (the rotation, or
 * the play-off bracket). Once one meeting has a score that meeting stands as it is, and the others are drawn again.
 *
 * WHICH CLUBS MEET IS FIXED BY THE WEEK'S FIRST SCORE: from then on the matches say who meets whom, not the rotation, which
 * moves when a club joins the league. The rotation is asked only for two clubs that are in no match yet.
 */
export function meetingsToDraw(input: {
  meetings: readonly [string, string][];
  drawn: readonly DrawnLeagueMatch[];
  clubOf: ReadonlyMap<string, string>;
  /** The clubs whose meeting stands: empty while nothing in the week has a score. */
  underWay: ReadonlySet<string>;
}): WeekToDraw {
  const { meetings, drawn, clubOf, underWay } = input;
  if (underWay.size === 0) {
    return { open: meetings.map((clubs, i) => ({ clubs, round: i + 1 })), discard: drawn.map((m) => m.id), kept: 0 };
  }
  const open: WeekToDraw["open"] = [];
  const discard: string[] = [];
  for (const m of drawn) {
    const clubs = clubsOfMatch(m, clubOf);
    if (!clubs || clubs.some((c) => underWay.has(c))) continue;
    discard.push(m.id);
    if (!open.some((o) => o.clubs.includes(clubs[0]))) open.push({ clubs, round: m.round });
  }
  const met = clubsMet(drawn, clubOf);
  let last = Math.max(...drawn.map((m) => m.round));
  for (const clubs of meetings) {
    if (met.has(clubs[0]) || met.has(clubs[1])) continue;
    last += 1;
    open.push({ clubs, round: last });
  }
  return { open, discard, kept: drawn.length - discard.length };
}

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
