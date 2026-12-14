import "server-only";
import type { MatchBall } from "../domain/team";
import { sharedBallRound } from "../domain/shared-ball";
import { oneCardPerSide } from "../domain/team-entry";
import { playsOffInMatch } from "../domain/match-entry";
import { sideHandicapFromPartners } from "./teams";

/** One card a side filed for a match round, as `TeamScorecard` keeps it. */
export interface SideCard {
  /** The player it is filed under; "" for a shared ball or one card for the side. */
  playerId: string;
  /** JSON, per hole: the gross, or null where nothing is entered yet. */
  strokes: string;
  /**
   * JSON, per hole: this ball PICKED UP. REQUIRED, because the league table
   * built its balls without it until FA1b (2026-12-08): a pick-up read as a
   * blank there, so the same cards decided a hole in the stored match and left
   * it open in the league.
   */
  pickedUp: string;
}

/** One player drawn on the side, with the figure BEFORE any allowance. */
export interface SidePartner {
  playerId: string;
  exact: number;
  /** Withdrawn or disqualified (`hasLeftTheField`). REQUIRED of every partner. */
  withdrawn: boolean;
  /** Their own strokes for tees of a higher par (`roundParStrokesOf`): a shared ball takes the side's average of them. */
  parStrokes: number;
}

/** The round's settings that decide what a side's balls are. */
export interface SideRound {
  format: string;
  handicapAllowance: number;
  allowanceWeights: number[] | null | undefined;
  /** `Stage.scoreInput` — whether a two-ball side was entered as one card. */
  scoreInput: string | null | undefined;
  scoringBasis: string | undefined;
}

/** A gross round's strokes as they were given until 13 Dec 2026: for a league season completed before then, and nothing else. */
export const STROKES_AS_PUBLISHED = "strokes-as-published" as const;

/**
 * ONE SIDE OF A TEAM MATCH AS THE BALLS `matchHolesOffTheLow` DECIDES IT ON —
 * the one place, for the stored match (`recomputeTeamMatch`) and the league
 * table (`leagueMeetings`) alike (FA1b, 2026-12-08).
 *
 * The two built their balls separately, and the league's copy differed in two
 * ways that each gave the same cards a different answer:
 *
 * - It dropped `pickedUp`. A pick-up is out of the hole and a blank is a score
 *   not entered yet (Rules 23.2a, 3.2b(1)); the league read every pick-up as a
 *   blank, so a side counting two with a partner picked up was left undecided
 *   where the stored match gave the hole away, and a side whose every ball
 *   picked up never conceded.
 * - It made a ball only of a card that EXISTS. A partner whose card was not
 *   started yet was no ball at all, so counting two the side was one ball
 *   short and had "no score" — it LOST the hole to a partner who simply had
 *   not entered a score. And a withdrawn partner with no card dropped out of
 *   the low the strokes are taken off, while the stored match kept them in it
 *   (Rule 3.2c: strokes are settled when the match starts; a side may be
 *   represented by one partner, 23.4, so the absent partner's handicap still
 *   counts).
 *
 * So: a shared ball (Rule 22) or one card for the side is ONE ball, priced from
 * its partners (`sideHandicapFromPartners`, Appendix C) or at nought for a
 * gross side card, and has left the field only when every partner has.
 * Otherwise EVERY drawn partner is a ball, with their card where there is one
 * and a blank card where there is not, carrying their pick-ups and whether
 * they have left the field. A card filed under somebody no longer on the side
 * is not a ball.
 *
 * AND A GROSS ROUND GIVES NOBODY A STROKE (13 Dec 2026, `playsOffInMatch`): asked
 * here, once, of every ball, because neither caller asked it and both gave a
 * scratch match its players' full strokes. `published` is for one reader: a
 * league season already completed keeps the table it published.
 *
 * `playsOff` prices one player's ball (the round's allowance applied). Pure,
 * so the matrix sweeps it.
 */
export function matchSideBalls(
  round: SideRound,
  cards: readonly SideCard[],
  partners: readonly SidePartner[],
  playsOff: (playerId: string) => number,
  published?: typeof STROKES_AS_PUBLISHED,
): MatchBall[] {
  const balls = sideBalls(round, cards, partners, playsOff);
  if (published === STROKES_AS_PUBLISHED) return balls;
  return balls.map((b) => ({ ...b, playingHandicap: playsOffInMatch(round.scoringBasis, b.playingHandicap) }));
}

function sideBalls(
  round: SideRound,
  cards: readonly SideCard[],
  partners: readonly SidePartner[],
  playsOff: (playerId: string) => number,
): MatchBall[] {
  const strokesOf = (s: string | undefined): (number | null)[] => {
    try {
      const v = JSON.parse(s ?? "[]") as unknown;
      return Array.isArray(v) ? (v as (number | null)[]) : [];
    } catch {
      return [];
    }
  };
  // Which holes the ball picked up on. Anything unreadable reads as none.
  const picksOf = (s: string | undefined): boolean[] => {
    try {
      const v = JSON.parse(s ?? "[]") as unknown;
      return Array.isArray(v) ? v.map((x) => x === true) : [];
    } catch {
      return [];
    }
  };

  const gone = partners.length > 0 && partners.every((p) => p.withdrawn);
  const shared = sharedBallRound(round.format);
  if (shared || oneCardPerSide(round.format, round.scoreInput, round.scoringBasis)) {
    const one = cards.find((c) => c.playerId === "");
    return [
      {
        strokes: strokesOf(one?.strokes),
        // A gross card for a two-ball side plays off nothing, as the board reads it.
        playingHandicap: shared ? sideHandicapFromPartners(partners, round) : 0,
        pickedUp: picksOf(one?.pickedUp),
        leftTheField: gone,
      },
    ];
  }
  return partners.map((p) => {
    const card = cards.find((c) => c.playerId === p.playerId);
    return {
      strokes: strokesOf(card?.strokes),
      playingHandicap: playsOff(p.playerId),
      pickedUp: picksOf(card?.pickedUp),
      leftTheField: p.withdrawn,
    };
  });
}
