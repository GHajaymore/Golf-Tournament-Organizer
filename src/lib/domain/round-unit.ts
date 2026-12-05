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
  const unit = standingsUnit(round.format, round.scoringBasis ?? "");
  if (unit === "Stableford points") return 1;
  if (unit === "modified Stableford points") return holesPlayed(round.holes);
  return holesToComplete(round);
}
