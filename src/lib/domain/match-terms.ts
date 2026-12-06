/**
 * The line a player reads on the tee about how the round is played.
 *
 * Moved out of `components/TeeSheetPrint.tsx` so the Print kit's own card can
 * say it too (the kit's card has no such line yet; that is the next step).
 */

/** What the line needs of a team round; `PrintTeamRound` satisfies it. */
export interface MatchTerms {
  format: string;
  /** The allowance in force, as a percentage. */
  allowance: number;
  /** Sides of more than one. False for singles match play. */
  teams: boolean;
  /** One ball between the side (foursomes, a scramble). */
  sharedBall: boolean;
  /** How many partners' scores count on a hole, where they each play a ball. */
  countBest: number;
  /** Decided hole by hole, strokes off the lowest handicap in the match. */
  matchPlay: boolean;
}

/**
 * "Four-Ball · best 1 score on each hole · 85% handicap", or "" on an
 * individual round (null).
 *
 * No percentage on a shared ball: a scramble's side handicap comes from a
 * descending share of each member's, not from one figure, so naming a
 * percentage there would state something untrue. Singles say "the lower" (of
 * two); a team match says "the lowest in the match", which is why a player's
 * dots differ from the Hcp box beside their name.
 */
export function matchTermsLine(terms: MatchTerms | null): string {
  if (!terms) return "";
  return [
    terms.matchPlay && !/match/i.test(terms.format) ? `${terms.format} match play` : terms.format,
    !terms.teams
      ? ""
      : terms.sharedBall
        ? "one ball between the side"
        : `best ${terms.countBest} score${terms.countBest === 1 ? "" : "s"} on each hole`,
    terms.sharedBall ? "" : `${terms.allowance}% handicap`,
    terms.matchPlay && !terms.teams ? "shots off the lower handicap" : "",
    terms.matchPlay && terms.teams ? "shots off the lowest handicap in the match" : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
