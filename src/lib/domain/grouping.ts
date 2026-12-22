// Flight formation. Each rule pursues a genuinely different objective, so
// Balanced / Handicap divisions / Spread by handicap / By seeding / Random /
// Manual produce distinct flights.

import type { FormationRule, Group, Player } from "./types";

export interface FlightConfig {
  /** auto = ~4 players/flight; count = a fixed number of flights; perFlight = a target size. */
  mode: "auto" | "count" | "perFlight";
  value?: number;
}

/**
 * Number of flights for a field, honoring the organizer's configuration.
 *
 * Never more flights than the field can fill two-a-side. A flight of one is a
 * player with nobody to play, and a round robin drawn across such flights
 * produces NO MATCHES AT ALL — silently, with nothing on any screen to say so.
 *
 * The auto rule was `max(2, round(n / 4))`: a floor of two flights that never
 * checked there were two players. Two entrants became two flights of one and
 * zero matches; three became flights of 2 and 1, with the odd player stranded
 * for the whole tournament. Small fields are not exotic — a four-ball, a
 * play-off, a society's first outing all start here.
 *
 * `cut.ts` already refuses to leave a flight of one when it reforms the field
 * after a cut, on the stated grounds that a slightly larger flight beats one
 * nobody can play in. This is that same rule, applied where the field is first
 * drawn rather than only where it is redrawn.
 */
export function flightCountFor(
  playerCount: number,
  config: FlightConfig = { mode: "auto" },
  rule?: FormationRule,
): number {
  return flightPlanFor(playerCount, config, rule).drawn;
}

export interface FlightPlan {
  /** Flights actually drawn. */
  drawn: number;
  /** Flights the setting called for, before the "nobody plays alone" limit. */
  asked: number;
  /** Players in each flight drawn. */
  sizes: number[];
  /** Said where the press was when the setting was not honoured; null when nothing needs saying. */
  reason: string | null;
}

const flightsWord = (n: number): string => `${n} flight${n === 1 ? "" : "s"}`;

/**
 * THE FLIGHTS A FIELD IS DRAWN INTO, AND WHY (Golf Pro ruling 4, 8 Dec 2026). The flight setting is a
 * request and the draw is the result: three players asking for two flights get ONE flight of three,
 * never 2 + 1 (a player with nobody to play) and never a refusal, and the reason is carried beside the
 * count. `flightCountFor` is this function's `drawn`.
 *
 * `reason` is null when the count asked is the count drawn, and when nothing was asked (auto). One
 * player is the exception: said whatever was asked, because a field of one is worth a word.
 */
export function flightPlanFor(
  playerCount: number,
  config: FlightConfig = { mode: "auto" },
  rule?: FormationRule,
): FlightPlan {
  if (playerCount <= 0) return { drawn: 0, asked: 0, sizes: [], reason: null };

  let asked: number;
  let askedWords: string | null = null;
  if (rule === "divisions" && config.mode === "auto") {
    /**
     * DIVISIONS ARE PRIZE BANDS, NOT PLAYING GROUPS. "About four a flight" is
     * right for a round robin, where a flight is who you play; a medal
     * divided by handicap splits the field for prizes, and a club runs one,
     * two or three of those — never ten divisions of four.
     */
    asked = divisionCountFor(playerCount);
  } else if (config.mode === "count" && config.value) {
    asked = Math.max(1, Math.round(config.value));
    askedWords = `You asked for ${flightsWord(asked)}.`;
  } else if (config.mode === "perFlight" && config.value) {
    const per = Math.max(2, Math.round(config.value));
    asked = Math.max(1, Math.ceil(playerCount / per));
    askedWords = `You asked for ${per} players a flight.`;
  } else {
    asked = Math.max(2, Math.round(playerCount / 4));
  }

  // At most one flight per pair of players. A lone entrant still gets a single
  // flight — there is nowhere else to put them — but nobody else is ever left
  // in one on their own.
  const playable = Math.max(1, Math.floor(playerCount / 2));
  const drawn = Math.max(1, Math.min(asked, playable));
  const sizes = flightSizes(playerCount, drawn);

  let reason: string | null = null;
  if (askedWords !== null && (drawn !== asked || playerCount === 1)) {
    const result = sizes.every((x) => x === sizes[0])
      ? `${flightsWord(drawn)} of ${sizes[0]}`
      : `${flightsWord(drawn)}: ${sizes.join(" and ")}`;
    if (playerCount === 1) {
      reason = `${askedWords} With 1 player there is one flight of 1.`;
    } else if (asked <= playerCount) {
      // Flights of one would have been drawn: 2a - n of them.
      const alone = 2 * asked - playerCount;
      reason = `${askedWords} With ${playerCount} players ${alone === 1 ? "one" : alone} would be left alone, so this is ${result}.`;
    } else {
      reason = `${askedWords} With ${playerCount} players a flight needs at least two, so this is ${result}.`;
    }
  }
  return { drawn, asked, sizes, reason };
}

/**
 * How many handicap divisions a field of this size is split into when the
 * organizer has not said: one under sixteen players, two under thirty-two,
 * three above — the shape of a club medal's Division 1, 2 and 3.
 */
export function divisionCountFor(playerCount: number): number {
  if (playerCount < 16) return 1;
  if (playerCount < 32) return 2;
  return 3;
}

/**
 * THE FLIGHTS A NEW TOURNAMENT IS DRAWN UNDER, from what its rounds are
 * (Ajay, 2026-09-28, left to my recommendation: "flights by handicap for
 * stroke/Stableford").
 *
 * A medal or Stableford field is divided the way clubs divide one — lowest
 * handicaps in the first division — because there a flight is a prize band.
 * Anything with an opponent keeps `balanced`: there a flight is who you play,
 * and even flights are the point. Team formats keep it too; a side's strength
 * is not one handicap.
 */
export function defaultFormationRule(
  rounds: ReadonlyArray<{ headToHead: boolean; engine: string | undefined }>,
): FormationRule {
  if (rounds.length === 0) return "balanced";
  const individualStrokes = rounds.every(
    (r) => !r.headToHead && (r.engine === "stroke" || r.engine === "stableford" || r.engine === "modified-stableford"),
  );
  return individualStrokes ? "divisions" : "balanced";
}

/** Legacy alias. */
export const groupCountFor = (n: number): number => flightCountFor(n);

/**
 * Even-as-possible flight capacities (earlier flights absorb the remainder).
 *
 * Exported because the tee-sheet draw needs the same arithmetic. Grouping off
 * the leaderboard used to chunk the board into fixed slices of its own and had
 * no idea this existed, which is how the same screen offered five rules and
 * one of them drew a five-ball.
 */
export function flightSizes(n: number, count: number): number[] {
  const base = Math.floor(n / count);
  const rem = n % count;
  return Array.from({ length: count }, (_, i) => base + (i < rem ? 1 : 0));
}

/** What the app calls the flight in place `i` when it makes the flights: "A", "B", … whatever it was called before. */
export const flightName = (i: number): string => {
  let n = i;
  let s = "";
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
};

/** Serpentine distribution of a pre-sorted list: 0,1,…,c-1,c-1,…,1,0. */
function snake(ids: string[], count: number): string[][] {
  const buckets: string[][] = Array.from({ length: count }, () => []);
  let idx = 0;
  let dir = 1;
  for (const id of ids) {
    buckets[idx].push(id);
    idx += dir;
    if (idx >= count) {
      idx = count - 1;
      dir = -1;
    } else if (idx < 0) {
      idx = 0;
      dir = 1;
    }
  }
  return buckets;
}

/** Composite ability score in [0,1] from handicap (60%) and seed/ranking (40%). */
function strengthOf(p: Player, hMin: number, hMax: number, sMin: number, sMax: number): number {
  const hs = hMax > hMin ? (hMax - p.handicap) / (hMax - hMin) : 0.5;
  const ss = sMax > sMin ? (sMax - p.seed) / (sMax - sMin) : 0.5;
  return 0.6 * hs + 0.4 * ss;
}

/** Every way a field can be divided into flights. The save accepts these and no others. */
export const FORMATION_RULES: FormationRule[] = ["balanced", "handicap", "divisions", "seeding", "random", "manual"];

/**
 * Whether a rule draws the flights off HANDICAPS.
 *
 * The question the unrated-tees warning has to ask: a draw on handicaps is a
 * draw on Course Handicaps, so tees without a rating make it quietly uneven.
 * That warning named one rule — "handicap" — when three read them, so a club
 * putting its medal into divisions off unrated tees was told nothing. Pinned
 * to what `formGroups` does in
 * `the-draw-warning-knows-every-handicap-draw.test.ts`.
 */
export function formationReadsHandicap(rule: string): boolean {
  return rule === "handicap" || rule === "divisions" || rule === "balanced";
}

/**
 * Form flights from players by the chosen rule.
 *  - divisions: sort by handicap, cut into bands (Division A = lowest handicaps).
 *  - handicap: sort by handicap, snake-draft (comparable handicap spread per flight).
 *  - seeding:  sort by seed, snake-draft (1,8,9,16… seeding distribution).
 *  - balanced: greedy min-sum partition on a composite ability score, so each
 *              flight's *total strength* is near-equal — competitively balanced.
 *  - random:   shuffle, then deal evenly.
 *  - manual:   roster order, chunked (drag-and-drop reassignment to follow).
 */
export function formGroups(
  players: Player[],
  rule: FormationRule,
  config: FlightConfig = { mode: "auto" },
  makeId: (index: number) => string = (i) => `group-${i}`,
  rng: () => number = Math.random,
): Group[] {
  const n = players.length;
  const count = flightCountFor(n, config, rule);
  if (count === 0) return [];

  let buckets: string[][];

  if (rule === "divisions") {
    // Lowest handicaps first, cut into even bands: Division A is the lowest
    // band. Level handicaps keep seed order, so a redraw is stable.
    const sorted = [...players].sort((a, b) => a.handicap - b.handicap || a.seed - b.seed);
    buckets = [];
    let k = 0;
    for (const size of flightSizes(n, count)) {
      buckets.push(sorted.slice(k, k + size).map((p) => p.id));
      k += size;
    }
  } else if (rule === "manual") {
    const sizes = flightSizes(n, count);
    buckets = [];
    let k = 0;
    for (const size of sizes) {
      buckets.push(players.slice(k, k + size).map((p) => p.id));
      k += size;
    }
  } else if (rule === "random") {
    const shuffled = [...players];
    for (let i = shuffled.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    buckets = Array.from({ length: count }, () => [] as string[]);
    shuffled.forEach((p, i) => buckets[i % count].push(p.id));
  } else if (rule === "balanced") {
    const hs = players.map((p) => p.handicap);
    const ss = players.map((p) => p.seed);
    const hMin = Math.min(...hs);
    const hMax = Math.max(...hs);
    const sMin = Math.min(...ss);
    const sMax = Math.max(...ss);
    const scored = players
      .map((p) => ({ p, s: strengthOf(p, hMin, hMax, sMin, sMax) }))
      .sort((a, b) => b.s - a.s);
    const flights = flightSizes(n, count).map((cap) => ({ ids: [] as string[], sum: 0, cap }));
    for (const { p, s } of scored) {
      let best = -1;
      for (let i = 0; i < flights.length; i += 1) {
        if (flights[i].ids.length >= flights[i].cap) continue;
        if (best < 0 || flights[i].sum < flights[best].sum) best = i;
      }
      flights[best].ids.push(p.id);
      flights[best].sum += s;
    }
    buckets = flights.map((f) => f.ids);
  } else {
    // handicap | seeding
    const sorted = [...players].sort((a, b) =>
      rule === "seeding" ? a.seed - b.seed : a.handicap - b.handicap,
    );
    buckets = snake(
      sorted.map((p) => p.id),
      count,
    );
  }

  return buckets.map((playerIds, i) => ({ id: makeId(i), name: flightName(i), playerIds }));
}

/** Average handicap of a flight, rounded to one decimal (for display). */
export function groupAvgHandicap(group: Group, byId: Map<string, Player>): number {
  if (group.playerIds.length === 0) return 0;
  const sum = group.playerIds.reduce((acc, id) => acc + (byId.get(id)?.handicap ?? 0), 0);
  return Math.round((sum / group.playerIds.length) * 10) / 10;
}
