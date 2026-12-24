import { storedNineUnfinished } from "./league-meeting";
import { groupOfGame } from "./pot-audience";

/** A Nassau side game on the round, as the close reads it: whose matches it rides on, and whether anything is staked. */
export interface NassauOnTheRound {
  groupKey: string;
  agreedWith: readonly string[];
  buyInCents: number;
  stakeNote: string;
}

/** A stored match of the round: its holes, how it ended, and its two sides. */
export interface MatchOfTheRound {
  playerAId: string;
  playerBId: string;
  teamAId: string;
  teamBId: string;
  holes: string;
  resultOnly: string;
  forfeitedBy: string;
}

/**
 * HOW MANY MATCHES CLOSING THE ROUND HALVES A NINE OF (P-NASSAU-ASK; Golf Product Lead, Q2 of 18 Dec 2026). The halving
 * stands (Golf Pro, M4, 12 Dec): a nine nobody finished is halved by the Committee closing the round, or by Make results
 * final, which closes every open round. The organizer is ASKED first, so this is the count both questions say. A match is
 * counted ONCE when all of these hold:
 *   - it was won with a nine still undecided (`storedNineUnfinished`, from the hole it went off: the back off the 1st, the
 *     front off the 10th);
 *   - nobody conceded it (`forfeitedBy`: a concession loses the conceder every leg not yet decided);
 *   - it was not entered as a Final result (its nines WAIT, `nineUnfinished`, and no close halves them);
 *   - league Nassau points ride on it, or a Nassau side game with something staked does: the field's game rides on every
 *     match of the round, a group's own game only on the matches whose players are all in that group (`groupOfGame`, so a
 *     redraw cannot move it).
 * Singles and sides alike. Nothing here names a game, a group, a player or a stake: a group's game is private.
 *
 * Every argument is REQUIRED, so no reader can count a league's nines and forget a staked game's, or the reverse.
 */
export function ninesTheCloseHalves<M extends MatchOfTheRound>(input: {
  /** The tournament scores league Nassau points (`event.leaguePoints === "nassau"`). */
  leagueNassau: boolean;
  /** The round's Nassau side games (`kind: "nassau"`), staked or not. */
  nassaus: readonly NassauOnTheRound[];
  /** The round's tee sheet, which names a group's people until a redraw writes them down. */
  teeSheetJson: string;
  matches: readonly M[];
  /** Everybody on the match's two sides: the two players of a singles, the members of each side otherwise. */
  playersOf: (m: M) => readonly string[];
  /** The hole the match went off (`matchStartsOf`). */
  startOf: (m: M) => number;
}): number {
  const staked = input.nassaus.filter((g) => g.buyInCents > 0 || (g.stakeNote ?? "").trim() !== "");
  const groups = staked.map((g) => groupOfGame(g, input.teeSheetJson));
  const fieldWide = input.leagueNassau || groups.some((g) => g === null);
  const ridesOn = (m: M): boolean => {
    if (fieldWide) return true;
    const players = input.playersOf(m);
    return players.length > 0 && groups.some((g) => g !== null && players.every((id) => g.includes(id)));
  };
  return input.matches.filter((m) => ridesOn(m) && aNineTheCloseHalves(m, input.startOf(m))).length;
}

/**
 * The match's own half of the rule: won with a nine undecided, not conceded, not a Final result. Asked alone first by a
 * reader that need not read the round's games when no match could be counted.
 */
export function aNineTheCloseHalves(m: MatchOfTheRound, startHole: number): boolean {
  return m.forfeitedBy === "" && storedNineUnfinished(m, startHole);
}
