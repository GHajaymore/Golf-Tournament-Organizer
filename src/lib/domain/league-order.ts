import type { TiebreakerKey } from "./types";
import { placeByPointsThenSteps, type LevelStep } from "./level-places";

/**
 * WHERE TWO CLUBS LEVEL ON POINTS FINISH, DECIDED BY THE COMMITTEE'S OWN
 * CHAIN RATHER THAN BY THE ALPHABET.
 *
 * The tournament already holds one — `Event.tiebreakers`, set on Scoring &
 * rules, and `rankPlayers` applies it to PLAYERS. The league table was
 * written without it and fell back to the club's name, so a four-way tie at
 * the top of a twelve-club league seeded the play-offs alphabetically. A club
 * that wins its meetings and a club that does not are not separated by being
 * called Ashridge.
 *
 * NOT EVERY KEY MEANS SOMETHING TO A CLUB, and the ones that do not decide
 * NOTHING rather than being reinterpreted:
 *
 *   head-to-head        the meeting between these two clubs, if they have met
 *   most-wins           meetings won outright
 *   win-percentage      meetings won as a share of meetings played
 *   holes-won-ratio     holes won minus holes lost, across every pairing
 *   fewest-holes-lost   the defensive twin of the above
 *   toughest-N          a countback on ONE player's card; a club fields
 *                       twelve, so there is no such record to compare
 *   lower-handicap      a club has no handicap
 *
 * Skipping is the same behaviour the player chain already has for a countback
 * with no stroke index: the key decides nothing and the next one is asked.
 * Pure — ids, numbers and the chain in, an ordering out.
 */

export interface ClubRecord {
  clubId: string;
  name: string;
  points: number;
  played: number;
  /** Meetings won outright. A halved meeting counts to neither side. */
  won: number;
  holesWon: number;
  holesLost: number;
}

/**
 * The meetings, as "who beat whom" — for head-to-head.
 *
 * Keyed club id to club id, worth 1 for a win, -1 for a loss and 0 for a
 * halved meeting. Two clubs who never met is an absence, and absence is what
 * makes head-to-head decide nothing.
 */
export type HeadToHead = Map<string, Map<string, number>>;

/** Whether this tiebreaker says anything about a club at all. */
export function meansSomethingForAClub(key: TiebreakerKey): boolean {
  return (
    key === "head-to-head" ||
    key === "most-wins" ||
    key === "win-percentage" ||
    key === "holes-won-ratio" ||
    key === "fewest-holes-lost"
  );
}

/**
 * One step of the chain as a figure per club, higher is better
 * (`LevelStep`). Head-to-head is the clubs' MINI-LEAGUE among the group being
 * separated — meetings won less meetings lost against only those clubs — and
 * is re-asked of any part it leaves level.
 *
 * It was the pair's own meeting inside a sort comparator until 2026-11-07:
 * three clubs level on points that beat each other in a circle made the
 * comparator intransitive, and the table — and the play-off seeding read off
 * it — came out in whatever order `Array.sort` reached.
 */
function stepOn(key: TiebreakerKey, h2h: HeadToHead): LevelStep<ClubRecord> {
  const own = (figure: (c: ClubRecord) => number): LevelStep<ClubRecord> => ({ score: figure, regroup: false });
  switch (key) {
    case "head-to-head":
      return {
        // Their meetings with the others in the group: 1 beat, -1 lost, 0 halved or never met.
        score: (c, group) =>
          group.reduce((sum, o) => (o.clubId === c.clubId ? sum : sum + (h2h.get(c.clubId)?.get(o.clubId) ?? 0)), 0),
        regroup: true,
      };
    case "most-wins":
      return own((c) => c.won);
    case "win-percentage":
      return own((c) => (c.played > 0 ? c.won / c.played : 0));
    case "holes-won-ratio":
      return own((c) => c.holesWon - c.holesLost);
    case "fewest-holes-lost":
      return own((c) => -c.holesLost);
    default:
      // A countback or a handicap: nothing about a club to compare.
      return own(() => 0);
  }
}

/** A club in the table with the place the chain gives it. */
export interface PlacedClub {
  row: ClubRecord;
  /**
   * 1, 2, 2, 4: clubs share a place ONLY where points and the whole chain
   * could not separate them (Golf Pro, RULING FB4, 8 Dec 2026). A table prints
   * these places, never places recomputed on points alone.
   */
  place: number;
}

/**
 * THE CLUBS' PLACES: points, then the committee's chain, applied to the whole
 * group level on points the way the players' table applies it
 * (`placeByPointsThenSteps`, domain/level-places.ts): one rule for a cycle,
 * whoever is being ranked.
 *
 * The name orders the clubs INSIDE a shared place and nothing else: it is a
 * display order, not a place. Whether a shared place matters at the play-off
 * line is `clubLineOutcome`'s question (domain/league-line.ts), and there the
 * committee decides, never the alphabet (RULING FB2).
 *
 * `h2h` arrives already summed over every meeting (RULING FB1); building it is
 * the service's job.
 */
export function placeClubs(
  rows: readonly ClubRecord[],
  chain: readonly TiebreakerKey[],
  h2h: HeadToHead,
): PlacedClub[] {
  const steps = chain.filter(meansSomethingForAClub).map((key) => stepOn(key, h2h));
  const byName = (a: ClubRecord, b: ClubRecord) => a.name.localeCompare(b.name);
  return placeByPointsThenSteps([...rows].sort(byName), (c) => c.points, steps, byName);
}

/**
 * The league table's order: `placeClubs`' rows, in their places.
 *
 * Inside a place the chain could not split, the clubs are listed by name, so
 * a list has a stable order; the place itself is shared (`placeClubs`).
 */
export function orderClubs(
  rows: readonly ClubRecord[],
  chain: readonly TiebreakerKey[],
  h2h: HeadToHead,
): ClubRecord[] {
  return placeClubs(rows, chain, h2h).map(({ row }) => row);
}

/**
 * What the screen says decided the order, in the committee's own words.
 *
 * Only the keys that can actually separate two clubs, so a league whose chain
 * is all countbacks is told the truth: nothing after the points.
 */
export function clubOrderNote(chain: readonly TiebreakerKey[], label: (k: TiebreakerKey) => string): string {
  const useful = chain.filter(meansSomethingForAClub);
  if (useful.length === 0) return "Ranked on points. Clubs level on points are listed by name.";
  return `Ranked on points, then ${useful.map(label).join(", then ").toLowerCase()}, then by name.`;
}
