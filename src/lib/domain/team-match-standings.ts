import { placeClubs, recordMeeting, type ClubRecord, type HeadToHead } from "./league-order";
import { storedMatchStart } from "./match";
import { isFinished } from "./lifecycle-state";
import { readResultOnly } from "./result-only";
import { completedBefore, PAIRS_TABLE_BY_THE_CHAIN_FROM, type CompletedOn } from "./rule-dates";
import type { HoleResult, TiebreakerKey } from "./types";
import {
  finishedPairingPoints,
  forfeitingSide,
  holesForTheTable,
  ninesNotGivenLine,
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
   * This side's pairings WAITING on a Final result's Nassau nines, a sentence each. Its match is counted, and its overall point; the
   * points are not complete while one is here.
   */
  waiting: string[];
  /** The same once the results are final: nobody can add those nines any more, so the points are complete without them. */
  notGiven: string[];
  rank: number;
}

/**
 * A STORED MATCH AS THE PAIRS' TABLE READS IT. The caller has already held a result in dispute off the board
 * (`onBoard`), which blanks its holes, so a Final result's mark lapses with them. `wentOff` is where the tee sheet
 * says the group started (`startHoleOfMatch`).
 */
export function teamMatchPairingFromRow(
  row: { teamAId: string; teamBId: string; holes: string; resultOnly: string; forfeitedBy: string; absentSide: string },
  /** `weekHoles`: how many holes the round is, which a match nobody has started cannot say (`PairingCard`). `event`: `holesForTheTable`. */
  round: { wentOff: number; roundClosed: boolean; rule: PairingCard["rule"]; weekHoles: number; event: CompletedOn },
): TeamMatchPairing {
  let holes: HoleResult[] = [];
  try {
    holes = holesForTheTable(row, JSON.parse(row.holes) as HoleResult[], round.event);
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
    resultsFinal: isFinished(round.event.status),
  };
}

/**
 * THE STEPS THAT PART SIDES LEVEL ON POINTS: the committee's own (`Event.tiebreakers`), the ones the rules page prints and the
 * players' and the clubs' tables follow. This table read points, then holes won less lost, whatever they said, so a pair could stand
 * above the pair that had beaten it. A tournament completed before the day keeps the order it published.
 */
export function pairsTableChain(event: CompletedOn, committee: readonly TiebreakerKey[]): readonly TiebreakerKey[] {
  return completedBefore(event, PAIRS_TABLE_BY_THE_CHAIN_FROM) ? ["holes-won-ratio"] : committee;
}

/**
 * Ranked sides, best first: points, then `chain`, applied by the one function that places clubs (`placeClubs`). A step that says
 * nothing of a side (a handicap, one player's toughest holes) parts nobody, as for a club. Level after all of it, they share a place.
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
  /** REQUIRED, from `pairsTableChain`: a table left to its own order is how it came to differ from the rules page. */
  chain: readonly TiebreakerKey[],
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
    notGiven: [],
  });
  const acc = new Map<string, ReturnType<typeof blank>>();
  const holes = new Map<string, { won: number; lost: number; finalOnly: boolean }>();
  const met: HeadToHead = new Map();
  const of = (id: string) => {
    let own = acc.get(id);
    if (!own) {
      own = blank();
      acc.set(id, own);
      holes.set(id, { won: 0, lost: 0, finalOnly: false });
      met.set(id, new Map());
    }
    return own;
  };
  for (const id of teamIds) of(id);

  for (const p of pairings) {
    if (!p.teamAId || !p.teamBId) continue;
    const a = of(p.teamAId);
    const b = of(p.teamBId);

    // Nothing from a pairing still on the course: Points never stand beside Played 0.
    const [pa, pb] = finishedPairingPoints(p, system, matchBonus);
    a.points += pa;
    b.points += pb;

    const finished = pairingFinished(p, system);
    const nines = ninesNotGivenLine(p, system);
    if (nines) for (const side of [a, b]) side[finished && p.resultsFinal ? "notGiven" : "waiting"].push(nines);
    if (!finished) continue;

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
    recordMeeting(met, p.teamAId, p.teamBId, winner === "A" ? 1 : winner === "B" ? -1 : 0, true);
    // Holes won less holes lost, up to the closeout whichever rule pays the points: holes played on after a match was
    // won have never been in this column.
    const won = pairingHolesWon({ ...p, rule: "to-the-closeout", startHole: p.rule === "whole-card" ? 1 : p.startHole });
    a.holesDiff += won.a - won.b;
    b.holesDiff += won.b - won.a;
    const [ha, hb] = [holes.get(p.teamAId)!, holes.get(p.teamBId)!];
    ha.won += won.a;
    ha.lost += won.b;
    hb.won += won.b;
    hb.lost += won.a;
    // A Final result gives the margin and no holes, so no side level with this one is asked how many it lost.
    if (p.resultOnly) ha.finalOnly = hb.finalOnly = true;
  }

  for (const u of unopposed) {
    const side = of(u.teamId);
    side.played += 1;
    side.wins += 1;
    side.points += u.points;
  }

  const record = (teamId: string): ClubRecord => {
    const r = acc.get(teamId)!;
    const h = holes.get(teamId)!;
    // No name: level sides are listed in the order they were drawn, and share the place.
    return { clubId: teamId, name: "", points: r.points, played: r.played, won: r.wins, holesWon: h.won, holesLost: h.lost, finalOnly: h.finalOnly };
  };
  const ids = [...acc.keys()];
  const played = ids.filter((id) => acc.get(id)!.played > 0);
  const row = (teamId: string, rank: number): TeamMatchStanding => ({ teamId, ...acc.get(teamId)!, rank });
  return [
    ...placeClubs(played.map(record), chain, met).map((p) => row(p.row.clubId, p.place)),
    // A side that has played NOTHING is last whatever its points say, so a round nobody has started crowns nobody on zero.
    ...placeClubs(ids.filter((id) => acc.get(id)!.played === 0).map(record), [], met).map((p) => row(p.row.clubId, played.length + p.place)),
  ];
}
