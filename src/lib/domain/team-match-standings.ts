import { storedMatchStart } from "./match";
import { nassauPointsWaitingWords, readResultOnly } from "./result-only";
import type { HoleResult } from "./types";
import {
  finishedPairingPoints,
  forfeitingSide,
  nassauPointsWaiting,
  pairingFinished,
  pairingHolesWon,
  pairingWinner,
  type LeaguePointsSystem,
  type PairingCard,
} from "./league-meeting";

/**
 * A ROUND ROBIN OF TEAM MATCHES, RANKED ON THE MATCHES.
 *
 * A four-ball round robin was ranked on stroke totals, because `boardKind`
 * asks the FORMAT and a team format lands on the team stroke board whatever
 * stage it is on. Measured 2026-09-22 on a fixture built so the two answers
 * differ — a side winning holes 1-10 and blowing up on the 18th:
 *
 *     Four-Ball · 2 sides · lowest net wins.
 *     1  lower-total       72   E
 *     2  wins-the-match    77
 *
 * The side that won 10&8 is second, and every match result in the round is
 * thrown away. Singles match play has had a match-points board all along.
 *
 * NOTHING ABOUT THE GOLF IS NEW HERE, which is the point. Ajay's ruling when
 * asked how far to take it: "go with what other golf club do and what is the
 * standard (plus customization)". So:
 *
 *   - `pairingPoints` decides what a match is worth. It already implements the
 *     four systems a club picks between, already scores a closeout on the
 *     holes actually walked, and is already what the interclub league uses.
 *   - the DEFAULT is "match" — one point a win, a half each for a half —
 *     which `league-meeting.ts` calls "the simplest" and is what a club does
 *     when nobody has said otherwise.
 *   - a club that HAS said otherwise keeps their answer, because the system is
 *     an argument rather than a constant.
 *
 * Pure: it takes resolved matches and returns rows. No Prisma, no clock — the
 * same shape `league-meeting.ts` holds to, and what lets every combination be
 * swept without a database.
 */
export interface TeamMatchPairing extends PairingCard {
  /** The two sides. Empty means the match is not between two teams. */
  teamAId: string;
  teamBId: string;
}

export interface TeamMatchStanding {
  teamId: string;
  /** Matches with a result in them. An undrawn pairing counts for nobody. */
  played: number;
  wins: number;
  halved: number;
  losses: number;
  /** Holes won less holes lost, across the matches actually played. */
  holesDiff: number;
  points: number;
  /**
   * This side's pairings WAITING on a Final result's Nassau nines, a sentence each. Such a pairing is not finished, so it
   * is in no column until the nines are added, and the points are not complete while one is here.
   */
  waiting: string[];
  rank: number;
}

/**
 * A STORED MATCH AS THE PAIRS' TABLE READS IT. The caller has already held a result in dispute off the board
 * (`onBoard`), which blanks its holes, so a Final result's mark lapses with them. `wentOff` is where the tee sheet
 * says the group started (`startHoleOfMatch`).
 */
export function teamMatchPairingFromRow(
  row: { teamAId: string; teamBId: string; holes: string; resultOnly: string; forfeitedBy: string },
  /** `weekHoles`: how many holes the round is, which a match nobody has started cannot say (`PairingCard`). */
  round: { wentOff: number; roundClosed: boolean; rule: PairingCard["rule"]; weekHoles: number },
): TeamMatchPairing {
  let holes: HoleResult[] = [];
  try {
    holes = JSON.parse(row.holes) as HoleResult[];
  } catch {
    // An unreadable card is not a finished match, and a throw here would take the whole board down over one row.
    holes = [];
  }
  return {
    teamAId: row.teamAId,
    teamBId: row.teamBId,
    holes,
    startHole: storedMatchStart(holes, round.wentOff),
    roundClosed: round.roundClosed,
    rule: round.rule,
    forfeitedBy: forfeitingSide(row),
    weekHoles: round.weekHoles,
    resultOnly: readResultOnly(row),
  };
}

/**
 * Ranked sides, best first.
 *
 * A pairing counts only once `pairingFinished` says so, and then in every
 * column at once (Golf Pro, 8 Dec 2026). Underneath it, `matchIsOver` rather
 * than `resolveMatch().complete`: an empty card has no
 * holes left to play, so `resolveMatch` calls it complete AND halved — which
 * would hand half a point to both sides of every pairing nobody has started.
 * That is the same trap `pairingPoints` documents, and the reason a freshly
 * drawn round robin showed every player on one point.
 */
export function teamMatchStandings(
  teamIds: readonly string[],
  pairings: readonly TeamMatchPairing[],
  system: LeaguePointsSystem = "match",
  matchBonus?: number,
  /** The pairs whose opponents were not put up (`unopposedPairs`), each with what its win pays: Played 1, Won 1. */
  unopposed: ReadonlyArray<{ teamId: string; points: number }> = [],
): TeamMatchStanding[] {
  const blank = (): Omit<TeamMatchStanding, "teamId" | "rank"> => ({
    played: 0,
    wins: 0,
    halved: 0,
    losses: 0,
    holesDiff: 0,
    points: 0,
    waiting: [],
  });
  const acc = new Map<string, ReturnType<typeof blank>>();
  for (const id of teamIds) acc.set(id, blank());
  const of = (id: string) => {
    if (!acc.has(id)) acc.set(id, blank());
    return acc.get(id)!;
  };

  for (const p of pairings) {
    if (!p.teamAId || !p.teamBId) continue;
    const a = of(p.teamAId);
    const b = of(p.teamBId);

    // Nothing from a pairing still on the course: Points never stand beside Played 0.
    const [pa, pb] = finishedPairingPoints(p, system, matchBonus);
    a.points += pa;
    b.points += pb;

    if (!pairingFinished(p, system)) {
      const waits = nassauPointsWaitingWords(nassauPointsWaiting(p, system));
      if (waits) {
        a.waiting.push(waits);
        b.waiting.push(waits);
      }
      continue;
    }

    a.played += 1;
    b.played += 1;
    const winner = pairingWinner(p, system);
    if (winner === "A") {
      a.wins += 1;
      b.losses += 1;
    } else if (winner === "B") {
      b.wins += 1;
      a.losses += 1;
    } else {
      a.halved += 1;
      b.halved += 1;
    }
    // Holes won less holes lost, up to the closeout whichever rule pays the points: holes played on after a match was
    // won have never been in this column.
    const won = pairingHolesWon({ ...p, rule: "to-the-closeout", startHole: p.rule === "whole-card" ? 1 : p.startHole });
    a.holesDiff += won.a - won.b;
    b.holesDiff += won.b - won.a;
  }

  for (const u of unopposed) {
    const side = of(u.teamId);
    side.played += 1;
    side.wins += 1;
    side.points += u.points;
  }

  const rows = [...acc.entries()].map(([teamId, r]) => ({ teamId, ...r, rank: 0 }));
  /**
   * Points, then the holes. A club separating two sides level on points looks
   * at the matches themselves before anything else, and the holes are what the
   * matches produced — the same countback order `league-order.ts` uses.
   *
   * A side that has played NOTHING sorts last whatever its points say, so a
   * round nobody has started does not crown somebody on zero.
   */
  rows.sort((x, y) => {
    if ((x.played === 0) !== (y.played === 0)) return x.played === 0 ? 1 : -1;
    return y.points - x.points || y.holesDiff - x.holesDiff;
  });

  let rank = 0;
  let seen = 0;
  let last: string | null = null;
  for (const r of rows) {
    seen += 1;
    const key = `${r.points}|${r.holesDiff}|${r.played === 0}`;
    // Sides level on the figures share a place, and the next side takes the
    // place its position deserves — 1, 1, 3 rather than 1, 1, 2.
    if (key !== last) rank = seen;
    last = key;
    r.rank = rank;
  }
  return rows;
}
