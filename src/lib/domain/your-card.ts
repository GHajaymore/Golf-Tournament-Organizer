import { sidesStillOut } from "./round-unit";

/**
 * WHAT TO TELL A PLAYER WHOSE ROUND IS SCORED FOR THEM.
 *
 * Two shapes reach this: a team round, where the card belongs to the side, and
 * a match, where the score is kept against an opponent. Neither gives the
 * player a card of their own, which is the thing they have just tapped on.
 *
 * The screen said both at once — "a match is recorded against your opponent,
 * and a team round on your side's card" — on a round that is only ever one of
 * them, and then ended "it appears on the board as soon as it's in" WHATEVER
 * had happened. Read off the seeded club on 2026-09-20, four inches under a
 * panel saying "Round complete · 35 gross, 26 net · 5th of 8 sides".
 *
 * A sentence that is true before the round and false after it is a sentence
 * nobody can act on. `/me/card` was fixed for exactly this on the same day;
 * this is the rule both screens read, so the pair cannot drift apart again.
 *
 * HERE RATHER THAN IN THE PAGE because a server component cannot be rendered
 * in a unit test, and a rule that can only be checked by looking at it is a
 * rule that goes wrong quietly. See `matrix.test.ts` on asserting the rule
 * rather than the current behaviour.
 */
export interface SideProgress {
  /** Holes the side has written down (begun: any ball holed). The "thru". */
  played: number;
  /**
   * Holes the side has COMPLETED, with every ball its score counts (`TeamCard.complete`). A best-two stroke side
   * through 18 with one ball at the 18th has played 18 and completed 17: its card is not in.
   */
  complete?: number;
}

/**
 * The round a side's card belongs to, as `sidesStillOut` (domain/round-unit.ts) asks it: the format and the basis
 * say whether a hole needs every counting ball (strokes) or stands on the holes begun (standard Stableford).
 * REQUIRED (null where the round has no side, or is not in hand), so a caller cannot leave the rule out.
 */
export type SideRoundScoring = { format: string; scoringBasis: string | null | undefined } | null;

/**
 * IS THE SIDE'S CARD IN? Asked of the round line's own rule (9 Dec 2026, #1695): the side is no longer still on the
 * course (`sidesStillOut`). It counted `played >= holes`, so the home said "Your side's card is in" to a best-two
 * side a ball short at the 18th, the side the round line now says is still on the course. Without the round's
 * scoring in hand, or its length (`holes` 0), nothing is claimed.
 */
function sideCardIn(side: SideProgress, holes: number, scoredAs: SideRoundScoring): boolean {
  if (holes <= 0 || !scoredAs || side.played <= 0) return false;
  return sidesStillOut({ ...scoredAs, holes }, [side]) === 0;
}

export function yourCardNote(input: {
  side: SideProgress | null;
  holes: number;
  scoredAs: SideRoundScoring;
  round?: boolean;
  knockout?: boolean;
}): string {
  const { side, holes } = input;
  /**
   * NO ROUND AT ALL is a third shape, and there were two.
   *
   * A tournament whose organizer has not added a round yet has no side and no
   * opponent, so this fell through to the match sentence and told a confirmed
   * entrant of a brand-new tournament that "your score is recorded against
   * your opponent" — of a round that does not exist, on the screen they open
   * first. Measured on the seeded club's Captain's Day, 2026-09-20.
   *
   * Empty rather than a fourth sentence: there is nothing true to say about a
   * card for a round nobody has created, and the screen says what IS true — no
   * rounds yet — in its own words. `round` is optional so every existing
   * caller keeps today's answer.
   */
  if (input.round === false) return "";
  /**
   * A KNOCKOUT TIE IS A RESULT ON THE DRAW, not a card and not the board.
   * "It appears on the board as soon as it's in" sent a knockout player to a
   * board of qualifying match points, which no knockout result ever reaches.
   */
  if (input.knockout) {
    return "A knockout tie is recorded as a result on the draw rather than as your own card — your organizer records who went through, and it shows on the Board.";
  }
  const whose = side
    ? "This round is played in sides, so the card belongs to your side rather than to you."
    : "This round is scored by your organizer — your score is recorded against your opponent rather than as your own card.";

  /**
   * "In" means every hole, not "somebody has written something down".
   *
   * The same line `roundProgress` draws for a side: a `TeamScorecard` carries
   * no marker's signature, so the strongest thing that can honestly be said
   * about it is that there is nothing left to write down. Below that, the
   * player is told where their side has got to rather than being promised an
   * arrival that has already half happened.
   */
  if (!side || side.played <= 0) return `${whose} It appears on the board as soon as it’s in.`;
  if (sideCardIn(side, holes, input.scoredAs)) return `${whose} Your side’s card is in.`;
  return `${whose} Your side is thru ${side.played}.`;
}

/**
 * THE SAME ANSWER IN ONE SHORT LINE, with `yourCardNote` behind its ⓘ.
 *
 * The note runs to 27 words, measured at 393px on 2026-10-06 — a player in a
 * four-ball read two sentences of explanation every time they opened Today.
 * What they look for is where the card has got to, so that is what the short
 * line keeps: thru 7, or in. The why stays one tap away.
 */
export function yourCardShort(input: Parameters<typeof yourCardNote>[0]): string {
  const { side, holes } = input;
  if (input.round === false) return "";
  if (input.knockout) return "Your tie is recorded on the draw.";
  if (!side) return "Your organizer records your match.";
  if (side.played <= 0) return "This card belongs to your side.";
  if (sideCardIn(side, holes, input.scoredAs)) return "Your side’s card is in.";
  return `Your side is thru ${side.played}.`;
}
