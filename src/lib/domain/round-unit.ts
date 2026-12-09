import { standingsUnit } from "../format-chain";
import { holesToComplete } from "./completed-round";
import { holesPlayed } from "./handicap";

/**
 * WHAT A ROUND IS RANKED IN, AND WHICH WAY.
 *
 * `scoringBasis` says gross or net. The FORMAT says strokes or points. The two
 * are independent, and reading one for the other is how a screen ends up
 * crowning the wrong player.
 *
 * Found on 2026-09-19 on the seeded club's Thursday league: seven rounds of
 * format "Stableford" with `scoringBasis: "net"`. The results card read the
 * basis alone, called them net strokes and picked the LOWEST score as the
 * winner of a points competition — two lines under a board that said "Ranked
 * by Stableford points". Both numbers were computed correctly; nothing
 * compared them, which is exactly the class CLAUDE.md says only eyes on real
 * rows ever find.
 *
 * `standingsUnit` is the app's one answer to "what is this ranked in", and the
 * board already asks it. This wraps it in the two things a caller actually
 * needs — the word to print, and which end of the list wins.
 */
export interface RoundUnit {
  /** Printed after the score: "net", "gross", "pts". */
  label: string;
  /** Whether the BEST score is the highest one. */
  higherWins: boolean;
}

/**
 * `scoringBasis` is a REQUIRED key (B65): the format alone cannot say gross or
 * net, and a caller that left the basis out was silently ranked on net. The
 * value may still be empty, which reads as net, what every club plays.
 */
export function roundUnit(stage: { format: string; scoringBasis: string | null | undefined }): RoundUnit {
  const unit = standingsUnit(stage.format, stage.scoringBasis ?? "");
  if (unit === "Stableford points" || unit === "modified Stableford points") {
    return { label: "pts", higherWins: true };
  }
  return {
    label: (stage.scoringBasis ?? "net").toLowerCase() === "gross" ? "gross" : "net",
    higherWins: false,
  };
}

/**
 * HOW MANY HOLES A PLAYER'S CARD MUST HOLD TO BE PLACED IN A CLOSED ROUND, or
 * to win it (B65, ruled 2026-12-05; gate 1 on #1467). The STANDARD Stableford
 * exemption, spelled once: the round's winner (`services/tournament-result.ts`)
 * and the week sheet's "This week" (`services/week-view.ts`) both ask it.
 * Owed after #1381: fold `holesToComplete` (`completed-round.ts`) into it.
 *
 * STANDARD STABLEFORD: one hole, i.e. a card at all. "A player who does not
 * hole out under the Rules for any reason gets zero points for the hole"
 * (Rule 21.1b(1)), and for such a hole "the scorecard must show either no
 * score or any score that results in zero points" (Rule 21.1b(2)). Zero is the
 * floor of the table, so a blank hole is a completed hole worth the least a
 * hole can be worth: a short card is ranked on the points it holds and may win.
 *
 * MODIFIED STABLEFORD: every hole. It is not in the Rules and its table has no
 * floor (a bogey is -1, a double -3), while a blank hole scores 0 here, the
 * same as a par: a card that stops short would gain by stopping. Until a blank
 * Modified hole is scored at the table's worst, only a full card is placed.
 *
 * STROKES: the leaderboard's answer, `holesToComplete`: every hole of an
 * individual stroke round. "A player must hole out at each hole in a round",
 * or is disqualified (Rule 3.3c); the winner "completes all rounds in the
 * fewest total strokes" (Rule 3.3a). Fourteen holes in 46 is not a score beside
 * eighteen in 70.
 */
export function holesToWinRound(round: {
  type: string;
  format: string;
  holes: number | null | undefined;
  scoringBasis: string | null | undefined;
}): number {
  if (aBlankHoleStands(round)) return 1;
  const unit = standingsUnit(round.format, round.scoringBasis ?? "");
  if (unit === "modified Stableford points") return holesPlayed(round.holes);
  return holesToComplete(round);
}

/**
 * HOW MANY HOLES A SIDE'S CARD MUST HOLD TO WIN A CLOSED ROUND PLAYED BY SIDES
 * (B65 for sides, 9 Dec 2026). The same exemption as `holesToWinRound`, asked
 * through the same predicate, so a player's blank and a side's blank are read
 * one way. The round line (`services/tournament-result.ts`) asks it, and so
 * does the team board (`services/teams.ts`) once the cards are in, so the two
 * cannot disagree about who has a score (9 Dec 2026: on a closed gross round the
 * board placed a side with seventeen holes 1st on 65 while the line named the 71).
 *
 * STANDARD STABLEFORD: one hole. A hole nobody on the side holed out is 0
 * points and the card stands (Rule 21.1b); a four-ball side takes its form of
 * play's scoring (Rule 23.2). A side on 38 with a pick-up beats a side on 36.
 * The round line dropped it and named the 36 (on main since #842).
 *
 * EVERYTHING ELSE: every hole. A side's card IS the score: a hole with no score
 * for the side is a hole the side did not complete (Rule 3.3c), so seventeen
 * holes are not a score beside eighteen. This is NOT `holesToComplete`, which
 * answers one hole for any team round because it asks about a partner's OWN
 * card, where a blank is a pick-up the partner's ball covers (Rule 23.2b).
 * A team format is never Modified Stableford (`standingsUnit`); were it, it
 * would owe every hole here too.
 */
export function holesForASideToWinRound(round: {
  format: string;
  holes: number | null | undefined;
  scoringBasis: string | null | undefined;
}): number {
  return aBlankHoleStands(round) ? 1 : holesPlayed(round.holes);
}

/**
 * HOW MANY BEGUN SIDES ARE STILL ON THE COURSE IN AN OPEN ROUND PLAYED BY SIDES (9 Dec 2026, ruled in the queue
 * after the probe on #1688). The round line (`services/tournament-result.ts`) names nobody while this is above
 * nought and the round is not closed; it asks nothing about whether the round is closed itself.
 *
 * STROKES: a side is out until it has COMPLETED every hole (`TeamCard.complete`: every counting ball holed), not
 * merely begun it. A best-two side through 18 with one ball at the 18th has no score there yet (Rule 3.3c), and the
 * ball still to come can change the order: Bea's 4 made the side's 143 to the leader's 144. Counting it on `played`
 * called the side in, the winner filter then dropped it for being short, and the line named the side behind it.
 *
 * STANDARD STABLEFORD: on `played`, as before. A hole the side has begun stands on the points it holds (a blank
 * ball is 0, Rule 21.1b), so a side through the last hole is in.
 *
 * A side with no `complete` (an older row) is read on `played`; a one-ball side's `complete` is its `played`.
 */
export function sidesStillOut(
  round: { format: string; holes: number | null | undefined; scoringBasis: string | null | undefined },
  sides: ReadonlyArray<{ played: number; complete?: number }>,
): number {
  const holes = holesPlayed(round.holes);
  const stands = aBlankHoleStands(round);
  return sides.filter((s) => s.played > 0 && (stands ? s.played : (s.complete ?? s.played)) < holes).length;
}

/**
 * HOW MANY OF A SIDE'S BALLS MUST BE HOLED FOR THE SIDE TO HAVE COMPLETED A HOLE,
 * on a round that counts the best `countBest` balls (9 Dec 2026).
 *
 * STROKES: every ball that counts. A best-two-of-four side's score on a hole IS
 * two balls; with one holed the side has no score for that hole, so the hole is
 * not complete (Rule 3.3c, through the committee's terms of a form the Rules do
 * not name; one ball counting is Rule 23.2b's four-ball, where one is enough).
 * Counting such a hole complete gave the side a full card one ball short, an
 * understated total the line could name the winner (the audit's BEST_TWO cells).
 * The hole is still BEGUN (`TeamCard.played`, the live thru); this answers only
 * `TeamCard.complete`, which a closed card asks. It may answer more balls than a
 * side has partners; `aggregateTeamCard` caps it at the side's size.
 *
 * STANDARD STABLEFORD: one. A ball not holed scores 0 points and the side's
 * hole stands, as a side's blank does (`aBlankHoleStands`, Rule 21.1b).
 */
export function ballsForASideToCompleteHole(
  round: { format: string; scoringBasis: string | null | undefined },
  countBest: number,
): number {
  return aBlankHoleStands(round) ? 1 : Math.max(1, Math.round(Number.isFinite(countBest) ? countBest : 1));
}

/**
 * THE STANDARD STABLEFORD EXEMPTION ITSELF, spelled once for the player and the
 * side: on the standard table a blank hole is 0 points, the table's floor, so a
 * short card stands (Rule 21.1b). Modified Stableford has no floor and strokes
 * have no zero, so neither is exempt.
 */
function aBlankHoleStands(round: { format: string; scoringBasis: string | null | undefined }): boolean {
  return standingsUnit(round.format, round.scoringBasis ?? "") === "Stableford points";
}
