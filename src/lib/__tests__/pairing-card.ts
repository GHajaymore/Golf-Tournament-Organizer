import type { HoleResult } from "../domain/types";
import * as league from "../domain/league-meeting";
import type { LeagueHolesRule, LeaguePointsSystem, PairingCard, PairingResult, PairingSide } from "../domain/league-meeting";

/**
 * A FOUR-BALL FOR A TEST, hole 1 first. `PairingCard` asks for every fact that decides what a card is worth (where
 * the match went off, the round closed or not, a forfeit, which rule), so that no table can forget one. A test about
 * one of them should not have to spell out the rest, so the ordinary answers are written here ONCE: off the first
 * tee, on the Rules, the round open, nobody forfeiting, a week as long as its card (eighteen for an empty one), a card
 * rather than a Final result, and the tournament's results not final. Never imported by the app.
 */
export function pairingCard(holes: HoleResult[], over: Partial<Omit<PairingCard, "holes">> = {}): PairingCard {
  return { holes, startHole: 1, rule: "to-the-closeout", roundClosed: false, forfeitedBy: null, weekHoles: holes.length || 18, resultOnly: null, resultsFinal: false, ...over };
}

/** The same, between two clubs. */
export function pairingOf(parentA: string, parentB: string, holes: HoleResult[], over: Partial<Omit<PairingCard, "holes">> = {}): PairingResult {
  return { ...pairingCard(holes, over), parentA, parentB };
}

/** The pairing as it stands (`pairingPoints`), by the two facts most cells are about. */
export const pairingPoints = (holes: HoleResult[], system: LeaguePointsSystem, rule: LeagueHolesRule, roundClosed: boolean, bonus?: number) =>
  league.pairingPoints(pairingCard(holes, { rule, roundClosed }), system, bonus);

export const pairingHolesWon = (holes: HoleResult[], rule: LeagueHolesRule) => league.pairingHolesWon(pairingCard(holes, { rule }));

export const pairingFinished = (holes: HoleResult[], system: LeaguePointsSystem, forfeitedBy: PairingSide | null, roundClosed: boolean) =>
  league.pairingFinished(pairingCard(holes, { forfeitedBy, roundClosed }), system);

/** What it puts into a table (`finishedPairingPoints`). */
export const finishedPairingPoints = (
  holes: HoleResult[],
  system: LeaguePointsSystem,
  forfeitedBy: PairingSide | null,
  roundClosed: boolean,
  bonus?: number,
) => league.finishedPairingPoints(pairingCard(holes, { forfeitedBy, roundClosed }), system, bonus);

export const pairingWinner = (holes: HoleResult[], system: LeaguePointsSystem, forfeitedBy: PairingSide | null) =>
  league.pairingWinner(pairingCard(holes, { forfeitedBy }), system);

/** A meeting of cards that say no more than who met and what each hole was. */
export const meetingPoints = (
  pairings: readonly { parentA: string; parentB: string; holes: HoleResult[]; forfeitedBy?: PairingSide | null }[],
  system: LeaguePointsSystem,
  rule: LeagueHolesRule,
  roundClosed: boolean,
  bonus?: number,
) =>
  league.meetingPoints(
    pairings.map((p) => pairingOf(p.parentA, p.parentB, p.holes, { rule, roundClosed, forfeitedBy: p.forfeitedBy ?? null })),
    system,
    bonus,
  );
