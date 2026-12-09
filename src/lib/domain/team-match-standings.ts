import { resolveMatch } from "./match";
import {
  finishedPairingPoints,
  forfeitThatCounts,
  nassauPointsWaiting,
  pairingFinished,
  type LeaguePointsSystem,
  type PairingSide,
} from "./league-meeting";
import { nassauPointsWaitingWords, readResultOnly, type ResultOnly } from "./result-only";
import type { HoleResult } from "./types";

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
export interface TeamMatchPairing {
  /** The two sides. Empty means the match is not between two teams. */
  teamAId: string;
  teamBId: string;
  /** Per-hole winner, as `matchHolesOffTheLow` returns it. */
  holes: HoleResult[];
  /**
   * The side that forfeited, "A" (teamAId) or "B" (teamBId), read off
   * `Match.forfeitedBy` by the caller; absent or null is no forfeit. A
   * forfeit finishes the pairing whatever the card says (`pairingFinished`).
   */
  forfeitedBy?: PairingSide | null;
  /**
   * Whether the organizer has closed the round (`Stage.closedAt`), which
   * finishes a Nassau whose players walked in once the overall match was won.
   * REQUIRED, so a caller cannot forget it: the pairs' table and the league
   * table must agree on a closed walk-in ("two panels, one question").
   */
  roundClosed: boolean;
  /**
   * A Final result rather than a card (`readResultOnly`); null for a card.
   * `pairingFinished` reads its Nassau nines as given, never the invented card.
   * REQUIRED, as `roundClosed` is, so a caller cannot forget it.
   */
  resultOnly: ResultOnly | null;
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
   * Pairings of this side's that are WAITING on a Final result's Nassau nines
   * nobody has given, one sentence each ("Not in the table yet. Waiting on
   * the front and back nine."). Such a pairing is not finished, so it puts
   * nothing in any column until the nines are added; its points are not
   * complete while any is here. Empty on a card and under every other system.
   */
  waiting?: string[];
  rank: number;
}

/**
 * A STORED MATCH ROW AS THE PAIRS' TABLE READS IT — on every load, so after a
 * reload too (`teamMatchBoard`). The caller has already held a result in
 * dispute off the board (`onBoard`), which blanks its holes, so the mark of a
 * Final result lapses with them (`readResultOnly` needs the card it names).
 *
 * The card is read as stored; a Final result keeps its mark beside it, so its
 * Nassau nines are the ones given and never the card `marginToHoles` wrote
 * (QS2). No forfeit is read yet (the forfeit-wiring item); the round's close is.
 */
export function teamMatchPairingFromRow(
  row: { teamAId: string; teamBId: string; holes: string; resultOnly?: string | null },
  roundClosed: boolean,
): TeamMatchPairing {
  let holes: HoleResult[] = [];
  try {
    holes = JSON.parse(row.holes) as HoleResult[];
  } catch {
    // An unreadable card is not a finished match, and a throw here would
    // take the whole board down over one row.
    holes = [];
  }
  return {
    teamAId: row.teamAId,
    teamBId: row.teamBId,
    holes,
    forfeitedBy: null,
    roundClosed,
    resultOnly: readResultOnly(row),
  };
}

/**
 * Ranked sides, best first.
 *
 * A pairing counts only once `pairingFinished` says so, and then in every
 * column at once. Underneath it, `matchIsOver` rather than
 * `resolveMatch().complete`: an empty card has no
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
): TeamMatchStanding[] {
  const blank = (): Omit<TeamMatchStanding, "teamId" | "rank"> => ({
    played: 0,
    wins: 0,
    halved: 0,
    losses: 0,
    holesDiff: 0,
    points: 0,
    waiting: [] as string[],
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

    // ONE test, asked BEFORE any column moves (Golf Pro ruling, 8 Dec 2026): a
    // pairing still on the course puts nothing in the table — not holes won
    // so far, not a decided Nassau nine — so Points never stand beside
    // Played 0, and every column moves together at the finish. A Final
    // result's Nassau with a nine nobody has given is not finished either
    // (QS2): it is said against the pairing instead, and waits.
    const forfeitedBy = p.forfeitedBy ?? null;
    const resultOnly = p.resultOnly;
    if (!pairingFinished(p.holes, system, forfeitedBy, p.roundClosed, resultOnly)) {
      const waits = nassauPointsWaitingWords(nassauPointsWaiting(p.holes, system, resultOnly));
      if (waits) {
        (a.waiting ??= []).push(waits);
        (b.waiting ??= []).push(waits);
      }
      continue;
    }

    const [pa, pb] = finishedPairingPoints(p.holes, system, forfeitedBy, p.roundClosed, matchBonus, resultOnly);
    a.points += pa;
    b.points += pb;

    a.played += 1;
    b.played += 1;
    const res = resolveMatch(p.holes);
    // A forfeit that counts is won by the side that did not forfeit, whatever
    // the card says (Rule 3.2b(1)); one stored on a pairing already decided is
    // ignored and the card's result stands (`forfeitThatCounts`, the same
    // answer the points use).
    const forfeit = forfeitThatCounts(p.holes, system, forfeitedBy, resultOnly);
    const winner = forfeit ? (forfeit === "A" ? "B" : "A") : res.winner;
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
    // Holes won less holes lost. `resolveMatch` counts only the holes walked,
    // so a closeout does not credit the ones nobody played.
    a.holesDiff += res.holesWonA - res.holesWonB;
    b.holesDiff += res.holesWonB - res.holesWonA;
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
